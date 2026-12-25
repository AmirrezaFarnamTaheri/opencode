# Hermes features in OpenCode

Source: Hermes fork main `7924aba5f7d`, compared with NousResearch main `6875b4abf467`.
The range contains 162 commits, including 125 non-merge commits. The roadmap below
tracks the capabilities separately from the fixes and refactors in that range.
Target: OpenCode dev `1df3dca34ca8`.

## Desktop roadmap

| #   | Hermes feature                | OpenCode entry point and port status                                                                                                                                                                                                    |
| --- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01 | Route preview | Desktop previews the current composer override and source labels. Preview uses the session runner's model selection and variant validation. The report identifies the source of each choice. |
| 02 | Scope and change preview | Desktop review displays the session directory, Git branch, HEAD, changed paths and truncation. CLI preview accepts attachment paths. Desktop route and scope review lists the current composer attachments. |
| 03 | Activity and wait reasons | Desktop activity shows running and idle sessions, approval counts, queued inputs and the last recorded retry. New retries are retained separately from assistant state. The activity panel marks a pending retry while its scheduled time is in the future and the session is running. |
| 04 | Failed-step recovery | Desktop reviews the original workflow digest and recovery checkpoint before submission. The CLI forks before recovery and blocks reuse of a claimed digest. |
| 05 | Account and allowance clarity | Settings lists the three distinct Google connection methods and offers account selection and management. Private health reports show the saved default and configured pool. Live two-account and allowance checks remain open. |
| 06 | Budget and cost | Desktop activity shows recorded cost, limits, active reservations, estimates and admission status. Reservations are in-process. The Orchestrator uses stateless generation. |
| 07 | Delegation tree | Desktop activity lists descendants using the CLI paginated traversal and opens a selected descendant. View is refreshed on demand. |
| 08 | Results and verification | Desktop review shows the final matching tool state, including unfinished or absent. Receipts retain a sanitized export. |
| 09 | Context pressure | Desktop activity reports context estimates, thresholds and compaction counts. It can request threshold compaction when there are no blocking conditions. Desktop follows the submitted compaction by ID and reports waiting, running, completed or failed. |
| 10 | Memory inventory | Desktop review supports listing, editing, temporary sharing, withdrawing and forgetting worktree notes. |
| 11 | Recall provenance | Desktop recall shows source worktrees and files. Sanitized diagnostics omit those paths. |
| 12 | Tool readiness | Desktop review reports connector, skill and routine readiness. Existing Extensions controls handle connector state. The server prunes stale MCP catalog snapshots at startup and hourly. |
| 13 | Permission grants | Desktop review lists project grants, policy ages and computed expirations. Settings > Permission grants shows the current project policy and active, expired, or disabled grants. |
| 14 | Market review | Extensions imports MCP and plugin catalogs. Desktop review stages and rolls back multi-file UTF-8 skill packages. Catalog descriptions use locale fallback. |
| 15 | Routine reliability | Desktop readiness shows overdue runs and can dispatch an active idle routine with confirmation. |
| 16 | Branch comparison and resume | Desktop compares with an open session or session ID. Fork and resume review guard directory and Git HEAD before sending. |
| 17 | Reviewed workflows | Desktop edits ordered steps, reviews their digest and route, dispatches once and opens recovery. The journal remains local to the CLI. |
| 18 | Diagnostics | Desktop review can copy a sanitized report with activity, readiness, accounts and receipt data. |
| 19 | Code navigation | Desktop and CLI map Python, JavaScript and TypeScript dependencies without executing scanned modules. |
| 20 | Performance trends | Desktop compares cumulative and overlapping tool time, failures and changed-file counts against a baseline. |
| 21 | Sources and evidence | Desktop browses receipts, sources, citations and tool calls and can capture and verify private offline file snapshots. Snapshots can be deleted from disk. |

## Other fork changes

- Subscription accounts and provider admission (`26df4506081`, `2d5e8df98dc`, `771b571e4ff`)
  use native OpenCode credential refresh and opt-in rotation. Live lifecycle verification needs provider accounts.
  Hermes CLI account directories and sign-in state belong to Hermes.
- Durable connector receipts, scoped grants, skill rollback and autonomous budgets (`18f995177fe`,
  `5be07884c1e`) are implemented within the limits below.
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

## Session tree budget

Set `OPENCODE_SESSION_TREE_BUDGET_USD` on the server to check recorded USD cost
across a session, its ancestors and all their descendants before each primary
attempt, title, session generation and compaction request. The default is
unlimited. Zero or invalid values block these requests. A reached threshold
stops new requests. This is not a billing cap. Concurrent requests can finish
after the check, unpriced work may record zero cost, and deleting sessions
removes their recorded cost from the tree.

## Readiness and routine recovery

