import { Context } from "effect"

export const Config = Context.Reference<string | undefined>("@opencode/AccountPools", {
  defaultValue: () => process.env.OPENCODE_ACCOUNT_POOLS,
})

export function members(raw: string | undefined, key: string): string[] | undefined {
  if (!raw) return
  const config: unknown = JSON.parse(raw)
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Expected account pool map")
  const values: unknown = Object.entries(config).find(([name]) => name === key)?.[1]
  if (values === undefined) return
  if (!Array.isArray(values) || !values.length || values.some((id) => typeof id !== "string" || !id.trim()))
    throw new Error("Invalid account pool")
  return [...new Set<string>(values)]
}

export function rotation() {
  const last = new Map<string, string>()
  return <T>(key: string, ids: string[], lookup: (id: string) => T | undefined) => {
    const start = ids.indexOf(last.get(key) ?? "") + 1
    for (let n = 0; n < ids.length; n++) {
      const id = ids[(start + n) % ids.length]
      const value = lookup(id)
      if (value === undefined) continue
      last.set(key, id)
      return value
    }
  }
}
