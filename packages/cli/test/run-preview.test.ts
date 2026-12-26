import { expect, test } from "bun:test"

test("run preview reads the parent route without forking or submitting a prompt", async () => {
  const requests: string[] = []
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      requests.push(request.method)
      if (url.pathname === "/api/location")
        return Response.json({ directory: "/parent", project: { id: "project", directory: "/parent" } })
      if (url.pathname === "/api/model/default" && url.searchParams.get("preview") === "true")
        return Response.json({
          route: {
            agent: "plan",
            agentSource: "session",
            modelSource: "explicit",
            model: { providerID: "new", id: "next", variant: "high" },
          },
        })
      const session = {
        id: "ses_parent",
        agent: "plan",
        model: { providerID: "old", id: "original" },
        location: { directory: "/parent" },
        cost: 3,
      }
      return Response.json({ data: url.pathname.endsWith("/ses_parent") ? session : { version: "local" } })
    },
  })
  const child = Bun.spawn(
    [
      process.execPath,
      "src/index.ts",
      "run",
      "--server",
      server.url.href,
      "--preview",
      "--session",
      "ses_parent",
      "--fork",
      "--model",
      "new/next#high",
      "private prompt",
    ],
    { stdout: "pipe", stderr: "pipe" },
  )
  const [output, error, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect(code, error).toBe(0)
  expect(requests).toEqual(["GET", "GET", "GET"])
  expect(JSON.parse(output)).toMatchObject({
    action: "fork",
    directory: "/parent",
    agent: "plan",
    model: { providerID: "new", id: "next", variant: "high" },
    previousCost: 3,
  })
  expect(output).not.toContain("private prompt")
  requests.length = 0
  const guarded = Bun.spawn(
    [
      process.execPath,
      "src/index.ts",
      "run",
      "--server",
      server.url.href,
      "--session",
      "ses_parent",
      "--fork",
      "--expect-directory",
      "/another-project",
      "private prompt",
    ],
    { stdout: "pipe", stderr: "pipe" },
  )
  const [diagnostic, guardedCode] = await Promise.all([new Response(guarded.stderr).text(), guarded.exited])
  expect(guardedCode).toBe(1)
  expect(diagnostic).toContain("--expect-directory")
  expect(requests.every((method) => method === "GET")).toBe(true)
}, 90000)
