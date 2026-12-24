import { expect, test } from "bun:test"
import path from "node:path"
import { isolatedEnv } from "./fixture/environment"
import { tmpdir } from "./fixture/tmpdir"

test("installs a reviewed global connector without a session and rejects changed entries", async () => {
  await using temp = await tmpdir()
  const file = path.join(temp.path, "catalog.json")
  const env = isolatedEnv(temp.path)
  const write = (url: string) => Bun.write(file, JSON.stringify({ mcpServers: { fixture: { url } } }))
  const run = async (...flags: string[]) => {
    const child = Bun.spawn([process.execPath, "src/index.ts", "marketplace", file, "--global", ...flags], {
      env,
      stdout: "pipe",
      stderr: "pipe",
    })
    const [out, error, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { out, error, code }
  }
  await write("https://example.com/mcp")
  const review = await run("--review")
  expect(review.code, review.error).toBe(0)
  const [entry] = JSON.parse(review.out)
  await write("https://example.com/changed")
  expect((await run("--install", entry.id)).code).not.toBe(0)
  await write("https://example.com/mcp")
  const install = await run("--install", entry.id)
  expect(install.code, install.error).toBe(0)
  const config = await Bun.file(path.join(temp.path, "xdg-config", "opencode", "opencode.json")).json()
  expect(config.mcp.servers.fixture.url).toBe("https://example.com/mcp")
}, 30000)
