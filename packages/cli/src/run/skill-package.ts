import { createHash, randomUUID } from "node:crypto"
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"

type Entry = { file: string; content: string; mode: number }
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")

async function inventory(root: string) {
  const entries: Entry[] = []
  let bytes = 0
  let count = 0
  async function visit(folder: string, depth: number) {
    if (depth > 20 || !(await lstat(folder)).isDirectory()) throw new Error("Invalid or linked skill directory")
    for (const name of (await readdir(folder)).sort()) {
      if (++count > 512 || name === ".git")
        throw new Error("Review a skill with at most 512 entries and no .git directory")
      const full = path.join(folder, name)
      const stat = await lstat(full)
      if (stat.isDirectory()) {
        await visit(full, depth + 1)
        continue
      }
      bytes += stat.size
      if (!stat.isFile() || stat.nlink !== 1 || bytes > 4 * 1024 * 1024)
        throw new Error("Expected unlinked regular files totaling at most 4 MiB")
      const content = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(await readFile(full))
      if (content.includes("\0")) throw new Error("Only UTF-8 text packages can be reviewed")
      entries.push({ file: path.relative(root, full), content, mode: stat.mode & 0o777 })
    }
  }
  await visit(root, 0)
  if (!entries.some((e) => e.file === "SKILL.md" && e.content.trim())) throw new Error("Missing SKILL.md")
  return entries
}

export async function reviewPackage(
  dir: string,
  source: string | undefined,
  revision: string | undefined,
  approval: string | undefined,
) {
  const store = path.join(path.dirname(path.dirname(dir)), ".skill-history", path.basename(dir))
  const before = await inventory(dir)
  const after = await inventory(source ?? path.join(store, revision!))
  const current = hash(before)
  const next = hash(after)
  if (revision && revision !== next) throw new Error("Revision contents changed")
  const digest = hash([dir, current, next])
  if (approval === undefined) {
    const files = new Set([...before, ...after].map((e) => e.file))
    const changes = Array.from(files, (file) => ({
      file,
      before: before.find((e) => e.file === file),
      after: after.find((e) => e.file === file),
    })).filter((e) => hash(e.before ?? null) !== hash(e.after ?? null))
    return { current, next, digest, changes }
  }
  if (approval !== digest) throw new Error("Package changed. Review it again.")
  for (const folder of [path.dirname(store), store]) {
    await mkdir(folder, { mode: 0o700 }).catch((error) => {
      if (error.code !== "EEXIST") throw error
    })
    if (!(await lstat(folder)).isDirectory()) throw new Error("Invalid package history")
  }
  const stage = path.join(store, randomUUID())
  const backup = path.join(store, current)
  await mkdir(stage, { mode: 0o700 })
  try {
    for (const entry of after) {
      const file = path.join(stage, entry.file)
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
      await writeFile(file, entry.content, { flag: "wx", mode: entry.mode })
      if (process.platform !== "win32") await (await import("node:fs/promises")).chmod(file, entry.mode)
    }
    if (hash(await inventory(stage)) !== next || hash(await inventory(dir)) !== current)
      throw new Error("Skill changed during staging")
    const exists = await lstat(backup).catch((error) => {
      if (error.code !== "ENOENT") throw error
    })
    if (exists && hash(await inventory(backup)) !== current) throw new Error("Backup changed")
    const previous = exists ? path.join(store, randomUUID()) : backup
    await rename(dir, previous)
    try {
      if (hash(await inventory(previous)) !== current) throw new Error("Concurrent skill modification")
      await rename(stage, dir)
    } catch (error) {
      await rename(previous, dir)
      throw error
    }
    if (exists) await rm(previous, { recursive: true })
    return { installed: next, rollback: current }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
