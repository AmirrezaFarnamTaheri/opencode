import { Global } from "@opencode/util/global"
import { createHash } from "node:crypto"
import { mkdir, open, readFile } from "node:fs/promises"
import path from "node:path"
import type { RunCommandInput } from "./run"

const receiptDir = path.join(Global.Path.state, "workflow-receipts")
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")

async function recoveryPoint(prior: string, original: string, count: number) {
  if (!/^[a-f0-9]{64}$/.test(prior)) throw new Error("Invalid workflow receipt digest")
  const text = await readFile(path.join(receiptDir, prior + ".jsonl"), "utf8")
  const events = text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
  const last = events.at(-1)
  if (
    events[0]?.approved !== prior ||
    events[0]?.original !== original ||
    last?.status !== "unconfirmed" ||
    !Number.isSafeInteger(last.index) ||
    last.index < 0 ||
    last.index >= count ||
    typeof last.session !== "string" ||
    !last.session.startsWith("ses_")
  )
    throw new Error("No matching unconfirmed step. Inspect the prior session before retrying.")
  return {
    prior,
    index: Number(last.index),
    session: String(last.session),
    warning: "Recovery forks the original session before retrying. Check for previous external side effects first.",
  }
}

export async function review(input: RunCommandInput, file: string) {
  if (
    input.message.length ||
    input.auto ||
    input.continue ||
    input.fork ||
    input.session ||
    input.file.length ||
    input.worktree !== undefined
  )
    throw new Error(
      "Workflows require a fresh session without additional prompts, attachments, worktrees or automatic approvals",
    )
  if (!input.model || !input.agent) throw new Error("Specify --model and --agent to review the workflow route")
  const text = input.workflowSteps ?? (await readFile(file, "utf8"))
  const steps: unknown = JSON.parse(text)
  if (
    !Array.isArray(steps) ||
    steps.length === 0 ||
    !steps.every((step): step is string => typeof step === "string" && !!step.trim())
  )
    throw new Error("Expected a JSON array of nonempty prompt strings")
  const endpoint = new URL(input.server.endpoint.url)
  const server = input.server.standalone
    ? "standalone"
    : input.server.service
      ? "local service"
      : endpoint.origin + endpoint.pathname
  const plan = {
    server,
    title: input.title,
    archived: !!input.archived,
    directory: process.cwd(),
    expectHead: input.expectHead,
    model: input.model,
    agent: input.agent,
    steps,
  }
  const original = hash(plan)
  const recovery =
    input.recoverWorkflow === undefined ? undefined : await recoveryPoint(input.recoverWorkflow, original, steps.length)
  return { plan, original, recovery, digest: recovery ? hash({ original, recovery }) : original }
}

export async function executeReviewed(
  draft: Awaited<ReturnType<typeof review>>,
  approved: string | undefined,
  signal: AbortSignal,
  submit: (prompt: string, session?: string) => Promise<string | undefined>,
) {
  if (approved !== draft.digest) throw new Error("Workflow approval mismatch. Review the current plan with --preview.")
  const dir = receiptDir
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, draft.digest + ".jsonl")
  // Claim before dispatch. A crash can leave a step uncertain, never safe to replay automatically.
  const log = await open(file, "wx", 0o600).catch((error) => {
    if (error.code === "EEXIST")
      throw new Error("Workflow already claimed. Check its receipt before starting another run: " + file)
    throw error
  })
  const record = async (event: object) => {
    await log.writeFile(JSON.stringify({ ...event, time: Date.now() }) + "\n")
    await log.sync()
  }
  try {
    await record({ approved, original: draft.original, prior: draft.recovery?.prior, steps: draft.plan.steps.length })
    let session = draft.recovery?.session
    for (const [index, prompt] of draft.plan.steps.entries()) {
      if (index < (draft.recovery?.index ?? 0)) continue
      if (signal.aborted) return
      await record({ index, status: "started", session })
      session = await submit(prompt, session)
      if (!session || signal.aborted || process.exitCode) {
        await record({ index, status: "unconfirmed", session })
        return
      }
      await record({ index, status: "completed", session })
    }
  } finally {
    await log.close()
  }
}
