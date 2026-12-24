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
}, 30000)
