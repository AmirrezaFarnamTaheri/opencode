import { expect, test } from "bun:test"
import type { SessionTransferData } from "@opencode/client"

test("session export reports overlapping tool time and omits sensitive details on request", async () => {
  const tokens = { input: 5, output: 4, reasoning: 0, cache: { read: 0, write: 0 } }
  const data: SessionTransferData = {
    info: {
      id: "ses_test",
      projectID: "project",
      location: { directory: "/private" },
      cost: 1,
      tokens,
      time: { created: 0, updated: 20 },
    },
    messages: [
      {
        type: "user",
        id: "msg_source",
        text: "secret",
        time: { created: 0 },
        files: [
          {
            data: "YWJj",
            mime: "text/plain",
            name: "private.txt",
            source: { type: "uri", uri: "https://example.org/secret" },
          },
        ],
      },
      {
        id: "msg_test",
        type: "assistant",
        agent: "build",
        model: { providerID: "private-provider", id: "model" },
        time: { created: 0 },
        snapshot: { files: ["private.ts"] },
        content: [
          {
            type: "text",
            text: "[Source](https://example.org/article?key=secret#section) https://secret@example.org/hidden",
          },
          {
            type: "tool",
            id: "a",
            name: "private-tool",
            time: { created: 0, ran: 1, completed: 11 },
            state: { status: "completed", input: {}, content: [{ type: "text", text: "secret output" }] },
          },
          {
            type: "tool",
            id: "b",
            name: "read",
            time: { created: 4, ran: 5, completed: 15 },
            state: { status: "error", input: {}, error: { type: "failed", message: "secret error" } },
          },
          {
            type: "tool",
            id: "c",
            name: "shell",
            time: { created: 7, ran: 8 },
            state: { status: "running", input: {}, metadata: {} },
          },
        ],
      },
    ],
  }
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname.endsWith("/message"))
        return Response.json({
          data: url.pathname.includes("/ses_baseline/") ? [] : data.messages,
          cursor: { next: null },
        })
      if (url.pathname.endsWith("/ses_baseline/export"))
        return Response.json({ data: { info: { ...data.info, cost: 0.25 }, messages: [] } })
      return Response.json({ data: url.pathname.endsWith("/export") ? data : { version: "local" } })
    },
  })
  for (const flags of [
    [],
    ["--sanitize", "--require-tool", "private-tool"],
    ["--require-tool", "read"],
    ["--compare", "ses_baseline"],
    ["--sanitize", "--compare", "ses_baseline"],
  ]) {
    const child = Bun.spawn(
      [
        process.execPath,
        "src/index.ts",
        "session",
        "export",
        "ses_test",
        "--server",
        server.url.href,
        "--receipt",
        ...flags,
      ],
      { stdout: "pipe", stderr: "pipe" },
    )
    const [output, error, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(code, error).toBe(flags.includes("read") ? 1 : 0)
    const report = JSON.parse(output)
    if (flags.includes("--compare"))
      expect(report.delta).toMatchObject({ cost: 0.75, steps: 1, failedSteps: 0, busyMs: 14, changedFileCount: 1 })
    expect((report.current ?? report).tools).toMatchObject({
      succeeded: 1,
      failed: 1,
      unfinished: 1,
      busyMs: 14,
      cumulativeMs: 20,
    })
    expect(output).not.toContain("secret")
    const current = report.current ?? report
    if (flags.includes("--sanitize")) {
      expect(output).not.toContain("private")
      expect(output).not.toContain("msg_source")
      expect(output).not.toContain("example.org")
      expect(output).not.toContain("byTool")
    } else {
      expect(current.citations).toEqual([{ messageID: "msg_test", index: 0, url: "https://example.org/article" }])
      expect(current.sources[0]).toMatchObject({ messageID: "msg_source", name: "private.txt", index: 0 })
      expect(current.tools.calls[0]).toMatchObject({ messageID: "msg_test", callID: "a" })
      expect(current.tools.byTool).toContainEqual({ name: "read", count: 1, cumulativeMs: 10, failed: 1 })
      if (report.delta) expect(report.delta.byTool).toContainEqual({ name: "read", cumulativeMs: 10, failed: 1 })
    }
  }
}, 90000)
