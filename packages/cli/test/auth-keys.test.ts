import { expect, test } from "bun:test"
import { tmpdir } from "./fixture/tmpdir"
import { isolatedEnv } from "./fixture/environment"
import type { CredentialCreateInput } from "@opencode/client"

test("key imports keep selection, skip duplicates and never echo secrets", async () => {
  await using dir = await tmpdir()
  const records: CredentialCreateInput[] = []
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (path === "/api/info") return Response.json({ data: { version: "local" } })
      if (path === "/api/plugin") return Response.json({ data: [{}] })
      if (path === "/api/integration")
        return Response.json({ data: [{ id: "sample", name: "Sample", connections: [], methods: [{ type: "key" }] }] })
      if (path === "/api/credential" && req.method === "GET") return Response.json({ data: records })
      if (path === "/api/credential" && req.method === "POST") {
        const body = await req.json()
        if (body.value.key === "fixture-error") return new Response("fixture-error", { status: 500 })
        records.push(body)
        return Response.json({ data: body })
      }
      return new Response(null, { status: 404 })
    },
  })
  async function run(text: string) {
    const child = Bun.spawn(
      [process.execPath, "src/index.ts", "auth", "import", "--keys-for", "sample", "--server", server.url.href],
      { env: isolatedEnv(dir.path), stdin: new Blob([text]), stdout: "pipe", stderr: "pipe" },
    )
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(out + err).not.toContain("fixture-")
    return code
  }
  expect(await run("fixture-one,fixture-two\nfixture-one")).toBe(0)
  expect(await run("fixture-two,fixture-three,fixture-error")).toBe(1)
  expect(await run("fixture-two,fixture-three")).toBe(0)
  expect(records.map((row) => row.activate)).toEqual([false, false, false])
  expect(records.map((row) => row.label)).toEqual(["Key 1", "Key 2", "Key 3"])
}, 30000)
