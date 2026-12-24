# Hermes features in OpenCode

Source: Hermes fork main `7924aba5f7d`, compared with NousResearch main `6875b4abf467`.
The range contains 162 commits, including 125 non-merge commits. The roadmap below
tracks the capabilities separately from the fixes and refactors in that range.
Target: OpenCode dev `e6a12c267125`.

## Desktop roadmap

| #   | Hermes feature                | OpenCode entry point and port status                                                                                                                                                                                                    |
| --- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01  | Route preview                 | Core agent and model resolver already choose models. Preview of the resolved route and temporary overrides remain open.                                                                                                                 |
| 02  | Scope and change preview      | Core location, workspace and file-diff tools expose the inputs. A consolidated pre-run preview remains open.                                                                                                                            |
| 03  | Activity and wait reasons     | Session events and the TUI session route carry activity. Audit explicit wait reasons across queue, approval and retry before adding UI.                                                                                                 |
| 04  | Failed-step recovery          | Session execution restart exists. Exact-step recovery and duplicate-side-effect handling remain open.                                                                                                                                   |
| 05  | Account and allowance clarity | Core identity, credentials and usage limits are the owners. Account health and allowance attribution still need behavioral parity checks.                                                                                               |
| 06  | Budget and cost               | Session stats already record tokens and cost. Pre-dispatch budget enforcement remains open, including auxiliary and child work.                                                                                                         |
| 07  | Delegation tree               | Core subagent and job mechanisms exist. Parent-child discovery and parallel work display need verification across clients.                                                                                                              |
| 08  | Results and verification      | CLI tool statistics now display succeeded, failed and unfinished counts separately, with p50 retained. Per-run evidence and verification receipts remain open.                                                                          |
| 09  | Context pressure              | Core context usage and compaction exist. Verify the warnings and recovery evidence in each client.                                                                                                                                      |
| 10  | Memory inventory              | Local instruction discovery and session search offer native storage and retrieval surfaces. Shared, expiring worktree notes are loaded from the user configuration directory. The CLI can list, edit, share, withdraw and forget notes. |
| 11  | Recall provenance             | Core instruction injection already records file paths. Shared notes include their source file and worktree. Interactive recall inspection remains open.                                                                                 |
| 12  | Tool readiness                | Core tool registry and MCP modules are the owners. A consolidated readiness and cleanup view remains open.                                                                                                                              |
| 13  | Permission grants             | Core permissions own approval. Expiry and receipt-backed external side effects remain open.                                                                                                                                             |
| 14  | Market review                 | OpenCode plugin catalog and lifecycle own installation. Staged upgrade review, translation and rollback need separate parity checks.                                                                                                    |
| 15  | Routine reliability           | OpenCode has core automation and jobs. Exposure of missed runs and manual recovery remains open.                                                                                                                                        |
| 16  | Branch comparison and resume  | Session forking, worktrees and snapshots exist. Comparison and safe resume across branches remain open.                                                                                                                                 |
| 17  | Reviewed workflows            | Custom commands and automation are extension points. Persisted approved steps and invalidation on draft changes remain open.                                                                                                            |
| 18  | Diagnostics                   | Core event logging and CLI server connection diagnostics are entry points. Redacted support exports need explicit coverage.                                                                                                             |
| 19  | Code navigation               | Native search and reference tools cover discovery. A dependency map remains open.                                                                                                                                                       |
| 20  | Performance trends            | Session stats expose cost, tool timing and activity. Overlap-aware wall time and historical bottleneck trends remain open.                                                                                                              |
| 21  | Sources and evidence          | References, artifacts and web search exist. Offline citations and reusable evidence browsing remain open.                                                                                                                               |

## Other fork changes

- Subscription accounts and provider admission (`26df4506081`, `2d5e8df98dc`, `771b571e4ff`)
  need native OpenCode identity and request-dispatch changes, including lifecycle checks per provider.
  Hermes CLI account directories and sign-in state belong to Hermes.
