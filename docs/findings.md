# Pi Roam 1.11.0 Primitive Verification Findings

Verification of the eight Pi Roam (`@earendil-works/pi-roam@1.11.0`) primitives that the personal assistant plugins (ROAM-6 through ROAM-11) depend on. Each question was verified against a live local dev Pi (`task roam:start` on `127.0.0.1:8899`), `testServer` integration tests, and the installed 1.11.0 source using a temporary spike plugin that was removed afterward.

## 1. Proactive send and run completion

**Answer:** yes

### Evidence

- **Live dev Pi reproduction (stopped worker):**
    1. Scaffold a throwaway plugin (`task plugin:new -- spike --name test.spike`) whose server facet registers `public: true` routes behind a test bearer header:
        - `POST /x/test.spike/create-session` calls `makeWorkspace(things, SessionWorkspace, { workspace: pi, name, input: { model }, by: { kind: "person", person: owner.person } }, ctx)` using a model discovered via `SessionModels` (`{ workspace: pi, agents: "new" }`, e.g. `gpt-4o-mini` with `thinking: "off"`).
        - `POST /x/test.spike/send` runs inside `runtime.value.host.root(...)`:
            1. Gets `Workspace` (`{ workspace: session }`) and attaches `const watch = await ws.activity.watch(root)` **before** reading `watch.value.summary.answeredAt`.
            2. Calls `(await root.get(SessionControl, { session })).send({ text, author: { kind: "plugin", plugin: "test.spike", name: "Spike" }, entry: { kind: SpikeEntry.kind, data: { tag: "proactive", note: text } }, requestId }, root)`.
            3. Awaits completion with `until(ws.activity, (act) => act.summary !== null && act.summary.busy === 0 && (act.summary.answeredAt > beforeAnsweredAt || act.summary.run === "failed" || act.summary.run === "stopped"), root)`.
            4. Calls `await control.answer({ entries: 10 }, root)` and stops the watch in `finally`.
    2. Start the dev Pi (`task roam:start`), create a session via `POST /x/test.spike/create-session`, then run `task roam:stop && task roam:start` so the session exists with no running worker process (confirmed via `ps aux` showing zero worker processes for `.pi-dev`).
    3. Send `"Reply with exactly the single word: PONG"` via `POST /x/test.spike/send`.
    4. **Observed:** `SessionControl.send` spawned the session worker, ran the model, transitioned `Workspace.activity`, and `SessionControl.answer` returned HTTP 200 with:
        ```json
        {
            "beforeAnsweredAt": 0,
            "finalSummary": { "run": "idle", "busy": 0, "answeredAt": 1798044151160, "main": "1" },
            "controlAnswer": {
                "state": "idle",
                "answers": [
                    {
                        "text": "PONG",
                        "at": 1798044151160,
                        "author": { "kind": "plugin", "plugin": "test.spike", "name": "Spike" }
                    }
                ]
            }
        }
        ```
- **Idle-stop test (`testServer`):** In a server test with `testServer({ idleMs: 400 })` and `testModelProvider`, run 1 produced `"First reply"`, waiting `1200ms` allowed the worker to idle-stop, and run 2 via `SessionControl.send` woke the stopped worker, advanced `answeredAt`, and returned `"Second reply after idle-stop"` with `{ kind: "plugin", plugin: "test.spike", name: "Spike" }`.
- **Two subtle behaviours observed:**
    1. `Workspace.activity` is a Chord `Followed` member. Reading `ws.activity.value` synchronously without first calling `await ws.activity.watch(root)` throws `not_ready: activity: a followed member has a value only while something follows it`.
    2. If the target session has no model configured (and no default session model is set on the Pi), `SessionControl.send` still wakes the worker and settles `Workspace.activity` with `summary: { run: "failed", reason: "no_model", busy: 0, answeredAt: 0, main: "1" }`.

### Consequences

