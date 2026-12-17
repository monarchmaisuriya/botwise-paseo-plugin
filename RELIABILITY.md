# Work tracking and recovery

Botwise owns accepted work records around native Paseo agents. The model's output is a report, not authoritative evidence that an external effect or deliverable succeeded.

## Operational guarantees and limits

- Item writes validate the entire next snapshot before saving. Invalid required text leaves the existing ledger unchanged.
- Automation admission is serialized before dispatch. Each bot permits at most 20 active or unknown attempts; schedules can allow overlap or skip while active. Protected unknown execution/delivery survives terminal-history pruning.
- Workers save intended native identity before creation and link receipts through the item store. Closing an item does not stop workers. Unknown attempts are never automatically relaunched.
- A worker-ended notice is claimed as `sending` in the same write that records the worker's end, so a repeated end hook never sends twice. A pause before the send prevents it. A send left `sending` by a restart becomes `uncertain` and is not resent.
- Remembered approvals match the exact command string and folder the live request shows. The rule is read from the request on the host, never from the client. They also compare the tool name and its whole input, and apply only to chats the owner started (not automation or webhook runs, workers, delegated chats or connector chats). approvals.json and webhooks.json are written with mode 0600.
- Webhooks listen on 127.0.0.1 only and compare the secret in constant time; a wrong secret, method or path is 404. A call is counted before its body is read, so simultaneous calls cannot pass the per-minute limit, and starts a run through the same admission as Run now; it is never retried. A hook whose bot or automation is gone is removed on its next call.
- MCP server configs live in each bot's `mcp.json` (mode 0600). An import re-reads the other app's file on the host; the client only names the server. A bot's servers never replace a server of the same name set by the provider or another plugin.
- Chat names and pins live in `chats.json` under the data root and only change how Botwise lists chats; if the file cannot be read, chats are listed as they are.
- The daily log is append-only text; a failed write is logged and never fails the turn.
- Follow-up passes write their counters without changing an item's `updatedAt`, so a pass is not activity. Each pass is recorded in `followups.json` (latest 50). A send that fails or is interrupted is recorded and not retried; the counters it already wrote stay.
- Connector acceptance saves the incoming event and duplicate-detection mark together. Authorization and thread ownership are rechecked before handoff. Pending never-dispatched work can continue after temporary inspection failure. Ambiguous create/send outcomes are not replayed.
- Host queue acceptance, ended execution, reported evidence and delivered output are distinct. Reported failed checks remain failed even when the item is closed. Owner assertions are labeled separately from bot reports.
- Automatic memory cleanup removes exact duplicate fact-line bytes only, without a model call. Different dates, sources, negations, whitespace and line endings remain distinct. History and Undo preserve recovery.
- Skill descriptions are derived from bounded text metadata or prose. They aid selection without expanding permissions or loading disabled content.

These are single-process local file protocols, not transactions spanning arbitrary remote services. Stable identifiers support correlation; they do not establish exactly-once effects. Slack acknowledgement precedes local journal acceptance. GitHub/Jira catch-up is bounded by lookback, paging and comment windows. Events lost before local acceptance may not be recovered.

## Inspecting uncertainty

Workflow runs preserve separate definition snapshots, instances, attempts and owner decisions. Admission persists native identity and quota reservations before dispatch. Exact initial-message/turn correlation is required for native completion; unrelated turns do not finish the attempt. Interrupted tracking becomes unknown without replay. Acknowledged unknown execution retains an unconfirmed-termination marker that blocks retry, affected rework and ended-policy descendants.

Cancellation also reconciles unknown and acknowledged-but-unconfirmed native attempts through exact agent ownership and post-archive checks. Plugin cleanup awaits owned services, gives tracked workflow work up to 1 second to settle, then awaits durable recovery. Work still unconfirmed remains unknown, including native creation that returns after shutdown begins; it is never automatically replayed.

Whole-step rework resets every mapped instance and transitive descendant, increments generations, retains previous attempts and invalidates prior gate decisions. A stale run revision cannot approve a gate or reset work. Provider fallback is an explicit owner retry after confirmed failure, not automatic recovery of an unknown dispatch. Failed scheduled preparation consumes its saved occurrence in a visible start-failure ledger, allowing unrelated runs to continue.

Script completion includes owned process-group cleanup. Remaining descendants are terminated; unconfirmed group inspection or termination remains unknown. Scripts are trusted code, not sandboxed, and deliberate process-group escape is outside the lifecycle boundary. Native interactive reopen is refused rather than silently losing frozen runtime settings; history-only opens remain available. Count and estimate-reservation quotas are not provider billing limits or measured usage.

Use Runs for the recorded attempt, occurrence, native agent, turn, timing and full uncertainty notes. Use the connector journal or an item's worker attempts for their corresponding records. Inspect the exact native agent before deciding whether to release tracking. Acknowledgement requires the inspected identity/revision and a reason. It preserves uncertainty and releases capacity only: no repeat, success claim or termination occurs.

An uncertain initial Home Chat handoff blocks further Home prompts until explicit acknowledgement. Recovering the Home agent identity alone does not prove the original prompt was absent.

Usage is shown as unknown when unavailable. Count and backlog limits are enforced; Botwise does not claim token, monetary or runtime budget enforcement.

## Upgrade and rollback

Drain tracked activity before updating. Back up the complete Botwise data root, preserving permissions, and verify a restored copy. Do not run mixed-version writers against one root. Older versions can strip new optional intent/evidence fields: prefer restoring matching pre-upgrade code and data rather than retaining later files without a reviewed conversion. Preserve later evidence separately and reconcile work performed after the backup. A code rollback cannot undo external effects or stop existing native agents. A version before 2.24 drops `workerMode` when it next saves a bot, so a re-upgrade restores the Fast default even where you chose Same as chat; the bot's Home Chat is told again when that happens, and you can set it back in Settings.

## Verification

Run `npm test` and `npm run typecheck`. Default tests use synthetic hosts and scratch-backed stores, with no paid model calls or real connector writes. Coverage includes invalid snapshots, exact approval identity, concurrent admission, protected retention, lost receipts, cross-bot thread ownership, legacy duplicate marks, unknown acknowledgement and byte-preserving cleanup.

The deterministic reliability corpus includes 27 scenario definitions and 100 fixed interruption schedules plus a bounded local benchmark. These inject exceptions, not actual process/power loss, and use controlled native receipts. They do not measure provider quality, live transport reliability, native accessibility or production incident rates. The existing skipped test is not counted as passing coverage. `server/pipeline-script.test.ts` "terminates an over-output script" can report `unknown` under heavy parallel load, when the killed script's close is not observed within 2 seconds; that is the designed outcome when termination is unconfirmed, not a wrong result.