Run `opencode readiness` in the project directory to list MCP connection states,
skills and routine outcomes, including late, skipped and failed runs. Overdue
time measures how long an active idle routine has been due. Add `--sanitize`
to omit names and IDs. Neither mode includes prompts, commands or output.
Use `opencode readiness --run-routine ID` to explicitly start an active idle
routine in this directory. This can repeat side effects. Check readiness again
for the final outcome when the server reports a running job.

## Reviewed workflows

Save an ordered JSON array of prompts in `steps.json`. Review the complete
plan before approving it. For example, use the same agent and model for both
commands and substitute the digest printed by the preview.

```sh
opencode run --workflow steps.json --agent build --model provider/model --preview
opencode run --workflow steps.json --agent build --model provider/model --approve-workflow DIGEST
```

Approval covers the prompt sequence, requested route, directory, server target,
title and archival choice. It does not grant tool permissions. Each digest can
be claimed once per local state directory. Receipts under `workflow-receipts`
record step indices and session IDs without prompt text.

If a step ends unconfirmed, check its session for external effects first.
Add `--recover-workflow DIGEST` to the preview and execution commands, using
the failed attempt's digest for recovery and the new digest for approval.
Recovery forks the original session and starts at the unconfirmed step. It can repeat
effects from that step. A crash that left only a started record requires manual
inspection and cannot be retried by this command.

## Reviewing local skills

Use `opencode skill-review NAME --from FILE` to print the installed and proposed
user skill manifests. Append `--approve DIGEST` after reviewing the change.
The result includes the previous revision. Restore it by reviewing
`opencode skill-review NAME --rollback REVISION` and approving the new digest.
Only the named skill's SKILL.md changes. Scripts and auxiliary files stay in place.
Review the full manifest for instructions you trust before applying it.

## Dependency map

Run `opencode dependency-map src/index.ts` from the directory you want to scan.
The JSON lists JavaScript and TypeScript runtime imports without executing them.
The resolver follows common relative paths, labels package imports as external,
and marks missing or out-of-tree relative imports unresolved. It does not interpret
custom bundler aliases. Each scan is limited to 2,000 files and 32 MiB.

## Importing API keys

Use `opencode auth import --keys-for INTEGRATION` with a comma or newline
separated list on standard input. Pass a file path instead to read a local file.
The command skips duplicate keys, preserves the active stored credential and
assigns numbered labels. Integrations that require additional fields use
`opencode auth login`. Import stores credentials on the selected server.

## Recall and session scope

Use `opencode project-notes --recall` to see the local source and notes eligible
for the next local request. Private, withdrawn and expired notes are excluded.
Use `opencode run --session ID --expect-directory PATH` to check the resolved
directory before session creation or prompt submission. This guards the
directory, not the current Git commit.

## MCP dispatch receipts

Set `OPENCODE_MCP_RECEIPT_DIR` on the server to an absolute, private directory
outside your repositories. After permission approval, model-issued MCP calls
without a read-only hint claim an exclusive file keyed by session, message,
call, server and tool identity. Logs contain only a digest, timestamp and
status. A claim blocks another dispatch under the same identity, including
after a restart. A returned response does not prove a remote effect. Calls
with new IDs, MCP app actions and non-MCP transports are outside this guard.

## Offline evidence

Desktop **Export → Evidence index (includes paths)** saves message IDs, file
paths, routes, attachment positions and individual tool outcomes without prompt
text or tool payloads. Treat this file as private. For a shareable aggregate,
choose **Session receipt** instead.

CLI receipts also index HTTP links mentioned in assistant text by message and
content position. The index omits credentials, queries and fragments. Paths
can contain private information. Use `--sanitize` to omit links entirely.
These are references from the transcript, not independently verified sources.

## Plugin preferences

Use `opencode plugin list --favorite ID` to pin an installed package or local
plugin. Use `--hide ID` to leave it enabled while hiding its listing. Filter
with `--favorites-only`, inspect hidden entries with `--show-hidden`, or clear
a preference with `--reset ID`. Preferences stay on the local machine and
apply to the same target across projects.

## Account and connector rotation

Set OPENCODE_ACCOUNT_POOLS on the server to a JSON object and restart the server.
Use the integration and credential IDs from unsanitized `auth list --health`.
For MCP, configure separate remote server names with independent credentials.
Only group accounts that have the same data access and billing authorization.

```json
{
  "provider:openai": ["<credential ID A>", "<credential ID B>"],
  "mcp:docs": ["docs", "docs-secondary"]
}
```

Provider selection advances on model resolution within each resolver. Copilot pooling requires credential-specific endpoints and is disabled. Key and OAuth
entries are eligible. External credentials, named identities, shared sign-ins and
accounts marked as requiring authentication are excluded from selection. Explicit
provider identities retain precedence. Each configured pool overrides the default
selection without changing the saved account. Empty or unavailable pools fail closed.

