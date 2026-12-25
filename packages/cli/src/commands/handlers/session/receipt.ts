import type { SessionTransferData } from "@opencode/client"

export function receipt(data: SessionTransferData, sanitize: boolean) {
  const steps = data.messages.filter((message) => message.type === "assistant")
  const calls = steps.flatMap((step) =>
    step.content
      .filter((part) => part.type === "tool")
      .map((part) => ({
        messageID: step.id,
        callID: part.id,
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
  const timings = new Map<string, { count: number; cumulativeMs: number; failed: number }>()
  for (const call of calls) {
    if (!call.name) continue
    const row = timings.get(call.name) ?? { count: 0, cumulativeMs: 0, failed: 0 }
    row.count++
    if (call.status === "error") row.failed++
    if (call.start !== undefined && call.end !== undefined && call.end >= call.start)
      row.cumulativeMs += call.end - call.start
    timings.set(call.name, row)
  }
  const sources = sanitize
    ? undefined
    : data.messages.flatMap((message) =>
        message.type === "user"
          ? (message.files ?? []).map((file, index) => ({
              messageID: message.id,
              index,
              mime: file.mime,
              name: file.name,
              source: file.source.type,
            }))
          : [],
      )
  const citations = sanitize
    ? undefined
    : steps.flatMap((step) =>
        step.content.flatMap((part, index) => {
          if (part.type !== "text") return []
          const links = new Set<string>()
          for (const match of part.text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
            const url = URL.parse(match[0].replace(/[.,;:!?\])]+$/, ""))
            if (!url || url.username || url.password) continue
            links.add(url.origin + url.pathname)
          }
          return Array.from(links, (url) => ({ messageID: step.id, index, url }))
        }),
      )
  const files = new Set(steps.flatMap((step) => step.snapshot?.files ?? []))
  return {
    sources,
    citations,
    retries: steps.filter((step) => step.retry).length,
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
      byTool: sanitize
        ? undefined
        : Array.from(timings, ([name, row]) => ({ name, ...row })).sort(
            (a, b) => b.cumulativeMs - a.cumulativeMs || a.name.localeCompare(b.name),
          ),
      calls: sanitize ? undefined : calls,
    },
  }
}
