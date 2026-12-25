import { expect, test } from "bun:test"
import path from "node:path"
import { mkdtemp, rm } from "node:fs/promises"
import { isolatedEnv } from "./fixture/environment"

test("maps cycles and missing imports without executing sources or following outside paths", async () => {
  const folder = await mkdtemp(path.join(import.meta.dir, "map-fixture-"))
  await using dir = {
    path: folder,
    [Symbol.asyncDispose]() {
      return rm(folder, { recursive: true, force: true })
    },
  }
  await Bun.write(
    path.join(dir.path, "entry.ts"),
    'import "./next.js"; import "./missing"; import "external"; throw new Error("never execute")',
  )
  await Bun.write(path.join(dir.path, "next.ts"), 'import "./entry"; import "../outside"; require("./entry")')
  const cli = path.join(import.meta.dir, "..")
  const run = Bun.spawn(
    [
      process.execPath,
      "--config=" + path.join(cli, "bunfig.toml"),
      "run",
      path.join(cli, "src/index.ts"),
      "dependency-map",
      "entry.ts",
    ],
    {
      cwd: dir.path,
      env: isolatedEnv(dir.path),
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const [out, err, code] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ])
  expect(code, err).toBe(0)
  const report = JSON.parse(out)
  expect(report.files).toEqual(["entry.ts", "next.ts"])
  expect(report.edges).toHaveLength(6)
  expect(report.edges).toContainEqual(expect.objectContaining({ to: "../outside", resolution: "unresolved" }))
  expect(report.edges).toContainEqual(expect.objectContaining({ to: "external", resolution: "external" }))
}, 20000)