- **ROAM-6:** The Assistant send wrapper can rely on `SessionControl.send` directly (even when the worker is idle-stopped). Completion watchers must attach `ws.activity.watch(root)` before reading the baseline `answeredAt` and handle `run === "failed"` (such as `no_model`) without hanging.
- **ROAM-7 & ROAM-9:** Observe proactive run completion via `Workspace.activity` (`watch()` + `until(...)`), then read the final answer with `SessionControl.answer({ entries: 10 }, root)` to check for exact `NO_REPLY` suppression and trigger the doorbell.

---

## 2. Unauthenticated route

**Answer:** yes

### Evidence

- Contributed `{ public: true, handler }` to `Http.routes` at `POST /x/test.spike/webhook` and a default non-public `GET /x/test.spike/private` on the live dev Pi (`127.0.0.1:8899`):
    - `POST /x/test.spike/webhook` with no Roam sign-in cookie and no `Authorization` header reached the handler and returned `401 {"error":"unauthorized"}`.
    - `POST /x/test.spike/webhook` with no Roam sign-in cookie and a valid `Authorization: Bearer <token>` returned `200 {"ok":true,"provenance":{"kind":"local"},"body":{"hello":"world"}}`.
    - `GET /x/test.spike/private` with no Roam sign-in cookie was rejected by Chord before the handler with `401 Unauthorized`.
    - `POST /x/test.spike/webhook` with a valid bearer token and `Host: evil.example.com` was rejected by Chord's `admit()` before the handler with `403 Forbidden`.
- Chord's `HttpRequest.json(limit)` natively enforces body size limits (`413` past `limit`, `400` malformed JSON).

### Consequences

- **ROAM-8:** Webhook ingress (`POST /x/<plugin>/events` and `POST /x/<plugin>/ntfy/:topic`) can be implemented directly as `public: true` routes with constant-time bearer verification and `request.json(limit)` size enforcement. No server-side polling fallback is required.

---

## 3. Silent entry

**Answer:** partial

### Evidence

- `SessionControl` (`@earendil-works/pi-roam/v1/sessions`) exposes only `send`, `answer`, and `stop`; it has no display-only write method.
- However, a third-party plugin can serve its own worker-facet remote object (admitted to `principal.kind === "server"` only) that imports `SessionHarness` and `SessionSettings` from `@earendil-works/pi-roam/v1/worker/harness` and `conversationId` from `@earendil-works/pi-roam/v1/harness`, calls `open.ready(ctx)`, opens the main conversation with `open.durable.conversation(conversationId(known.main), ctx)`, and commits `conv.admit(tx, { type: "write", requestId, entry: { kind, data } })`.
- Verified on the live dev Pi:
    - `pi-roam plugin check plugins/spike` passed with `no findings` (the API boundary permits third-party worker facets to use `SessionHarness`).
    - First call returned `200 {"written":true,"alreadyExisted":false,"runActive":false}` (entry committed with no run started).
    - Second call with the same `requestId` returned `200 {"written":false,"alreadyExisted":true,"runActive":false}` (idempotent deduplication via `tx.submissionByRequest`).
- Limitations making this `partial`: it requires a custom worker-facet remote rather than `SessionControl`, wakes the worker process to commit into Durable, does not add a message to the model's context, and does not advance `SessionSummary.answeredAt` (so it never marks the session unread).

### Consequences

- **ROAM-6, ROAM-7, ROAM-8:** Proactive turns that need the assistant to reason or answer must continue using `SessionControl.send`. Silent display-only entries are available via a worker remote if a future status/audit card needs to appear in the transcript without spending a model call.

---

## 4. Store search

**Answer:** yes

### Evidence

