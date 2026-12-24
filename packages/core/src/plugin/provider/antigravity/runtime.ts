import { execFile, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { lstat, mkdir } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import { Readable, Writable } from "node:stream"
import { ndJsonStream } from "@agentclientprotocol/sdk"
import { z } from "zod"
import { Global } from "@opencode/util/global"

const root = path.join(Global.Path.data, "antigravity-accounts")
const primary = "agy-local-primary"
const exec = promisify(execFile)
const safe = /^[a-zA-Z0-9._-]+$/
const choice = z.object({ value: z.string(), disabled: z.boolean().optional() })
const sessionInfo = z.object({
  sessionId: z.string().min(1),
  configOptions: z.array(z.object({ id: z.string(), category: z.string().nullish(), options: z.unknown() })).nullish(),
  models: z
    .object({ availableModels: z.array(z.object({ modelId: z.string(), disabled: z.boolean().optional() })) })
    .nullish(),
})
const update = z.object({
  sessionId: z.string(),
  update: z.object({ sessionUpdate: z.string(), content: z.object({ text: z.string() }) }),
})
const reply = z.object({ stopReason: z.string() })

async function account(key: string, create = false) {
  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (
      /^(GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_API_KEY|GEMINI_API_KEY|GOOGLE_GENAI_USE_VERTEXAI|OPENCODE_SERVER_PASSWORD|ANTIGRAVITY_API_KEY)$/i.test(
        name,
      )
    )
      delete env[name]
  }
  if (key === primary) return { env, args: ["acp"] }
  if (!/^agy-local-[a-f0-9-]{36}$/.test(key)) throw new Error("Invalid Antigravity account")
  const name = "account-" + key.slice(10)
  const home = path.join(root, name)
  const gemini = path.join(home, ".gemini")
  for (const folder of [root, home, gemini]) {
    if (create)
      await mkdir(folder, { mode: 0o700 }).catch((e) => {
        if (folder !== home && e.code === "EEXIST") return
        throw e
      })
    if (!(await lstat(folder)).isDirectory()) throw new Error("Invalid Antigravity account directory")
  }
  if (existsSync(path.join(gemini, "antigravity-unified-session")))
    throw new Error("Google shares this login across apps. Use the primary Antigravity account.")
  return {
    env: { ...env, HOME: home, USERPROFILE: home, GEMINI_HOME: gemini },
    args: ["acp", "--gemini-dir", ".gemini", "--app-data-dir", name],
  }
}

async function isolated<T>(key: string, work: (cwd: string) => Promise<T>) {
  if (key !== primary && !/^agy-local-[a-f0-9-]{36}$/.test(key)) throw new Error("Invalid account")
  const cwd = path.join(Global.Path.state, "antigravity-probes", key)
  await mkdir(cwd, { recursive: true, mode: 0o700 })
  if (!(await lstat(cwd)).isDirectory()) throw new Error("Invalid probe directory")
  return work(cwd)
}

export async function login(binary: string, signal: AbortSignal) {
  const key = "agy-local-" + randomUUID()
  await mkdir(Global.Path.data, { recursive: true, mode: 0o700 })
  const { env } = await account(key, true)
  return isolated(key, async (cwd) => {
    const child = spawn(binary, ["login", "--no-browser"], {
      cwd,
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    })
    const exit = new Promise<number | null>((resolve) => {
      child.once("error", () => resolve(null))
      child.once("close", resolve)
    })
    child.stdin.on("error", () => {})
    const close = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }
    const url = await new Promise<string>((resolve, reject) => {
      let output = ""
      const onData = (chunk: Buffer) => {
        output = (output + chunk.toString("utf8")).slice(-32768)
        const candidate = output.match(/https:\/\/accounts\.google\.com\/[^\s]+(?=\s)/)?.[0]
        if (candidate) resolve(candidate)
      }
      const abort = () => reject(new Error("Antigravity sign-in cancelled"))
      child.stdout.on("data", onData)
      child.stderr.on("data", onData)
      const timer = setTimeout(() => reject(new Error("Antigravity did not return a Google sign-in URL")), 10000)
      signal.addEventListener("abort", abort, { once: true })
      if (signal.aborted) abort()
      void exit.then(() => reject(new Error("Antigravity exited before returning a Google sign-in URL")))
      void exit.then(() => {
        clearTimeout(timer)
        signal.removeEventListener("abort", abort)
      })
    }).catch((error) => {
      close()
      throw error
    })
    return {
      url,
      close,
      async complete(code: string, completionSignal: AbortSignal) {
        const input = code.trim()
        if (!input || input.length > 4096 || /[\r\n\0]/.test(input))
          throw new Error("Paste the authorization code from Google")
        completionSignal.addEventListener("abort", close, { once: true })
        if (completionSignal.aborted) close()
        try {
          child.stdin.end(input + "\n")
          if ((await exit) !== 0)
            throw new Error("Antigravity rejected the code. Start sign-in again and paste the new code.")
          await account(key)
          const status = await exec(binary, ["login", "--status"], {
            cwd,
            env,
            signal: completionSignal,
            windowsHide: true,
            timeout: 10000,
          }).catch(() => {
            throw new Error("Antigravity could not confirm the signed-in account")
          })
          const match = /Signed in as ([^@\s]+)@([\w.-]+)/i.exec(status.stdout + status.stderr)
          const label = match
            ? match[1] + (match[2].toLowerCase() === "gmail.com" ? "" : "@" + match[2])
            : "Google · " + key.slice(-6)
          return { key, label }
        } finally {
          completionSignal.removeEventListener("abort", close)
        }
      },
    }
  })
}

