import { expect, test } from "bun:test"

test("inspect follows child pages, reports waits and omits private data", async () => {
  const writes: string[] = []
  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url)
      const path = url.pathname
      if (request.method === "POST") {
        writes.push(path)
        return Response.json({ data: {} })
      }
      if (path === "/api/info") return Response.json({ data: { version: "local" } })
      if (path === "/api/session/active") return Response.json({ data: { ses_child: { type: "running" } } })
      if (path === "/api/session/ses_root") return Response.json({ data: { id: "ses_root", title: "secret" } })
      if (path === "/api/session") {
        const first = url.searchParams.get("parentID") === "ses_root" && !url.searchParams.has("cursor")
        return Response.json({
          data: first ? [{ id: "ses_child", parentID: "ses_root" }] : [],
          cursor: { next: first ? "next" : null },
        })
      }
      if (path.endsWith("/export")) {
        return Response.json({
          data: { messages: [{ type: "assistant", retry: { attempt: 2, at: 100, error: "secret" } }] },
        })
      }
      if (path.endsWith("/context/usage"))
        return Response.json({
          data: {
            estimatedTotal: 91,
            window: { limit: 100, compactionTrigger: 90 },
            compactionCount: 1,
          },
        })
      if (path.endsWith("/permission") || path.endsWith("/inbox"))
        return Response.json({ data: path.includes("ses_child") ? [{ text: "secret" }] : [] })
      return new Response(null, { status: 404 })
    },
  })
  const proc = Bun.spawn(
    [
      process.execPath,
      "src/index.ts",
      "session",
      "inspect",
      "ses_root",
      "--compact-if-needed",
      "--sanitize",
      "--retries",
      "--server",
      server.url.href,
    ],
    { stdout: "pipe", stderr: "pipe" },
  )
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  expect(code, err).toBe(0)
  expect(out).not.toMatch(/secret|ses_/)
  const report = JSON.parse(out)
  expect(report.compactionRequested).toBe(true)
  expect(writes).toEqual(["/api/session/ses_root/compact"])
  expect(report.running).toBe(1)
  expect(report.sessions).toHaveLength(2)
  expect(report.sessions[1]).toMatchObject({
    parent: 0,
    retry: { attempt: 2, at: 100 },
    approvals: 1,
    queued: 1,
    running: true,
    context: { atTrigger: true, compactions: 1 },
  })
}, 30000)
