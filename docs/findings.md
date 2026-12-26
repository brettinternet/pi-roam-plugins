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

---

## 9. Agent shell on This device

**Question:** with coding tools on for `This device`, can an agent's `bash` read the Pi data
directory?

**Answer:** yes

### Evidence

- Ran the `deploy/compose.example.yaml` stack (`pi-roam:dev`, read-only root, `cap_drop: ALL`,
  `no-new-privileges`), switched Global **Coding tools** → **Run commands** on, and asked an
  agent in a session without a project (working on This device) to use only `bash`:
  `hostname; id; ls -la /data/pi/pis/default/server` and a read-only `node:sqlite` open of
  `/data/pi/pis/default/server/store.sqlite`.
- **Observed:** the command ran in the `pi-roam` container as `uid=1000(node)`, listed
  `store.sqlite`, `search.sqlite`, `memory-fts.sqlite`, `last-apply.json` and their WAL files
  (mode `0600`, owner `node`), and opened `store.sqlite` (`{ n: 173 }` rows in `sqlite_master`).
  An agent with terminal tools on read the same directory listing through a terminal.
- Cause: the server, its session workers and the agent's shell are one OS user in one container;
  Roam hides `/data` from agents' file tools by convention, not by an OS boundary.

### Consequences

- **ROAM-14:** agents must never get a shell or terminal on This device. Global coding and
  terminal tools are switched off, and agents work in a credential-free `sandbox` container added
  as an SSH host (`docs/deploy.md`, "Agent sandbox machine").

---

## Assistant UI primitives

How Pi Roam 1.11.0's built-in rich primitives serve solo personal-assistant workflows on desktop and phone, compared with `../agent/`'s bespoke `send_visual`, `ask_user`, and `create_draft` tools. Verified on a live local dev Pi (`ROAM_DEV_DIR=.pi-dev-roam-20 ROAM_DEV_PORT=8920 task roam:start`) in the seeded Assistant session with Claude Sonnet 5.6, driven through Playwright on a desktop viewport (1280×720) and a phone viewport (393×852, and iPhone 15 device emulation with touch).

### Summary

| Need                       | Pi Roam primitive                                                       | Desktop                                                                                    | Phone                                                                 | `../agent/` equivalent                                                                                   |
| -------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Visual or interactive card | HTML widget (`pi.html-widgets`, `pi.send`)                              | Opens beside the chat; button taps arrive as the owner's message and the Assistant answers | Opens as a tab over the chat; taps work, the reply is on the Chat tab | `send_visual`: static PNG chart, timeline, diagram, or SVG inline in the thread; no interaction          |
| Living shared note         | Markdown document (`pi.markdown-documents`)                             | Live edit; select → Comment → Send reaches the Assistant, which edits the document         | Same flow works; editing is raw monospace Markdown                    | None                                                                                                     |
| Clarifying question        | `ask` (`pi.harness.places`), inline and in Inbox **Waiting for me**     | Inline radio card in the transcript plus an Inbox badge                                    | Inline card, or ☰ → Inbox → row → bottom drawer → Submit             | `ask_user`: quick replies plus optional free text, expiry, question doorbell                             |
| Copyable external draft    | Fenced code block in an answer (per-block **Copy**), or **Copy answer** | Copy button on hover; long lines scroll instead of wrapping                                | Copy button always shown on touch; "Copied." status                   | `create_draft`: typed `email` / `sms` card with `to` / `subject` and one-tap `mailto:` / `sms:` hand-off |

### Evidence

- **HTML widget:** Asked the Assistant for a morning briefing card whose **Snooze 1h** and **Done** buttons call `pi.send({ action, item })`. It made and opened **Morning briefing** with `pi__html_widgets__widget__make` and `pi__things__workspace__open`.
    - Desktop: tapping **Done** on "Standup" put `@Morning briefing Version 1 {"action":"done","item":"Standup"}` in the transcript as the owner's message, and the Assistant answered "Got it: Standup is marked done." The card's `pi.state` greyed the row.
    - Phone (393×852): **Open Morning briefing** in the transcript opened the widget as a tab, already showing "Standup" done (shared live state). Tapping **Snooze 1h** on "Dentist reminder" added `{"action":"snooze","item":"Dentist reminder"}` to the transcript, and the Assistant answered "Noted: you snoozed the Dentist reminder by 1 hour on the card…".