Model-issued MCP tools rotate across connected remote aliases with identical URLs
and tool definitions. Alternate calls require permission under both names. Attached
clients and app views do not participate. Configure each logical name you want to
balance. A direct call to an unlisted alias still uses that alias. No failed call is
automatically replayed by the pool. Counters are local and reset on restart.

## Review and verification

Use `run --preview` in the local checkout to see Git status, excluding submodules.
Pass the full commit to `--expect-head` when running against a local service or
standalone server. This checks HEAD, not uncommitted content. Workflow digests
also bind that option. The check cannot protect against later concurrent edits.

`session export SESSION --require-tool NAME --sanitize` prints a receipt and exits
with status 1 if the last matching call is missing, unfinished or failed.
Completion alone does not establish that the tool verified the desired result.

Set OPENCODE_PERMISSION_ACTION_AGES_MS on the server to a JSON map such as
`{"bash":60000,"edit":0}` to limit saved approvals by action. Zero disables reuse.
The shortest of the global, wildcard, saved rule and requested action limits wins.
Malformed policy disables reuse of saved approvals.

## Marketplace and agent import

Run opencode marketplace catalog.json in a terminal to search and select MCP
servers or OpenCode plugins. Use --list to preview names without installing.
A catalog accepts mcpServers in the JSON format shared by Claude Desktop and
other agents. It also accepts a plugins array with name, package and optional
description fields. Review the selected source before installing. The importer
does not transfer environment variables, headers or authentication credentials.

Set OPENCODE_SESSION_REQUEST_RESERVE_USD alongside the tree budget to reserve a
fixed estimate for active model work in this server process. The estimate can
include model retries. Actual billed usage can exceed the estimate. Separate
server processes do not share these reservations.

## Windows development launch

After building OpenCode Dev, run packages/desktop/scripts/launch-windows-dev.ps1.
The launcher points Desktop at the checkout CLI. Desktop starts or discovers
its managed local service and handles the connection. The launch uses
--local-server to enable that service for the current process. Explicit
--server and --no-local-server options retain precedence.

## Evidence integrity

Run opencode evidence RECEIPT to record its SHA-256 digest and byte count.
Run opencode evidence RECEIPT --expect DIGEST to check the file offline.
A changed file returns status 1. The output omits the input path and contents.

On desktop, catalog import is under Settings > Extensions > Import catalog.
Hermes YAML with mcp_servers and Claude JSON with mcpServers are accepted.
Review identifies connector collisions and the destination. Plugin descriptions
can supply translations keyed by locale, falling back to language and description.
Review commands and arguments locally before trusting a package.

## Local desktop review

In the command palette of a managed local session, choose Review session and
evidence. Activity is a point-in-time tree. A recorded retry may have ended.
The command also exposes threshold compaction, final tool status, comparison
by baseline session ID, evidence, worktree notes, readiness, routine dispatch,
local account health and sanitized diagnostics. Sharing from this menu lasts
seven days. Account health and unsanitized output are private.

Capture a local file with opencode evidence FILE --snapshot NEW_FILE. The new
private JSON contains the original path and base64 content, up to 16 MiB of
source data. Keep it separate from shareable receipts. Delete the snapshot
file to remove that copy. Verify with opencode evidence NEW_FILE --verify.
Supply --source FILE to check the current source, or --expect DIGEST for an
independent content digest. An embedded digest alone cannot prove authenticity.
Verification does not follow paths in the snapshot or authenticate metadata.

## Google Antigravity and Orchestrator

Desktop Providers lists Google · Antigravity, Google AI Ultra plan, and Gemini
API key as separate connections. Choose Google · Antigravity for the CLI sign-in.
After connecting, use the account menu on the Antigravity provider row to add,
select, rename or remove an account. OpenCode
uses the installed Antigravity CLI, its own Google sign-in, and its ACP model
catalog. When the browser shows the Antigravity authorization code, paste it
into the OpenCode connection dialog. Sign-in and model discovery use the same
isolated ACP home. OpenCode registers the account after ACP returns its models. Existing primary CLI references remain usable. Shared Google sessions
cannot be registered as additional accounts. The Google AI Ultra connection still uses Google's
separate plan eligibility check.

OpenCode uses the standard account picker and opt-in provider pool. ACP checks
the selected model against the account's live catalog when it starts a request.
This integration currently supports text requests and does not expose ACP file
or tool requests to the OpenCode session.

Choose Orchestrator above the chat composer, or find Plan current draft in
the desktop command palette. Pick
the planner and its effort, preview which model will execute, and review or edit
the proposed plan before inserting it. A saved planner applies to that server
and project in Desktop. Generation uses the stateless text endpoint, so it
uses the planner's allowance outside the session-tree reservation.