- Registered a host-lifetime local object in `server.ts` reading `self.registry(ServerRuntime)` and opening `node:sqlite` (`DatabaseSync`) at `join(runtime.value.dataDir, "server", "spike-fts.sqlite")` inside `self.open(start, stop)` with `PRAGMA journal_mode = WAL;`, `PRAGMA busy_timeout = 5000;`, and `CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(id UNINDEXED, body);`, closing `db.close()` in the `stop` callback.
- Verified on the live dev Pi:
    1. Inserted note `n1` (`"Dentist appointment on Thursday afternoon"`) and queried `q=dentist` -> `200 {"ids":["n1"],...}`.
    2. Made a code edit in `plugins/spike/server.ts` (changing a runtime string literal so the bundle hash changed) and ran `task roam:apply` -> `server reloaded`.
    3. Immediately queried `q=dentist` (`{"ids":["n1"]}`), inserted `n3` (`"Post-apply reload note"`), and queried `q=reload` (`{"ids":["n3"]}`) with zero `SQLITE_BUSY` or locking errors.

### Consequences

- **ROAM-10:** Keep authoritative core and recall notes in Chord tables (so `pi.backup` covers them automatically) and maintain a rebuildable derived `node:sqlite` FTS5 index under `join(runtime.value.dataDir, "server", ...)` owned by `self.open(start, stop)` for fast recall search.

---

## 5. Timers

**Answer:** yes

### Evidence

- Registered a host-lifetime local object in `server.ts` opening a 1-second `setInterval` via `self.open(start, stop)` that logs `<timestamp> <generationId> START|TICK|STOP` to `<dataDir>/server/spike-timer.log`.
- Verified on the live dev Pi across both a real facet reload (`task roam:apply` after a code edit) and a full server restart (`pi-roam restart --dir .pi-dev`):
    - **Across Apply:** old generation logged `STOP ticks=32` at `...414`, new generation logged `START` at `...416` (2 ms later) and ticked once per second (`TICK 1`, `TICK 2`, `TICK 3`) with zero overlap or double firing.
    - **Across `pi-roam restart`:** old process logged `STOP ticks=25` at `...170`, new process logged `START` at `...686` and ticked once per second (`TICK 1`, `TICK 2`, `TICK 3`) with zero overlap.
    - Note: a comment-only edit does not change the esbuild bundle hash, so Apply keeps the running generation untouched without restarting the timer.

### Consequences

- **ROAM-7:** Opening the scheduler loop with `self.open(start, stop)` on a host-lifetime server local is safe across Apply and `pi-roam restart` without double firing. Combined with deterministic `requestId` per `(schedule, dueTime)` and startup catch-up (latest missed occurrence only), scheduled sends remain idempotent.

---

## 6. Persona and tool lockdown

**Answer:** yes

### Evidence

- Verified in `testServer` with two sibling places under `pi` (`Assistant` and `Normal`) and a worker probe extension capturing `agent.tools`, `agent.callable`, and rendered prompt sections (`shown`):
    - **Tool lockdown:** Seeding override things at `Assistant` only — `CodingToolsKind` with `input: { disabled: [...CODING_SWITCHES] }` and `TerminalToolsKind` with `input: { disabled: [...TERMINAL_SWITCHES, "manage"] }` — removed all coding and terminal tools from the `Assistant` session while leaving `Normal` untouched:
        - `Assistant` direct tools: `["codemode", "handoff"]` (no `read`, `write`, `edit`, `bash`); callable coding/terminal tools: `0` `pi__tools__coding__*` and `0` `pi__terminals__tools__*`.
        - `Normal` direct tools: `["bash", "codemode", "edit", "handoff", "read", "write"]`; callable tools retained all `pi__tools__coding__*` and `pi__terminals__tools__*` methods.
    - **Persona alongside `<identity>`:**
        - Rendered section order in `Assistant`: `codemode`, `senders`, `a2a`, `identity`, `where`, `mentions`, `history`, `workspace_instructions`, `machine`.
        - `<identity>` (from `pi.docs/worker.ts`) is always present (`You are Pi, the agent of Pi Roam...`) and cannot be removed per place. **Key finding:** while `This device` (with `work`) and `pi.docs.tools` remain enabled at `Assistant`, `<identity>` also appends the docs instruction (`IDENTITY_TEXT`) and the local Pi Roam plugin-development source-code paths (`CODE`). Disabling `This device` and `pi.docs.tools` at the `Assistant` place trims `<identity>` down to the 3-sentence `IDENTITY_BASE`.
        - `<workspace_instructions>` (from `pi.prompt.instructions`) rendered only in `Assistant` (`Project specific instructions:\n\n<instructions id="..." name="Persona">You are Jarvis, a concise personal assistant.</instructions>`) and was `undefined` in `Normal`.

