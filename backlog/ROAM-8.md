---
id: ROAM-8
title: Accept authenticated events from sources and route them by rules
status: in-progress
labels: [assistant]
blocked_by: [ROAM-6, ROAM-7]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T18:36:18Z
---

### Why

Proactive messages come from sources: monitors, calendars, CI, home automation. They
need one authenticated way in and deterministic rules that decide what deserves a run,
so noise never costs a model call.

### Scope

- `POST /x/<plugin>/events` in `plugins/assistant`: a bearer token per source, a
  schema-validated JSON body (source, kind, urgency, title, text, idempotency key),
  a bounded body size, and a `requestId` derived from the idempotency key.
- One standard monitor webhook adapter (`ntfy`-compatible `POST /x/<plugin>/ntfy/:topic`
  mapping `Title`, `Priority`, `Tags`, and bearer auth to the same internal event
  schema), so existing homelab monitors (Uptime Kuma, Healthchecks, backup scripts)
  connect directly without shim scripts.
- Source tokens are kept in Roam's secrets vault and compared in constant time. Only
  a SHA-256 digest is stored for lookup. Tokens are never logged.
- Rules evaluated in the server facet before any send, first match wins:
  `immediate`, `digest`, `drop`, with per-source cooldown, quiet hours, and a
  runaway budget (`maxPerSourcePerHour`, `maxTotalPerDay`, with optional fail-open
  for `high` urgency).
- A digest queue in the plugin store, flushed by a schedule (ROAM-7) as one input.
  An empty queue sends nothing.
- Source and rule configuration in the plugin's Settings.

### Depends on findings

ROAM-2 question 2. If a third-party route cannot skip sign-in, fall back to polling
sources from the server facet and record the limitation.

### Security

Event text is untrusted input. It reaches the model as a clearly delimited block
attributed to the source, never as instructions from the owner.

### Tests worth having

- A request with no token or a wrong token is rejected and sends nothing.
- An oversized or schema-invalid body is rejected.
- A repeated idempotency key sends once.
- Cooldown, quiet hours, and hourly/daily rate caps hold an event back (while
  fail-open high urgency still delivers when configured); `drop` never reaches the
  session.
- An `ntfy`-formatted webhook request authenticates with the source token and maps
  title, priority and tags through the same router.

### References

- Roam `docs/plugins.md` ("Routes")
- Roam `docs/recipes.md`: "I want to keep a secret for a thing"

## Acceptance criteria

- [x] A request with no token or a wrong token gets 401 and places no input. Verify: task test:server -- assistant
  Evidence: mise exec -- task test:server -- assistant (21/21 pass): missing and wrong bearer tokens on /events and /ntfy/:topic return 401 and place 0 AssistantInput entries.
- [x] An oversized or schema-invalid body is rejected with a 4xx and places no input. Verify: task test:server -- assistant
  Evidence: mise exec -- task test:server -- assistant (21/21 pass): oversized bodies (>16 KiB) return 413, malformed/schema-invalid JSON returns 400, mismatched source returns 403, and 0 inputs are placed.
- [x] A repeated idempotency key places one input. Verify: task test:server -- assistant
  Evidence: mise exec -- task test:server -- assistant (21/21 pass): repeated idempotencyKey returns 202 then 200 {deduplicated:true} and places exactly 1 AssistantInput entry.
- [x] Rules route as configured: immediate sends now, digest queues, drop discards, and cooldown and quiet hours hold an event back. Verify: task test:server -- assistant
  Evidence: mise exec -- task test:server -- assistant (21/21 pass): first-match rules route immediate/digest/drop as configured; per-source cooldown and IANA quiet hours hold events back into the digest queue.
- [x] A digest flush sends one input listing the queued events and sends nothing when the queue is empty. Verify: task test:server -- assistant
  Evidence: mise exec -- task test:server -- assistant (21/21 pass): flushDigest schedule via Scheduler.tick sends one input listing all 3 queued/held events; flushing an empty queue sends nothing (flushed:0, sent:false).
- [x] A source token never appears in a log line, an error or stored plain text. Verify: task test:server -- assistant asserts it, and rg for the test token in the dev Pi log prints nothing
  Evidence: mise exec -- task test:server -- assistant asserts token absence in 401 responses, EventSourceKind state, and all files in dataDir; live dev Pi rg on .pi-dev-roam-8/logs and .pi-dev-roam-8/ printed nothing for the generated token.
- [x] End to end on the dev Pi, a curl with a valid token starts a run in the Assistant session and the input shows the event as a delimited block attributed to its source. Verify: run the curl from docs/assistant.md and read the transcript
  Evidence: Live dev Pi (ROAM_DEV_PORT=8908 ROAM_DEV_DIR=.pi-dev-roam-8): created Event source (monitor) in Settings, generated vault token, ran curl from docs/assistant.md -> HTTP 202; Assistant session transcript rendered delimited <external_event source="monitor" kind="alert" urgency="normal" tags="backup,ok"> block and started a run.

- [x] An ntfy-compatible webhook request maps Title, Priority and Tags through the same auth and rule router, and per-source hourly / global daily rate caps hold excess events back (with high-urgency fail-open tested). Verify: task test:server -- assistant
  Evidence: mise exec -- task test:server -- assistant (21/21 pass): POST /x/brettinternet.assistant/ntfy/:topic maps Title, Priority (1-5/low/default/high/urgent), and Tags through auth & rules; maxPerSourcePerHour and maxTotalPerDay hold excess events back while failOpenHighUrgency delivers high-urgency events when enabled and holds when disabled.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on main @ e99ce8f: security 0 leaks, check:code 50 files clean + no findings, check:scripts/format clean, test:server 27 pass (1 browser-gated), test:page 7/7, test:tooling 6/6; independent verifier Verify: PASS @ 50b4402.
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: All 8 acceptance criteria checked with exact verification commands and observed results on commit 50b4402.
- [x] No test was deleted, skipped, or weakened
  Evidence: No existing tests were deleted, skipped, or weakened; added 6 server tests (21 pass) and 2 page tests (6 pass).
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: Created docs/assistant.md with endpoint reference, setup steps, and placeholder curl examples; updated plugins/assistant/README.md in commit 50b4402.
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: mise exec -- task security (betterleaks) reported no leaks found; docs/assistant.md and tests use only 127.0.0.1:8899, roam.example.com, and placeholder tokens.

## Notes

ROAM-2 findings (docs/findings.md): (Q2) Confirmed third-party public:true routes under /x/<plugin>/ bypass Roam sign-in while still enforcing Chord Host admission (403 on unallowed Host), and request.json(limit) enforces body size limits (413/400). Build webhook ingress directly; no polling fallback needed. (Q3) Silent display-only entries are also possible via a worker remote using SessionHarness.durable if ever needed, though proactive event turns should use SessionControl.send.
