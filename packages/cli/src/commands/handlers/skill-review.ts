import { createHash, randomUUID } from "node:crypto"
import { lstat, mkdir, readFile, rename, writeFile, unlink } from "node:fs/promises"
import path from "node:path"
import { Effect, Option } from "effect"
import { Flock } from "@opencode/util/flock"
import { Global } from "@opencode/util/global"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { reviewPackage } from "../../run/skill-package"
import { errorMessage } from "../../util/error"

const hash = (text: string) => createHash("sha256").update(text).digest("hex")
async function manifest(file: string) {
  const stat = await lstat(file)
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error("Expected a regular SKILL.md up to 1 MiB")
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readFile(file))
  if (!text.trim() || text.includes("\0")) throw new Error("Invalid skill manifest")
  return text
}

export default Runtime.handler(Commands.commands["skill-review"], (input) =>
  Effect.gen(function* () {
    const global = yield* Global.Service
    const name = input.name
    if (!/^[a-z0-9][a-z0-9_-]{0,99}$/.test(name) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name))
      return yield* Effect.fail(new Error("Invalid skill directory name"))
    const root = path.join(global.config, "skills")
    const dir = path.join(root, name)
    const target = path.join(dir, "SKILL.md")
    const history = path.join(global.state, "skill-revisions", name)
    const source = Option.getOrUndefined(input.from)
    const rollback = Option.getOrUndefined(input.rollback)
    const approval = Option.getOrUndefined(input.approve)
    if (
      (source === undefined) === (rollback === undefined) ||
      (rollback !== undefined && !/^[0-9a-f]{64}$/.test(rollback))
    )
      return yield* Effect.fail(new Error("Choose --from FILE or --rollback REVISION"))
    yield* Effect.acquireUseRelease(
      Effect.promise((signal) => Flock.acquire(target, { dir: path.join(global.state, "locks"), signal })),
      () =>
        Effect.tryPromise(async () => {
          for (const folder of [root, dir])
            if (!(await lstat(folder)).isDirectory()) throw new Error("Refusing linked skill directory")
          if (input.package) {
            const result = await reviewPackage(dir, source, rollback, approval)
            return process.stdout.write(JSON.stringify(result) + "\n")
          }
          const before = await manifest(target)
          const after = await manifest(source ?? path.join(history, rollback + ".md"))
          const current = hash(before),
            next = hash(after)
          if (rollback && rollback !== next) throw new Error("Revision contents changed")
          const digest = hash(JSON.stringify([target, current, next]))
          if (approval === undefined)
            return process.stdout.write(JSON.stringify({ name, current, next, digest, before, after }, null, 2) + "\n")
          if (approval !== digest) throw new Error("Review is stale. Review the current and proposed manifests again.")
          await mkdir(history, { recursive: true, mode: 0o700 })
          const backup = path.join(history, current + ".md")
          await writeFile(backup, before, { flag: "wx", mode: 0o600 }).catch(async (error) => {
            if (error.code !== "EEXIST" || (await manifest(backup)) !== before) throw error
          })
          const temp = target + "." + randomUUID() + ".tmp"
          await writeFile(temp, after, { flag: "wx", mode: 0o600 })
          try {
            if ((await manifest(target)) !== before) throw new Error("Installed skill changed during review")
            await rename(temp, target)
          } catch (error) {
            await unlink(temp)
            throw error
          }
          process.stdout.write(JSON.stringify({ name, installed: next, rollback: current }) + "\n")
        }),
      (lock) => Effect.promise(() => lock.release()),
    )
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error instanceof Error && error.cause ? error.cause : error) + "\n")
        process.exitCode = 1
      }),
    ),
  ),
)
