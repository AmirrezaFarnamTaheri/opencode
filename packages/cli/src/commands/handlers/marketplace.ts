import { autocomplete, confirm, isCancel } from "@clack/prompts"
import { createHash } from "node:crypto"
import { Effect, Option, Schema } from "effect"
import { selfCommand } from "../../util/process"
import { mkdir, readFile } from "node:fs/promises"
import { Global } from "@opencode/util/global"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { resolveConfigPath, write } from "./mcp/add"
import { parse } from "jsonc-parser"
import { parse as parseYaml } from "yaml"

const Remote = Schema.Struct({ url: Schema.String })
const Local = Schema.Struct({ command: Schema.String, args: Schema.optional(Schema.Array(Schema.String)) })
const Catalog = Schema.Struct({
  mcpServers: Schema.optional(Schema.Record(Schema.String, Schema.Union([Remote, Local]))),
  plugins: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        package: Schema.String,
        description: Schema.optional(Schema.String),
        translations: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      }),
    ),
  ),
})

export default Runtime.handler(Commands.commands.marketplace, (input) =>
  Effect.gen(function* () {
    const global = yield* Global.Service
    return yield* Effect.tryPromise(async () => {
      const raw = await readFile(input.file, "utf8")
      const source = (() => {
        try {
          const data = /\.ya?ml$/i.test(input.file) ? parseYaml(raw, { maxAliasCount: 20 }) : JSON.parse(raw)
          const hermes = data && Object.hasOwn(data, "mcp_servers")
          if (hermes && data.mcpServers) throw new Error()
          return Schema.decodeUnknownSync(Catalog)(hermes ? { mcpServers: data.mcp_servers } : data)
        } catch {
          throw new Error("Invalid MCP catalog or agent configuration. Check the connector names and transport fields.")
        }
      })()
      const locale = Intl.DateTimeFormat().resolvedOptions().locale
      const directory = input.global ? global.config : Option.getOrElse(input.directory, () => process.cwd())
      const connectors = Object.entries(source.mcpServers ?? {}).map(([name, value]) => ({
        name,
        server:
          "url" in value
            ? { type: "remote", url: value.url }
            : { type: "local", command: [value.command, ...(value.args ?? [])] },
      }))
      for (const { server } of connectors) {
        if ("url" in server) {
          const url = URL.parse(server.url ?? "")
          if (
            !url ||
            !["http:", "https:"].includes(url.protocol) ||
            url.username ||
            url.password ||
            url.search ||
            url.hash
          )
            throw new Error("Remove credentials, query strings and fragments from connector URLs before review")
        } else if (
          server.command.some((arg) =>
            /(?:secret|password|token|api[-_]?key|authorization|bearer[ =]|:\/\/[^/]*@)/i.test(arg),
          )
        ) {
          throw new Error("Remove credentials from command arguments before review")
        }
      }
      const plugins = source.plugins ?? []
      for (const plugin of plugins) {
        const target = plugin.package
        const url = URL.parse(target.replace(/^git\+/, ""))
        if (
          target.startsWith("-") ||
          (url && ((url.username && url.protocol !== "ssh:") || url.password || url.search || url.hash))
        )
          throw new Error("Remove credentials and URL parameters from the plugin package target")
      }
      const entries = [
        ...connectors.map((item) => ({
          hint: undefined,
          label: "MCP · " + item.name,
          detail: JSON.stringify(item.server),
          value: (approved = false) => installConnector(item.name, item.server, approved, directory, global.state),
        })),
        ...plugins.map((item) => ({
          label: "Plugin · " + item.name,
          hint: item.translations?.[locale] ?? item.translations?.[locale.split("-")[0]] ?? item.description,
          detail: item.package,
          value: (approved = false) => installPlugin(item.package, approved),
        })),
      ]
      const reviewed = entries.map((entry) => ({
        ...entry,
        id: createHash("sha256")
          .update(JSON.stringify([entry.label, entry.detail]))
          .digest("hex"),
      }))
      if (input.review) {
        const config = await resolveConfigPath(directory)
        const current = await readFile(config, "utf8").catch((error) => {
          if (error.code !== "ENOENT") throw error
          return "{}"
        })
        const errors: import("jsonc-parser").ParseError[] = []
        const settings = parse(current, errors, { allowTrailingComma: true })
        if (errors.length || !settings || typeof settings !== "object" || Array.isArray(settings))
          throw new Error("Invalid OpenCode configuration")
        const inventory = reviewed.map((entry, index) => ({
          id: entry.id,
          label: entry.label,
          detail: entry.detail,
          description: "hint" in entry ? entry.hint : undefined,
          destination: connectors[index] ? (input.global ? "global" : "project") : "plugin installer",
          collision: connectors[index] ? Object.hasOwn(settings.mcp?.servers ?? {}, connectors[index].name) : undefined,
        }))
        process.stdout.write(JSON.stringify(inventory) + "\n")
        return
      }
      const selected = Option.getOrUndefined(input.install)
      if (selected !== undefined) {
        const entry = reviewed.find(({ id }) => id === selected)
        if (!entry) throw new Error("Catalog entry changed or is missing. Review it again.")
        await entry.value(true)
        return
      }
      if (input.list) {
        process.stdout.write(
          JSON.stringify(
            entries.map(({ label }) => label),
            null,
            2,
          ) + "\n",
        )
        return
      }
      if (!entries.length) throw new Error("No entries in catalog")
      if (!process.stdin.isTTY) throw new Error("Run in a terminal to select entries, or use --list")
      const choice = await autocomplete({
        message: "Browse marketplace",
        options: reviewed.map((entry) => ({
          label: entry.label,
          value: entry.id,
          hint: "hint" in entry ? entry.hint : undefined,
        })),
      })
      if (!isCancel(choice)) await reviewed.find(({ id }) => id === choice)?.value()
    })
  }),
)

