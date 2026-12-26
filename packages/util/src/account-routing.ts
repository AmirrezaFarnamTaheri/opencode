import { Flock } from "./flock.js"
import { Global } from "./global.js"
import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

export const algorithms = ["default", "round-robin", "least-used", "priority"] as const
type Strategy = (typeof algorithms)[number]
const file = (key: string) => path.join(Global.Path.state, "routing", createHash("sha256").update(key).digest("hex"))
export async function policy(key: string): Promise<{ strategy: Strategy; off: string[] }> {
  const raw = await readFile(file(key), "utf8").catch((error) => {
    if (error.code === "ENOENT") return
    throw error
  })
  if (raw === undefined) return { strategy: "default", off: [] }
  const value = JSON.parse(raw)
  if (
    !algorithms.includes(value.strategy) ||
    !Array.isArray(value.off) ||
    value.off.some((id: unknown) => typeof id !== "string")
  )
    throw Error("Invalid routing settings")
  return value
}
export async function update(
  key: string,
  strategy: Strategy,
  off: string[],
  expected?: { strategy: Strategy; off: string[] },
) {
  if (!algorithms.includes(strategy) || !Array.isArray(off) || off.some((id) => typeof id !== "string"))
    throw Error("Invalid routing settings")
  const target = file(key)
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
  const lease = await Flock.acquire(target)
  try {
    const current = await policy(key)
    if (
      expected &&
      (current.strategy !== expected.strategy || JSON.stringify(current.off) !== JSON.stringify(expected.off))
    )
      throw Error("Routing changed. Refresh and retry.")
    const temp = target + "." + randomUUID()
    await writeFile(temp, JSON.stringify({ strategy, off }), { mode: 0o600, flag: "wx" })
    await rename(temp, target)
  } finally {
    await lease.release()
  }
}

export function monitor() {
  const stats = new Map<string, { steps: number; tokens: number; errors: number; until: number; last: number }>()
  function get(id: string) {
    return stats.get(id) ?? { steps: 0, tokens: 0, errors: 0, until: 0, last: 0 }
  }
  function record(id: string, tokens: number, error: boolean, delay?: number) {
    const old = get(id)
    const last = Date.now()
    stats.set(id, {
      steps: old.steps + 1,
      tokens: old.tokens + tokens,
      errors: old.errors + Number(error),
      last,
      until: Math.max(old.until, delay === undefined ? 0 : last + delay),
    })
  }
  return { get, record }
}
export const usage = monitor()
export function available(ids: string[], settings: { strategy: Strategy; off: string[] }, now = Date.now()) {
  const blocked = new Set(settings.off)
  const ready = ids.filter((id) => !blocked.has(id) && usage.get(id).until <= now)
  if (settings.strategy !== "least-used") return ready
  const min = ready.reduce((best, id) => Math.min(best, usage.get(id).steps), Infinity)
  return ready.filter((id) => usage.get(id).steps === min)
}
