import { createHash } from "node:crypto"
import { open, realpath, writeFile } from "node:fs/promises"
import { Schema } from "effect"

const maximum = 16 * 1024 * 1024
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex")
const manifest = Schema.decodeUnknownSync(
  Schema.Struct({
    version: Schema.Literal(1),
    captured: Schema.String.check(Schema.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)),
    source: Schema.String,
    sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
    content: Schema.String,
  }),
)

async function read(file: string, limit: number) {
  const handle = await open(file, "r")
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > limit) throw new Error("Choose a regular file within the snapshot size limit")
    const data = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < data.length) {
      const result = await handle.read(data, offset, data.length - offset, offset)
      if (!result.bytesRead) break
      offset += result.bytesRead
    }
    if (offset !== stat.size) throw new Error("File size changed during capture")
    return data.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

export async function capture(file: string, output: string) {
  const source = await realpath(file)
  const data = await read(source, maximum)
  const captured = new Date().toISOString()
  const sha256 = digest(data)
  const snapshot = { version: 1, source, captured, sha256, content: data.toString("base64") }
  await writeFile(output, JSON.stringify(snapshot), { mode: 0o600, flag: "wx" })
  return { version: 1, id: "sha256:" + sha256, captured, bytes: data.length }
}

// Never follow a source path supplied by a potentially untrusted snapshot.
export async function verifySnapshot(file: string, compare?: string, expected?: string) {
  const snapshot = manifest(JSON.parse((await read(file, maximum * 2)).toString()))
  const data = Buffer.from(snapshot.content, "base64")
  const verified =
    data.toString("base64") === snapshot.content &&
    digest(data) === snapshot.sha256 &&
    (!expected || expected === snapshot.sha256)
  const result = { version: 1, id: "sha256:" + snapshot.sha256, captured: snapshot.captured, verified }
  if (!compare || !verified) return { ...result, source: "unchecked" }
  const current = await read(compare, maximum).catch((error) => {
    if (error.code !== "ENOENT") throw error
  })
  return { ...result, source: !current ? "missing" : digest(current) === snapshot.sha256 ? "verified" : "changed" }
}