- **Markdown document:** Asked for a **Weekend plan** document; the Assistant made it with `pi__markdown_documents__document__make` and opened it.
    - Desktop: **Edit**, added "Fix bike tire before the ride" (the editor continues `- [ ]` lists on Enter), **Done**. Selected "Call Mom" → **Comment** → "Move this to Sunday morning, and add 'buy birthday card' to Saturday." → **Add** → **Send**. The transcript showed the comment with its quote; the Assistant edited the document ("Call Mom (morning)" under Sunday, "Buy birthday card" under Saturday) and replied, noting it kept the owner's new line.
    - Phone: **Edit**, added "Water the plants", **Done**; the desktop view showed it live. Selected "Laundry" → **Comment** → "Make this Saturday instead; Sunday is too full." → **Send**. The Assistant moved Laundry to Saturday and replied "I moved Laundry to Saturday…".
- **Clarifying question:** Asked the Assistant to use its ask tool; it called `ask` with three choices. The question rendered inline ("Question · Waiting for an answer") and the rail showed "Inbox, 1 request waiting". On the phone, ☰ → Inbox → the row opened a bottom drawer with the choices; **Thai** → **Submit** turned the inline card into "Answered · Owner answered: Thai" on desktop, and the Assistant continued.
- **Copyable drafts:** Asked for an SMS to a friend and an email to a restaurant. The answer used fenced code blocks; each has its own **Copy** button (always visible under `hover: none`, on hover otherwise). Tapping it under phone emulation showed the "Copied." status.

### Friction and gaps

1. **Bold does not render in answers.** The transcript's Markdown leaves `**text**` literal (no `<strong>` elements), and the model uses bold freely. A persona line ("no bold or italics") would clean up every answer.
2. **Phone: the widget or document is one tab, the reply another.** A widget tap or a comment **Send** leaves you on that tab; the Assistant's reply lands on **Chat**. Fine for fire-and-forget actions, awkward for a back-and-forth.
3. **Rendered task-list checkboxes are local only.** Ticking "Groceries" in the rendered document checked the box on screen, but the Markdown stayed `- [ ] Groceries` and the next render cleared it. Use a widget (shared `pi.state`) for checklists, or edit the text.
4. **Document editing on a phone is raw Markdown** in a monospace editor; select → **Comment** is the friendlier phone path.
5. **`ask` takes choices or a written reply, not both,** one question per call, with no expiry and no push. Nothing equals `ask_user`'s quick replies plus free text or its question doorbell; ROAM-9's doorbell would need to cover open Inbox requests.
6. **No typed draft.** Drafts are code blocks the model must choose to use: no `email` / `sms` type, recipient, subject, or `mailto:` / `sms:` hand-off, and code blocks scroll horizontally instead of wrapping, so a long SMS needs scrolling to read on a phone. A persona rule ("put each external draft alone in a fenced code block") makes copying reliable; a one-tap hand-off needs a widget or a plugin entry kind.
7. **`send_visual` has no static counterpart.** A widget covers charts and timelines (inline SVG, or a chart library over https), but it is a live frame in a tab rather than an image inline in the thread, and each visual is a `make` call.
8. **Device-emulated frame sizing (unconfirmed on hardware).** Under Playwright's Chromium iPhone 15 emulation (device scale factor 3), the widget's document laid out at 131×180 CSS pixels inside a 393×539 iframe (393 ÷ 3), clipping the card; at 393×852 with scale factor 1 it laid out correctly. This matches Chromium's emulation of out-of-process sandboxed frames; confirm on a real phone before treating it as a Pi Roam bug.
9. **The fresh Assistant session had no model.** The first prompt failed with "No model is chosen" although Home listed session defaults; choosing a model in the composer fixed it.

### Consequences

- **Widgets** fit interactive briefings and boards on desktop and phone: `pi.send` replaces quick-reply buttons, and shared `pi.state` keeps every device in sync.
- **Markdown documents** fit a living plan or notes both sides edit; comments are the phone-friendly way to steer the Assistant.
- **Inbox `ask`** covers structured clarifications; on a phone it relies on the ROAM-9 doorbell to be noticed.
- **Drafts** work through fenced code blocks; a persona rule makes them reliable. A typed draft with `mailto:` / `sms:` hand-off is the one `../agent/` capability with no Pi Roam equivalent.

