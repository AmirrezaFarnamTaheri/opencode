import { expect, test } from "bun:test"

test("auth health distinguishes duplicate labels and keeps support output anonymous", async () => {
  const account = { type: "credential", label: "private-name", method: "oauth" }
  const integrations = [
    {
      id: "private-provider",
      connections: [
        { ...account, id: "private-active", status: { status: "needs_auth", message: "private-error" } },
        { ...account, id: "private-backup" },
      ],
    },
    { id: "missing", connections: [], experimental: { status: { status: "needs_auth" } } },
  ]
  const usage = { workspace: { name: "private-workspace" }, budgets: [{ limit: 10, spent: 7 }] }
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === "/api/plugin") return Response.json({ data: [{}] })
      if (url.pathname === "/api/integration") return Response.json({ data: integrations })
      if (url.pathname.endsWith("/limits")) return Response.json({ data: usage })
      return Response.json({ data: { version: "local" } })
    },
  })
  for (const flag of ["--health", "--sanitize"]) {
    const child = Bun.spawn([process.execPath, "src/index.ts", "auth", "list", "--server", server.url.href, flag], {
      stdout: "pipe",
      stderr: "pipe",
    })
    const [output, error, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(code, error).toBe(0)
    const report = JSON.parse(output)
    expect(report.accounts[0].connections).toMatchObject([
      { selected: true, status: "needs_auth" },
      { selected: false, status: "configured" },
    ])
    expect(report.accounts[1].status).toBe("needs_auth")
    expect(report.workspace.budgets[0].remaining).toBe(3)
    expect(output).not.toContain("private-error")
    if (flag === "--sanitize") expect(output).not.toContain("private")
    else expect(report.accounts[0].connections[0].id).toBe("private-active")
  }
}, 90000)