- Durable connector receipts, scoped grants, skill rollback and autonomous budgets (`18f995177fe`,
  `5be07884c1e`) require real OpenCode action and recovery integration.
- Windows runtime, installer, test-harness and performance fixes are implementation-specific.
  Reproduce the corresponding OpenCode issue before importing any algorithm or maintenance change.

The CLI change adapts the Hermes outcome grouping in `102bb6e7cb8` to
`opencode stats --tools` and `--full`. The detail display reports actual counts
instead of an error percentage that omits unfinished calls. Structured output
continues to use the existing server data schema.

## Project notes

Run these commands from the worktree root, or pass `--directory` with that root.

```sh
opencode project-notes --title Runtime --text "Use the pinned Bun version."
opencode project-notes --title Runtime --share --days 7
opencode project-notes
opencode project-notes --title Runtime --unshare
opencode project-notes --title Runtime --forget
```

Creating or editing a note keeps it private until you share it. The CLI
operates on the configuration of this machine.

Create `project-notes.json` in the OpenCode user configuration directory. Use the
absolute path of the worktree root and set `shared` to `true` for notes you want
included in that worktree's model requests.

```json
[
  {
    "directory": "E:/opencode",
    "title": "Runtime",
    "text": "Use the Bun version pinned in package.json.",
    "shared": true
  }
]
```

Set `expiresAt` to a Unix timestamp in milliseconds to give a note a deadline.
Changing `shared` to `false` withdraws it while keeping the local copy. When a note
expires or is withdrawn, OpenCode updates the model context on the next request.
The original conversation prefix remains available in the session history.
Malformed files and files over 32 KiB contribute no notes.

## Session receipts

Run `opencode session export SESSION_ID --receipt` for the recorded routes,
snapshot file list, usage, compactions and tool outcomes. Add `--sanitize` to
omit routes, paths and individual calls. Busy time measures the union of
recorded execution intervals. Cumulative time counts concurrent work separately.
The receipt describes recorded activity. A successful tool call alone cannot
establish that a verification target passed.

## Before a run

Use `opencode run --preview` with the usual session, fork, agent, model and
attachment flags. The JSON shows the requested route, inherited choices and
source directory. A null agent or model defers selection to the server.
Preview leaves worktree creation, attachment reads and prompt submission to the run.

Use `opencode auth list --health` for selected connections, sign-in issues and
workspace allowances. Configured credentials have not undergone a live provider
probe. The workspace budget applies to the reported workspace. Use
`opencode auth list --sanitize` to omit integration IDs, credential labels,
account IDs and the workspace name.

Use `opencode session export SESSION_ID --compare BASELINE_ID` to compare
cost, failed steps, file counts and execution time. Positive deltas mean
the selected session used more than the baseline. Per-tool totals include
concurrent work. Source references identify the user message and zero-based
attachment position in the original export. Call references identify the
assistant message and tool call. Neither includes file contents or tool output.
Add `--sanitize` to remove those references and per-tool breakdowns.

## Saved project approvals

Set `OPENCODE_SAVED_PERMISSION_MAX_AGE_MS=3600000` on the server to honor
saved project approvals for one hour after approval or editing. Reading a grant
does not extend it. After expiry, the normal permission policy applies again.
Choosing Allow always renews the grant. Zero or an invalid value disables
saved approvals. This filter leaves stored rules intact, so removing the setting
restores the original unlimited lifetime, including for previously filtered rules.

## Delegation and diagnostics

Run `opencode session inspect SESSION_ID --sanitize` for a support snapshot.
Each row points to its parent by index. The report includes active work,
pending permission and inbox counts, cost, compactions and the context
threshold when available. A null context means usage was unavailable.
The active list is sampled once. The rest can change as the tree is read.
Omit `--sanitize` to include session IDs.

On desktop, open a live session and choose **More options → Export → Session
receipt**. The JSON includes aggregate timings, counts, outcome and usage.
It omits prompt text, paths, provider names, tool names and session IDs.
