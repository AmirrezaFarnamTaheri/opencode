import { test, expect } from "bun:test"
import { mkdtemp, rm, unlink } from "node:fs/promises"
import path from "node:path"
import { isolatedEnv } from "./fixture/environment"

test("offline capture, missing and changed source, corruption, and isolated Python imports", async () => {
  const cwd = await mkdtemp(path.join(import.meta.dir, "evidence-"))
  const cli = path.join(import.meta.dir, "..")
  async function run(code: number, ...args: string[]) {
    const proc = Bun.spawn(
      [process.execPath, "--config=" + path.join(cli, "bunfig.toml"), "run", path.join(cli, "src/index.ts"), ...args],
      {
        env: isolatedEnv(cwd),
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [out, err, status] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    expect(status, err).toBe(code)
    expect(out).not.toContain(cwd)
    expect(out).not.toContain("private material")
    return JSON.parse(out)
  }
  try {
    const file = path.join(cwd, "main.py")
    await Bun.write(file, "import sys, sibling\nfrom . import missing\nraise Exception('private material')")
    await Bun.write(path.join(cwd, "sibling.py"), "import main")
    const map = await run(0, "dependency-map", "main.py")
    expect(map.files).toEqual(["main.py", "sibling.py"])
    expect(map.edges.map((e: { resolution: string }) => e.resolution)).toEqual([
      "external",
      "local",
      "unresolved",
      "local",
    ])
    const record = await run(0, "evidence", "main.py", "--snapshot", "copy.json")
    const check = ["evidence", "copy.json", "--verify", "--expect", record.id.slice(7)]
    expect((await run(0, ...check, "--source", "main.py")).source).toBe("verified")
    await Bun.write(file, "# changed")
    expect((await run(1, ...check, "--source", "main.py")).source).toBe("changed")
    await unlink(file)
    expect((await run(1, ...check, "--source", "main.py")).source).toBe("missing")
    expect((await run(0, ...check)).verified).toBe(true)
    const snapshot = Bun.file(path.join(cwd, "copy.json"))
    await Bun.write(snapshot, JSON.stringify({ ...(await snapshot.json()), content: "YWJj" }))
    expect((await run(1, ...check)).verified).toBe(false)
  } finally {
    await rm(cwd, { force: true, recursive: true })
  }
}, 60000)
