import { createHash } from "node:crypto"
import { capture, verifySnapshot } from "../../run/snapshot"
import { open } from "node:fs/promises"
import { Effect, Option } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"

export default Runtime.handler(Commands.commands.evidence, (input) =>
  Effect.tryPromise(async () => {
    const expected = Option.getOrUndefined(input.expect)
    if (expected !== undefined && !/^[a-f0-9]{64}$/.test(expected)) throw new Error("Expected a SHA-256 digest")
    const output = Option.getOrUndefined(input.snapshot)
    const source = Option.getOrUndefined(input.source)
    if (source !== undefined && !input.verify) throw new Error("--source requires --verify")
    if (output !== undefined) {
      if (input.verify || expected !== undefined) throw new Error("Capture and verification are separate operations")
      process.stdout.write(JSON.stringify(await capture(input.file, output)) + "\n")
      return
    }
    if (input.verify) {
      const result = await verifySnapshot(input.file, source, expected)
      process.stdout.write(JSON.stringify(result) + "\n")
      if (!result.verified || ["changed", "missing"].includes(result.source)) process.exitCode = 1
      return
    }
    const hash = createHash("sha256")
    const file = await open(input.file, "r")
    let bytes = 0
    try {
      if (!(await file.stat()).isFile()) throw new Error("Select a regular evidence file")
      for await (const chunk of file.createReadStream({ autoClose: false })) {
        hash.update(chunk)
        bytes += chunk.length
      }
    } finally {
      await file.close()
    }
    const sha256 = hash.digest("hex")
    const verified = expected === undefined ? undefined : sha256 === expected
    process.stdout.write(
      JSON.stringify({ version: 1, id: "sha256:" + sha256, sha256, bytes, verified }, null, 2) + "\n",
    )
    if (verified === false) process.exitCode = 1
  }),
)
