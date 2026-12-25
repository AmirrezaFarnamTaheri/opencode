import { expect, test } from "bun:test"
import path from "node:path"
import { isolatedEnv } from "../fixture/environment"
import { tmpdir } from "../fixture/tmpdir"

test("review binds a workflow to its steps, runs in order and prevents duplicate submission", async () => {
  await using dir = await tmpdir()
  const file = path.join(dir.path, "steps.json")
  const prompts: string[] = []
  let message = ""
  const session = {
    id: "ses_1",
    projectID: "project",
    location: { directory: process.cwd() },
    time: { created: 1, updated: 1 },
  }
  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const p = new URL(req.url).pathname
      if (p === "/api/info") return Response.json({ data: { version: "local" } })
      if (p === "/api/location")
        return Response.json({
          directory: process.cwd(),
          project: { id: "project", directory: process.cwd(), canonical: dir.path },
        })
      if (p.endsWith("/fork")) return Response.json({ data: { ...session, id: "ses_fork" } })
      if (p === "/api/session/ses_fork") return Response.json({ data: { ...session, id: "ses_fork" } })
      if (p === "/api/session" || p === "/api/session/ses_1") return Response.json({ data: session })
      if (p === "/api/event")
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue('data: {"id":"evt_connected","type":"server.connected","data":{}}\n\n')
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        )
      if (p.endsWith("/prompt")) {
        const body = await req.json()
        prompts.push(body.text)
        message = body.id
        return Response.json({
          data: { id: message, sessionID: "ses_1", time: { created: 1 }, type: "user", payload: {}, delivery: "steer" },
        })
      }
      if (p.endsWith("/message"))
        return Response.json({
          data: [
            {
              id: "msg_idle",
              type: "idle",
              outcome: prompts.length === 2 ? "failed" : "succeeded",
              time: { created: 2 },
            },
            { id: message, type: "user", time: { created: 1 } },
          ],
          cursor: {},
        })
      if (req.method !== "GET") return new Response(null, { status: 204 })
      return Response.json({ data: [] })
    },
  })
  async function run(...args: string[]) {
    const child = Bun.spawn(
      [
        process.execPath,
        "src/index.ts",
        "run",
        "--server",
        server.url.href,
        "--agent",
        "build",
        "--model",
        "test/model",
        ...(args.includes("--workflow-steps") ? [] : ["--workflow", file]),
        ...args,
      ],
      {
        env: isolatedEnv(dir.path),
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        signal: AbortSignal.timeout(12000),
      },
    )
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { out, err, code }
  }
  await Bun.write(file, '["first","second"]')
  const preview = await run("--preview")
  expect(preview.code, preview.err).toBe(0)
  const { digest } = JSON.parse(preview.out)
  const inline = await run("--preview", "--directory", process.cwd(), "--workflow-steps", '["first","second"]')
  expect(inline.code, inline.err).toBe(0)
  expect(JSON.parse(inline.out).digest).toBe(digest)
  await Bun.write(file, '["modified"]')
  expect((await run("--approve-workflow", digest)).code).toBe(1)
  expect(prompts).toEqual([])
  await Bun.write(file, '["first","second"]')
  const result = await run("--approve-workflow", digest)
  expect(result.code, result.err + result.out).toBe(1)
  expect((await run("--approve-workflow", digest)).code).toBe(1)
  expect(prompts).toEqual(["first", "second"])
  const retry = await run("--recover-workflow", digest, "--preview")
  expect(retry.code, retry.err).toBe(0)
  const plan = JSON.parse(retry.out)
  expect(plan.recovery.index).toBe(1)
  expect(plan.digest).not.toBe(digest)
  const recovered = await run("--recover-workflow", digest, "--approve-workflow", plan.digest)
  expect(recovered.code, recovered.err + recovered.out).toBe(0)
  expect(prompts).toEqual(["first", "second", "second"])
}, 60000)