### Consequences

- **ROAM-6:** Seed override `CodingToolsKind` (all `CODING_SWITCHES` disabled) and `TerminalToolsKind` (all `TERMINAL_SWITCHES` + `"manage"` disabled) at the Assistant place, and also switch off `This device` (and optionally `pi.docs.tools`) at the Assistant place so `<identity>` omits local plugin-development paths. Seed `pi.prompt.instructions` for the persona and document that it renders after the always-on `<identity>` block (shaping tone, role, and rules rather than removing `<identity>`).

---

## 7. Outbound HTTP

**Answer:** yes

### Evidence

- Called plain `fetch("https://example.com")` inside a server-facet route on the live dev Pi (`GET /x/test.spike/fetch?url=https://example.com`).
- **Observed:** Returned `200 {"status":200,"ok":true,"length":577}`. No outbound HTTP policy, proxy wrapper, or sandbox blocks server-facet `fetch`.

### Consequences

- **ROAM-9:** The outbound phone notifier (Pushover, self-hosted ntfy, or Telegram Bot API) can call `fetch` directly from the server facet without special host plumbing.

---

## 8. Where it shows and presence

**Answer:** partial

### Evidence

- **`SessionPresence` from server code (works):**
    - Source (`plugins/sessions/session-access.ts` `admitLetIn` and `plugins/sessions/presence.ts` `bySession`) admits `principal.kind === "server"` and ignores non-person holds when counting present people (`if (principal?.kind !== "person") continue`).
    - Observed on the live dev Pi (`GET /x/test.spike/presence?session=...`): server hold returned `200 {"count":0,"first":[]}`.
    - Observed in `testServer`: while the server held `SessionPresence`, `count` was `0`; when the owner opened a hold over a signed-in client, the server's hold immediately observed `count === 1` with `first[0].person === owner.person`; when the owner closed their hold, `count` returned to `0`.
- **Where a proactive entry appears on a phone (partial — Inbox and cold unread do not surface it):**
    - **Inbox:** Proactive session answers do **not** appear in the Inbox. `RequestInbox` (`plugins/coding/inbox-data.ts`) lists only actionable approval/sign-in requests (`RequestView`).
    - **Unread mark:** A proactive answer updates `SessionSummary.answeredAt`. `markOf` (`plugins/sessions/status.ts`) marks a session row `"unread"` (blue dot) only when `typeof read === "number" && read < answered`. Confirmed in `testServer`: before the owner has ever opened the session, `row.presence.marks` is `{}` (`ReadAt` absent), so the session shows `"idle"`, never `"unread"`. Once the owner has opened the session at least once (`ReadAt > 0`), subsequent proactive answers show the blue unread dot on the session row in the Coding rail.
    - **Tap path on a phone:** In Coding on a phone viewport (`plugins/coding/README.md`), the rail is a collapsed drawer behind the top-left `☰` button (or left-edge swipe). Without an external notification deep link, reaching a proactive entry takes 2 taps from Coding (`☰` -> Assistant session row) or 3 taps from Home. With a deep link (e.g. `https://roam.example.com/...`), tapping the push notification lands directly in the Assistant session in 1 tap.

### Consequences

- **ROAM-9:**
    1. Server code can hold `SessionPresence` for the Assistant session and suppress the outbound doorbell whenever `first` contains the owner (`count > 0` for the owner) — no custom presence plumbing is needed.
    2. Because proactive answers never appear in the Inbox, never show an unread dot before the owner's first visit, and sit behind the collapsed mobile rail drawer, ROAM-9's external push notification with a direct deep link is essential rather than optional.
- **ROAM-11:** No scope change; the end-to-end morning briefing relies on ROAM-9's doorbell deep link to reach the phone in one tap.