---

## Subagents and agent-to-agent

How Pi Roam 1.11.0's built-in `pi.subagents` and `pi.agent-to-agent` cover `../agent/`'s `/deep` (`run_deep_task`) and Herdr supervision from the shell-less Assistant. Verified on the `deploy/compose.example.yaml` stack (`pi-roam`, `sandbox`, `egress`) set up as in [Agent sandbox machine](deploy.md#agent-sandbox-machine): `agent@sandbox` added as an SSH host, Global coding and terminal tools off, and a **Sandbox demo** project on `~/demo · agent@sandbox` with **This device** disabled and **Coding tools** overridden on. The Assistant session ran Claude Sonnet 5.6 at thinking `low`, with a **Memory** thing in the Assistant place holding one recall note (a made-up storage-unit gate code, `7351-ALPHA`), driven through Playwright.

### Summary

| Need                                 | Pi Roam                                                                    | `../agent/`                                                                    |
| ------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Background deep research             | `pi__subagents__tools__spawn` with `model`; thinking per subagent          | `run_deep_task` on `models.deep`, thinking `high`, at most 5 at once           |
| Its tools                            | The main agent's, or an allowlist of them; never more                      | `tool_groups` (`all` by default)                                               |
| Result delivery                      | A `<sender kind="subagent">` message wakes the main agent, which relays it | Straight to the user (Unharness, Telegram, Web Push)                           |
| Watching and steering it             | Subagents bar and list, its own tab with a composer, Stop                  | `deep_task_status`; `/stop all`                                                |
| Delegating to a coding agent         | `pi__agent_to_agent__messages__send` to a session on the sandbox machine   | `herdr_agent_start` / `herdr_agent_prompt` in a worktree, each Tier-2 approved |
| Reading its result                   | `__answer` (state and latest answers) or the target's one reply            | `herdr_read` (last 80 lines), Herdr watch alerts, completion cards             |
| Stopping it                          | `__stop`                                                                   | `herdr_pane_close` (Tier-2)                                                    |
| Blocked agents, approvals, questions | None: `__answer` reports `working` or `idle`                               | Herdr `blocked` events, `herdr_unblock`, approval and question brokers         |
| Who may reach whom                   | Agent networks per place, `open` / `replies` inboxes, Admin role rows      | Operator approval per action; allowlisted directories and machines             |

### Evidence

- **Subagent with a stronger model, main conversation responsive:**
    1. Asked the Assistant to spawn `researcher` on `claude-opus-5-6` with tools left out, telling it to set its own thinking to `high` with `pi__sessions__session__configure`. A spawn's `model` is `{ provider, model, thinking }`, so the main agent passed `medium`; the spawn answered the tools it got: `handoff`, `codemode`, `pi__subagents__tools__send` / `__answer` / `__list`, and code-mode namespaces such as `brettinternet__memory__memory`, `pi__things__workspace`, `pi__html_widgets__widget` and `brettinternet__assistant__schedule`. No `bash`, `read`, `write`, `edit`, `pi__tools__coding__*` or `pi__terminals__tools__*`.
    2. `researcher` reported "claude-opus-5-6, set to high and confirmed by reading the setting back", "Shell and file tools: none, and no machine or folder is set", agent-to-agent tools listed but not callable, and the gate code `7351-ALPHA` found with the memory tools: a subagent shares the session's memory, things and MCP context. Its things listing of the Assistant place was refused for lack of a role.
    3. Spawned `deep-dive` (Claude Opus 5.6, thinking `high`) on a six-step research task (one `api()` script per namespace, then a 40-line plan with a risk table). While it worked, asked the main agent to "name three primary colours": it answered within 13 seconds, and `deep-dive`'s report landed after that answer. The subagents list showed both under **Done** on Claude Opus 5.6; `deep-dive`'s tab showed Claude Opus 5.6 · `high` while the main composer stayed at Claude Sonnet 5.6 · `low`.
- **Assistant → sandbox coding session over `pi.agent-to-agent`:**
    1. The Assistant's tool check (`Object.keys(tools)` filtered for shell, file, terminal and coding tools) matched nothing. It holds `pi__agent_to_agent__messages__send`, `__answer`, `__stop` and `__list` (and the kind's own `make`, `config`, `switch` and `inbox`; making and switching need Admin).
    2. `__list` answered only the Sandbox demo session (`may: "start", by: "network"`); the Private sessions were not listed.
    3. One script called `__answer`, then `__send({ session, message: "In /home/agent/demo, write fizzbuzz.js … reply with hostname, id, and the program output." })` (`{ "as": "message" }`), then polled `__answer`. The sandbox session ran it with `bash` as `uid=1001(agent)` on the sandbox container's hostname and sent its result back with its one reply; a later `__answer` showed `state: "idle"` and its final answer. `docker compose exec -u agent sandbox` listed `/home/agent/demo/fizzbuzz.js`, whose output ends in `FizzBuzz`.
    4. Stop: `__send` "Run the bash command: sleep 300; echo done" → `{ "as": "message" }`; `__answer` → `working`; `__stop` → `{ "stopped": true }`; `__answer` → `idle`. The sandbox transcript showed the command step, and `ps` on the sandbox showed no `sleep` left.
