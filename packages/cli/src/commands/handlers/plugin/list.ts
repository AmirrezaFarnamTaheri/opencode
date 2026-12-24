import { EOL } from "node:os"
import path from "node:path"
import { Effect, FileSystem, Option, Schema } from "effect"
import { Flock } from "@opencode/util/flock"
import { OpenCode, type PluginInfo } from "@opencode/client"
import { Service } from "@opencode/client/effect/service"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { ServerConnection } from "../../../services/server-connection"
import { Config } from "../../../config"
import { Global } from "@opencode/util/global"
import { Npm } from "@opencode/util/npm"
import { Host } from "@opencode/plugin/host"
import { fileURLToPath } from "node:url"
import { discoverPluginTargets, localPluginDirectories, localSource } from "@opencode/tui/plugin/discovery"

export default Runtime.handler(
  Commands.commands.plugin.commands.list,
  Effect.fn("cli.plugin.list")(function* (input) {
    const { endpoint } = yield* ServerConnection.resolve()
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    const response = yield* Effect.promise(() => client.plugin.list({ location: { directory: process.cwd() } }))
    const config = yield* Config.Service
    const global = yield* Global.Service
    const info = yield* config.get()
    const discovered = yield* Effect.promise(() =>
      localPluginDirectories(process.cwd(), global.config).then(discoverPluginTargets),
    )
    const npm = yield* Npm.Service
    const configured = yield* Effect.forEach([...(info.plugins ?? []), ...discovered], (entry) =>
      Effect.gen(function* () {
        const target = typeof entry === "string" ? entry : entry.package
        if (target.startsWith("-") || target === "*" || target.endsWith(".*") || target.startsWith("opencode."))
          return []
        const local = localSource(target, path.dirname(config.path))
        if (local) {
          const directory = fileURLToPath(local)
          const entrypoints = Host.resolve({ directory })
          return entrypoints.tui ? [{ target: directory, version: "local" }] : []
        }
        if (!(yield* Effect.promise(() => Npm.isInstallablePackage(target)))) return []
        const installed = yield* npm.resolve(target)
        if (!Host.resolve(installed).tui) return []
        return [{ target, version: installed.version }]
      }),
    )
    const fs = yield* FileSystem.FileSystem
    const file = path.join(global.state, "plugin-list.json")
    const read = fs.readFileString(file).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("[]")),
      Effect.flatMap(
        Schema.decodeUnknownEffect(
          Schema.fromJsonString(
            Schema.Array(
              Schema.Struct({
                target: Schema.String,
                preference: Schema.Literals(["favorite", "hidden"]),
              }),
            ),
          ),
        ),
      ),
    )
    const selections = [input.favorite, input.hide, input.reset].flatMap(Option.toArray)
    if (selections.length > 1) return yield* Effect.fail(new Error("Select one listing change at a time"))
    const selected = selections[0]
    const rows = configured.flat()
    if (selected !== undefined) {
      const ids = response.data.flatMap((plugin) =>
        plugin.source.type === "builtin" || plugin.source.type === "sdk"
          ? []
          : [{ id: plugin.id, target: plugin.source.type === "package" ? plugin.source.target : plugin.source.path }],
      )
      const matches = new Set([
        ...ids.filter((item) => item.id === selected || item.target === selected).map((item) => item.target),
        ...rows.filter((item) => item.target === selected).map((item) => item.target),
      ])
      if (matches.size !== 1) return yield* Effect.fail(new Error("Choose one installed plugin by exact ID or target"))
      const target = Array.from(matches)[0]!
      yield* fs.makeDirectory(global.state, { recursive: true })
      yield* Effect.acquireUseRelease(
        Effect.promise((signal) => Flock.acquire(file, { dir: path.join(global.state, "locks"), signal })),
        () =>
          Effect.gen(function* () {
            const prefs = (yield* read).filter((item) => item.target !== target)
            if (Option.isNone(input.reset))
              prefs.push({ target, preference: Option.isSome(input.hide) ? "hidden" : "favorite" })
            yield* fs.writeFileString(file + ".tmp", JSON.stringify(prefs), { mode: 0o600 })
            yield* fs.rename(file + ".tmp", file)
          }),
        (lock) => Effect.promise(() => lock.release()),
      )
    }
    const preferences = new Map((yield* read).map((item) => [item.target, item.preference]))
    const output = format(response.data, rows, input.builtin, preferences, input.showHidden, input.favoritesOnly)
    if (!output) {
      process.stdout.write("No plugins found" + EOL)
      return
    }
    process.stdout.write(output + EOL)
  }),
)

export function format(
  plugins: readonly PluginInfo[],
  tui: ReadonlyArray<{ readonly target: string; readonly version?: string }>,
  builtin = false,
  preferences: ReadonlyMap<string, string> = new Map(),
  showHidden = false,
  favoritesOnly = false,
) {
  const server = plugins
    .filter((plugin) => builtin || plugin.source.type !== "builtin")
    .map((plugin) => ({
      id: plugin.id ?? "-",
      version:
        plugin.source.type === "package"
          ? (plugin.source.version ?? "-")
          : plugin.source.type === "local"
            ? "local"
            : "-",
      target:
        plugin.source.type === "package"
          ? plugin.source.target
          : plugin.source.type === "local"
            ? plugin.source.path
            : plugin.source.type,
    }))
  const targets = tui
    .filter(
      (item) =>
        !plugins.some((plugin) =>
          plugin.source.type === "package"
            ? plugin.source.target === item.target
            : plugin.source.type === "local" && plugin.source.path === item.target,
        ),
    )
    .filter((plugin, index, all) => all.findIndex((candidate) => candidate.target === plugin.target) === index)
    .map((plugin) => ({ id: "-", version: plugin.version ?? "-", target: plugin.target }))
  const rows = [...server, ...targets]
    .filter(
      (item) =>
        (showHidden || preferences.get(item.target) !== "hidden") &&
        (!favoritesOnly || preferences.get(item.target) === "favorite"),
    )
    .toSorted(
      (a, b) =>
        Number(preferences.get(b.target) === "favorite") - Number(preferences.get(a.target) === "favorite") ||
        a.id.localeCompare(b.id) ||
        a.target.localeCompare(b.target),
    )
    .map((item) => [
      preferences.has(item.target) ? "[" + preferences.get(item.target) + "] " + item.id : item.id,
      /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(item.version) ? item.version.slice(0, 7) : item.version,
      item.target,
    ])
  if (!rows.length) return ""
  const table = [["ID", "VERSION", "SOURCE"], ...rows]
  const widths = [0, 1].map((index) => Math.max(...table.map((row) => row[index].length)))
  return table.map((row) => `${row[0].padEnd(widths[0])}  ${row[1].padEnd(widths[1])}  ${row[2]}`).join(EOL)
}