async function installConnector(
  name: string,
  server: { url?: string; command?: string[] },
  approved: boolean,
  directory: string,
  state: string,
) {
  if (!/^[\w.-]+$/.test(name) || ["__proto__", "constructor", "prototype"].includes(name))
    throw new Error("Invalid connector name")
  const url = server.url && URL.parse(server.url)
  if (
    server.url !== undefined &&
    (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
  )
    throw new Error("Use an HTTP(S) URL without embedded credentials or query parameters")
  if (server.command && !server.command[0]?.trim()) throw new Error("Missing MCP command")
  const config = await resolveConfigPath(directory)
  const existing = await readFile(config, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "{}"
    throw error
  })
  const errors: import("jsonc-parser").ParseError[] = []
  const data = parse(existing, errors, { allowTrailingComma: true })
  if (errors.length || !data || typeof data !== "object" || Array.isArray(data))
    throw new Error("Invalid OpenCode configuration")
  if (Object.hasOwn(data.mcp?.servers ?? {}, name)) throw new Error("Connector already exists")
  const accepted =
    approved ||
    (await confirm({
      message: `Add ${name} to ${config}? ${url ? url.href : JSON.stringify(server.command)}`,
      initialValue: false,
    }))
  if (accepted === true) {
    await mkdir(directory, { recursive: true })
    await write(config, name, server, state, true)
  }
}

async function installPlugin(target: string, approved: boolean) {
  const accepted =
    approved ||
    (await confirm({
      message: `Install and trust plugin ${JSON.stringify(target)}?`,
      initialValue: false,
    }))
  if (accepted !== true) return
  if (target.startsWith("-")) throw new Error("Invalid plugin package target")
  const { spawn } = await import("node:child_process")
  await new Promise<void>((resolve, reject) => {
    const [executable, ...prefix] = selfCommand()
    const child = spawn(executable, [...prefix, "plugin", "add", target], { stdio: "inherit" })
    child.once("error", reject)
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error("Plugin installation failed"))))
  })
}
