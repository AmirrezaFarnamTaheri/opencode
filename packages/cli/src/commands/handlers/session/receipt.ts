import type { SessionTransferData } from "@opencode/client"

export function receipt(data: SessionTransferData, sanitize: boolean) {
  const steps = data.messages.filter((message) => message.type === "assistant")
  const calls = steps.flatMap((step) =>
    step.content
      .filter((part) => part.type === "tool")
      .map((part) => ({
        name: sanitize ? undefined : part.name,
        status: part.state.status,
        start: part.time.ran,
        end: part.time.completed,
      })),
  )
  const intervals = calls
    .flatMap(({ start, end }) => (start !== undefined && end !== undefined && end >= start ? [{ start, end }] : []))
    .sort((a, b) => a.start - b.start)
  let busy = 0
  let total = 0
  let until = -Infinity
  for (const { start, end } of intervals) {
    total += end - start
    busy += Math.max(0, end - Math.max(start, until))
    until = Math.max(until, end)
  }
  const files = new Set(steps.flatMap((step) => step.snapshot?.files ?? []))
  return {
    outcome: data.info.outcome ?? "unknown",
    cost: data.info.cost,
    tokens: data.info.tokens,
    steps: steps.length,
    failedSteps: steps.filter((step) => step.error || step.finish === "error").length,
    compactions: data.messages.filter((message) => message.type === "compaction").map((message) => message.status),
    routes: sanitize ? undefined : steps.map((step) => ({ agent: step.agent, model: step.model })),
    changedFileCount: files.size,
    changedFiles: sanitize ? undefined : [...files].sort(),
    tools: {
      succeeded: calls.filter((call) => call.status === "completed").length,
      failed: calls.filter((call) => call.status === "error").length,
      unfinished: calls.filter((call) => call.status === "streaming" || call.status === "running").length,
      timedCalls: intervals.length,
      busyMs: busy,
      cumulativeMs: total,
      calls: sanitize ? undefined : calls,
    },
  }
}
