import { expect, test } from "bun:test"
import path from "node:path"
import { isolatedEnv } from "./fixture/environment"
import { tmpdir } from "./fixture/tmpdir"

test("review invalidates edited candidates and restores the exact original manifest", async () => {
  await using dir = await tmpdir()
  const env = isolatedEnv(dir.path)
  const target = path.join(dir.path, "config/skills/example/SKILL.md")
  const source = path.join(dir.path, "candidate.md")
  const original = "---\r\nname: example\r\ndescription: Test\r\n---\r\nFirst"
  await Bun.write(target, original)
  await Bun.write(source, original + " edit")
  async function run(...args: string[]) {
    const child = Bun.spawn([process.execPath, "src/index.ts", "skill-review", "example", ...args], {
      env,
      stdout: "pipe",
      stderr: "pipe",
    })
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { out, err, code }
  }
  const preview = await run("--from", source)
  expect(preview.code, preview.err).toBe(0)
  const { digest, current } = JSON.parse(preview.out)
  await Bun.write(source, "changed")
  expect((await run("--from", source, "--approve", digest)).code).toBe(1)
  expect(await Bun.file(target).text()).toBe(original)
  await Bun.write(source, original + " edit")
  expect((await run("--from", source, "--approve", digest)).code).toBe(0)
  expect(await Bun.file(target).text()).toBe(original + " edit")
  const restore = await run("--rollback", current)
  expect(restore.code, restore.err).toBe(0)
  expect((await run("--rollback", current, "--approve", JSON.parse(restore.out).digest)).code).toBe(0)
  expect(await Bun.file(target).text()).toBe(original)
  const folder = path.join(dir.path, "package")
  const extra = path.join(folder, "scripts", "new.txt")
  const removed = path.join(path.dirname(target), "old.txt")
  await Bun.write(removed, "restore")
  await Bun.write(path.join(folder, "SKILL.md"), "updated")
  await Bun.write(extra, "new")
  const args = ["--package", "--from", folder]
  const draft = await run(...args)
  expect(draft.code, draft.err).toBe(0)
  const plan = JSON.parse(draft.out)
  expect(plan.changes).toHaveLength(3)
  await Bun.write(extra, "mutated")
  expect((await run(...args, "--approve", plan.digest)).code).toBe(1)
  await Bun.write(extra, "new")
  const applied = await run(...args, "--approve", plan.digest)
  expect(applied.code, applied.err).toBe(0)
  expect(await Bun.file(removed).exists()).toBe(false)
  const revert = ["--package", "--rollback", plan.current]
  const restorePlan = await run(...revert)
  expect((await run(...revert, "--approve", JSON.parse(restorePlan.out).digest)).code).toBe(0)
  expect(await Bun.file(removed).text()).toBe("restore")
  expect(await Bun.file(target).text()).toBe(original)
  expect(await Bun.file(path.join(path.dirname(target), "scripts", "new.txt")).exists()).toBe(false)
}, 60000)
