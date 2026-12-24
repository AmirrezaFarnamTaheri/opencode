import { createHash } from "node:crypto"
import { open } from "node:fs/promises"
import { Effect, Option } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"

export default Runtime.handler(Commands.commands.evidence, (input) =>
  Effect.tryPromise(async () => {
    const expected = Option.getOrUndefined(input.expect)
    if (expected !== undefined && !/^[a-f0-9]{64}$/.test(expected)) throw new Error("Expected a SHA-256 digest")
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