export function selection(raw: unknown) {
  const session = sessionInfo.parse(raw)
  const option = session.configOptions?.find((o) => o.id === "model" || o.category === "model")
  const candidates = option
    ? z
        .array(z.union([choice, z.object({ options: z.array(choice) })]))
        .parse(option.options)
        .flatMap((item) => ("options" in item ? item.options : [item]))
    : (session.models?.availableModels.map((item) => ({ value: item.modelId, disabled: item.disabled })) ?? [])
  const ids = [
    ...new Set(candidates.filter((item) => !item.disabled && safe.test(item.value)).map((item) => item.value)),
  ]
  const sessionId = session.sessionId
  return {
    ids,
    sessionId,
    select(model: string) {
      if ((option || candidates.length) && !ids.includes(model))
        throw new Error("This Antigravity account does not offer the selected model")
      return option
        ? { method: "session/set_config_option", params: { sessionId, configId: option.id, value: model } }
        : { method: "session/set_model", params: { sessionId, modelId: model } }
    },
  }
}

export async function session(
  binary: string,
  key: string,
  cwd: string,
  signal: AbortSignal,
  request?: { model: string; prompt: string; emit: (text: string) => void },
) {
  const { env, args } = await account(key)
  const child = spawn(binary, args, { cwd, env, signal, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] })
  const exited = new Promise<void>((resolve) => child.once("close", () => resolve()))
  const stream = ndJsonStream(
    Writable.toWeb(child.stdin),
    Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>,
  )
  const reader = stream.readable.getReader()
  const writer = stream.writable.getWriter()
  child.on("error", () => {
    void reader.cancel().catch(() => undefined)
  })
  child.stdin.on("error", () => {
    void reader.cancel().catch(() => undefined)
  })
  let seq = 0
  let active = ""
  async function rpc(method: string, params: Record<string, unknown>) {
    const id = ++seq
    await writer.write({ jsonrpc: "2.0", id, method, params })
    while (true) {
      const { value: msg, done } = await reader.read()
      if (done) throw new Error("Antigravity exited during " + method)
      if ("method" in msg) {
        if (msg.method === "session/update") {
          const event = update.safeParse(msg.params)
          if (
            event.success &&
            event.data.sessionId === active &&
            event.data.update.sessionUpdate === "agent_message_chunk"
          )
            request?.emit(event.data.update.content.text)
        } else if ("id" in msg && msg.id != null) {
          if (msg.method === "session/request_permission")
            await writer.write({ jsonrpc: "2.0", id: msg.id, result: { outcome: { outcome: "cancelled" } } })
          else await writer.write({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Not available" } })
        }
        continue
      }
      if (msg.id !== id) continue
      if ("error" in msg)
        throw new Error(
          "Antigravity rejected " + method + " (" + msg.error.code + "). Check the selected Google account and model.",
        )
      return msg.result
    }
  }
  try {
    await rpc("initialize", { protocolVersion: 1, clientCapabilities: {} })
    const catalog = selection(await rpc("session/new", { cwd, mcpServers: [] }))
    if (!request) return catalog.ids
    active = catalog.sessionId
    const route = catalog.select(request.model)
    await rpc(route.method, route.params)
    const result = reply.parse(
      await rpc("session/prompt", { sessionId: active, prompt: [{ type: "text", text: request.prompt }] }),
    )
    if (result.stopReason !== "end_turn") throw new Error("Antigravity stopped: " + result.stopReason)
    return catalog.ids
  } finally {
    child.stdin.end()
    await reader.cancel().catch(() => undefined)
    const timer = setTimeout(() => child.kill(), 1000)
    await exited
    clearTimeout(timer)
  }
}

export function discover(binary: string, key: string, signal: AbortSignal) {
  return isolated(key, async (cwd) => {
    const ids = await session(binary, key, cwd, AbortSignal.any([signal, AbortSignal.timeout(15000)])).catch(() => [])
    if (ids.length) return ids
    const { env } = await account(key)
    const result = await exec(binary, ["models"], { env, cwd, signal, timeout: 20000, windowsHide: true })
    return [
      ...new Set(
        result.stdout.split(/\r?\n/).flatMap((line) => {
          const [id, title] = line.split("\t")
          return title?.trim() && safe.test(id) ? [id] : []
        }),
      ),
    ]
  })
}
