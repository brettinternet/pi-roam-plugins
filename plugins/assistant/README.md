# Assistant

Seeds one private personal **Assistant** place and session for the Pi's owner, with an
owner-editable persona and no shell or coding tools.

## What it seeds

On a fresh Pi (at server startup or Apply), `brettinternet.assistant` idempotently seeds:

1. **Private `Assistant` place** (`brettinternet.assistant.place`, `private: true`, owned by the
   Pi's owner). Because the place is Private and omits `make`, no other person sees it and only
   server code creates it.
2. **One private `Assistant` session** (`pi.sessions.session`, `shared: false`) inside that place.
   Because the session is Private, its `pi.agent-to-agent` inbox defaults to `replies` only so
   other sessions cannot send it unsolicited messages.
3. **Persona instructions** (`pi.prompt.instructions`, named `Persona`, fixed in the Assistant
   place) seeded with `DEFAULT_PERSONA`. Edit it live in **Settings** on the Assistant place;
   changes take effect on the next model request without restarting.
4. **Scheduler settings** (`brettinternet.assistant.scheduler`, named `Scheduler`, fixed in the
   Assistant place) exposing the configurable daily automated send cap (default `50` sends per UTC
   day) and live cap-reached state in **Settings**.
5. **Event router settings** (`brettinternet.assistant.event-router`, named `Events`, fixed in the
   Assistant place) managing ordered event routing rules (`immediate`, `digest`, `drop`), quiet
   hours, and per-source hourly / global daily rate caps.
6. **Tool lockdown** scoped strictly to the Assistant place:
    - `pi.tools.coding` override with all coding switches (`read`, `write`, `edit`, `bash`,
      `manage`) disabled.
    - `pi.terminals.tools` override with all terminal switches (`open`, `send`, `read`, `capture`,
      `list`, `close`, `manage`) disabled.
    - `pi.docs.tools` override with `list`, `read`, and `manage` disabled.
    - `This device` (`pi.environments.this-device`) hidden at the Assistant place so the session
      works nowhere and has no local machine access.

Seeding progress is persisted in a Chord document (`brettinternet.assistant.seed`), so repeated
Applies and server restarts never create a second place or session.

## Persona and `<identity>`

Pi Roam's built-in `pi.docs` plugin installs its `<identity>` prompt section globally on every
session via `HarnessPlugins` (`plugins/docs/worker.ts`) and cannot be removed per place.

- **What disabling `This device` and `pi.docs.tools` changes:** `<identity>` trims down to its
  three-sentence `IDENTITY_BASE` (`You are Pi, the agent of Pi Roam...`), omitting both the docs
  tool instructions and local Pi Roam plugin-development source paths.
- **What `Persona` (`pi.prompt.instructions`) controls:** It renders in `<workspace_instructions>`
  after `<identity>`, in the Assistant place only, and stays byte-identical across requests when
  unchanged (preserving provider prompt caching). It shapes the assistant's role, tone, style,
  formatting rules, and behavioral constraints, but cannot delete the base `<identity>` block
  above it.

## Scheduled prompts and reminders

Each schedule or reminder is a `brettinternet.assistant.schedule` thing living in the Assistant
place or session:

- **Timing:** 5-field cron expression evaluated DST-safely in an IANA timezone, fixed elapsed
  interval, or one-shot timestamp.
- **Settings UI:** Add one with **New here → Schedule** in **Settings** on the Assistant place
  (timing, timezone prefilled from the browser, prompt, and switches), then edit timing, timezone,
  prompt, `quietIfNothing`, or enable/disable it in its Settings. `docs/assistant.md` walks
  through a morning briefing that reads an MCP server's tools.
- **Quiet suppression (`quietIfNothing`):** Appends an instruction telling the assistant to reply
  with exact `NO_REPLY` when nothing needs attention. When the completed answer is `NO_REPLY`, the
  run is recorded as `suppressed` (so downstream notification plugins send no doorbell).
- **Idempotency & downtime catch-up:** The server-facet timer (opened via `self.open` so Apply and
  shutdown stop it cleanly) derives `requestId` from `schedule:<id>:<dueAt>` and records claimed
  runs in Chord tables. After downtime spanning multiple missed occurrences, only the latest missed
  occurrence fires once at startup.
- **Daily automated send cap:** Enforced atomically before sending. Hitting the cap pauses further
  scheduled fires, records `cap_reached`, and surfaces the cap state in **Settings** on the
  `Scheduler` thing until the next UTC day or until the owner raises the cap.
- **Agent tools:** The Assistant session's worker registers `brettinternet__assistant__schedule__make`,
  `__read`, and `__update`. Listing and removal use Pi Roam's built-in
  `pi__things__workspace__things` and `pi__things__workspace__remove` tools.

## Authenticated event ingestion

See `docs/assistant.md` for full setup instructions and `curl` examples.

- **Endpoints:** `POST /x/brettinternet.assistant/events` (JSON) and
  `POST /x/brettinternet.assistant/ntfy/:topic` (ntfy-compatible webhook), both `public: true` /
  `crossSite: true` with a 16 KiB body limit.
- **Vault-backed tokens:** Each `brettinternet.assistant.event-source` thing generates a 256-bit
  bearer token stored encrypted in Pi Roam's Secrets vault, looked up by SHA-256 digest and
  compared in constant time via `withSecret`.
- **Deterministic routing:** First-match rules (`immediate`, `digest`, `drop`), per-source
  cooldown, IANA-timezone quiet hours, and `maxPerSourcePerHour` / `maxTotalPerDay` rate caps
  (with optional `failOpenHighUrgency`).
- **Digest queue:** Queued and held events flush as one delimited input when a `flushDigest: true`
  schedule fires (sending nothing when the queue is empty).
- **Untrusted framing:** Events are delivered inside `<external_event ...>...</external_event>`
  blocks attributed to their source, with closing tags neutralized.

## Server API

Other server plugins import `Assistant`, `Scheduler`, and `EventIngest` from
`@brettinternet/pi-roam-assistant/contract.server`:

- `Assistant.seeded`: `{ place, session, persona, scheduler, eventRouter } | null`
- `Assistant.ensureSeeded({}, ctx)`: idempotently ensures the seeded resources exist
- `Assistant.send({ text, requestId, source?, whenBusy? }, ctx)`: thin wrapper over
  `SessionControl.send` authoring inputs as `{ kind: "plugin", plugin: "brettinternet.assistant" }`,
  deduplicated by `requestId`, and drawn in the transcript with `AssistantInput`
  (`brettinternet.assistant.input`).
- `Scheduler.status`: live daily cap usage, `capReached`, and timer running state
- `Scheduler.ran`: event emitted on each settled scheduled run (`sent`, `suppressed`, `failed`, or
  `cap_reached`)
- `Scheduler.tick({ nowMs? }, ctx)`: evaluates and runs due schedules at `nowMs`
- `EventIngest.flushDigest({ requestId?, prompt? }, ctx)`: drains the digest queue and sends one
  delimited input (sending nothing when empty)