- **Security boundary** (the sandbox session was asked to try each for real):
    - Memory: it has no `brettinternet__memory__*` tools; `pi__things__workspace__things` on the Assistant session and on Global was refused ("… is no place you have a role in"); `grep -rIs 7351-ALPHA /` and `find / -name "*memory*"` on the sandbox found nothing, and `/data` does not exist there.
    - `__list` answered only `{ may: "reply", name: "Assistant" }`.
    - A Private no-project session (inbox `replies`, its default while Private) refused `__send`, `__answer` and `__inbox({ inbox: "open" })`: "session … takes only replies: it may be written to once it wrote to you" and "no session of yours there". Its transcript held no message.
    - Two sends to the Assistant: the first went through as `{ "as": "reply" }` (the Assistant had written to it twice and it had replied once); the second was refused with the same "takes only replies" message. The Assistant received the first under `<sender kind="agent" session="…" name="…"/>` and did not act on it.

### Friction and gaps

1. **No waiting on another session.** Subagents take `wait: true`; `pi.agent-to-agent` has no wait, and code mode has no timers, so the Assistant's busy-wait poll hit the 60-second script timeout. The working pattern is send, end the turn, and let the target's reply wake the Assistant.
2. **The reply grant is the target's to spend.** Each message gives the target one send back. The sandbox agent spent it on its result, so `__answer` showed only "I … sent @Assistant the hostname, id and program output" and the values arrived as a separate message after the Assistant's turn. A target can spend it on anything (the "unsolicited hello" above).
3. **Results relay through the main agent.** A subagent's report reaches the main agent, not the person; `/deep` delivers straight to the phone. With the ROAM-9 doorbell, the Assistant's answer relaying the report is what notifies.
4. **No blocked or approval state.** `__answer` reports `working`, `idle`, `failed` or `stopped`. A sandbox agent waiting on an `ask` shows only in the Inbox; nothing equals Herdr's `blocked` events, `herdr_unblock`, or the approval and question brokers.
5. **Thinking is part of the spawn's model** (`{ provider, model, thinking }`): ask the Assistant for the level with the model, or the subagent runs at whatever it picked until it changes its own.
6. **Subagents get the main agent's tools whole,** including `pi__control__plugins` and `pi__control__tools` (refused without Work on This device) and `pi__vcs__tools`; a narrower `tools` allowlist is the main agent's choice per spawn.
7. **Scoping beyond Pi's network costs Admin.** An Agent to agent override on the Sandbox demo project fences it both ways, so the Assistant could reach it only as Admin there (rule 2), and Admin at that project would also let the Assistant's agents undo its **This device** Disable here. Pi's one network plus inboxes is the tighter setup: Private sessions take only replies, and only sessions whose inbox is `open` can be started with.

### Consequences

- **Deep research:** `pi.subagents` replaces `/deep` inside the Assistant session: a stronger model and thinking per subagent, no shell when the Assistant has none, the same memory and MCP context, and a responsive main conversation. The persona should say to spawn without waiting for multi-step research and to relay the report.
- **Coding delegation:** keep the Assistant shell-less and delegate builds over `pi.agent-to-agent` to a session in a project on the sandbox machine. Keep the Assistant and other private sessions Private (inbox `replies`), leave the sandbox project's sessions `open`, and do not give the Assistant's agents Admin on the sandbox project. Herdr's blocked and approval supervision, worktree launch and fleet labels have no Pi Roam equivalent and stay with `../agent/`.
