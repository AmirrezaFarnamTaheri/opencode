import { expect, test } from "bun:test"
import { tmpdir } from "./fixture/tmpdir"
import { isolatedEnv } from "./fixture/environment"
test("plugin listing preferences survive CLI restart and never mutate server registrations", async () => {
  await using dir = await tmpdir()
  const methods: string[] = []
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      methods.push(req.method)
      if (new URL(req.url).pathname === "/api/info") return Response.json({ data: { version: "local" } })
      return Response.json({
        data: ["alpha", "beta"].map((id) => ({
          id,
          source: { type: "package", target: "package-" + id, version: "1" },
        })),
      })
    },
  })
  async function run(...args: string[]) {
    const child = Bun.spawn(
      [process.execPath, "src/index.ts", "plugin", "list", "--server", server.url.href, ...args],
      { env: isolatedEnv(dir.path), stdout: "pipe", stderr: "pipe" },
    )
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(code, err).toBe(0)
    return out
  }
  expect(await run("--favorite", "beta")).toContain("[favorite] beta")
  expect(await run("--favorites-only")).not.toContain("alpha")
  expect(await run("--hide", "alpha")).not.toContain("alpha")
  expect(await run("--show-hidden")).toContain("[hidden] alpha")
  expect(await run("--reset", "alpha")).toContain("package-alpha")
  expect(methods.every((method) => method === "GET")).toBe(true)
}, 45000)
