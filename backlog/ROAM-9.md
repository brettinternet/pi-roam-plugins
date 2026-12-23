---
id: ROAM-9
title: Notify my phone when a proactive run finishes
status: draft
labels: [assistant, needs-human]
blocked_by: [ROAM-6]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T17:54:38Z
---

### Why

This is the gap that matters most. A proactive message that lands in a transcript
nobody is looking at is not proactive. Roam 1.11.0 has no web push and no OS
notification, and its service worker is base-owned with no plugin extension point.

### Scope

- `SessionControl.send` returns on submit without awaiting the run, so observe run
  completion for proactive runs started by ROAM-6's send function (e.g. watching
  `SessionWorkspace` facts `run`/`answeredAt` or `AgentKind`), then read the final
  answer (`SessionControl.answer`) and notify the owner through one outbound HTTPS
  notifier.
- Suppress the doorbell when the final answer is exact `NO_REPLY` (for quiet checks
  and schedules with nothing actionable to report).
- Default payload is content-free: a short fixed line plus a deep link to the
  Assistant session at the Pi's public address (from the server `PublicAddresses`
  registry). Including the answer text is an explicit opt-in setting.
- Suppress the doorbell while the owner has the Assistant session open by reading
  `SessionPresence` (`@earendil-works/pi-roam/v1/sessions`, whose `bySession` ignores
  non-person holds) if server admission allows it (verified in ROAM-2 Q8); otherwise
  record that it is not readable from server code.
- Delivery failures retry with backoff and are visible in Settings. They never block
  or fail the run.
- The notifier credential is kept in the secrets vault.

### Decision needed before implementation

Which notifier. Options:

1. **Pushover** (recommended if already in use via Tell): one HTTPS POST, native iOS
   push with priority/quiet-hours support, no new infrastructure, already used by
   `../agent/` via Tell while Telegram is off. Content transits Pushover, which is why
   the default payload is content-free.
2. **Self-hosted ntfy**: fits "self-host everything". Instant delivery on iOS still
   relies on an upstream relay for the wake-up.
3. **Telegram bot**: one HTTPS call, no new infrastructure, already proven as a
   fallback channel.
4. **`tell`**: reuses existing escalation, but needs the CLI inside the container.

Build one. Do not add a notifier abstraction until a second one is actually wanted.

### Tests worth having

- The content-free default never contains answer text. Failure caught: private
  content leaking to a third party after a refactor.
- A `NO_REPLY` answer triggers no notification. Failure caught: quiet scheduled checks
  spamming the phone.
- A failing notifier does not fail or delay the run.

### References

- Roam `docs/sessions.md` ("Server code and a session")
- Roam `plugins/sessions/presence.ts`, `plugins/public-address/README.md`

## Acceptance criteria

- [ ] Human: choose the notifier (Pushover, self-hosted ntfy, Telegram bot, or tell — options in description) and record the choice as this entry's evidence. Implementation starts after this is checked
- [ ] When a run started by the send function finishes, exactly one notification goes out carrying a fixed line and a deep link to the Assistant session at the public address. Verify: task test:server -- assistant (against a local fake notifier endpoint)
- [ ] The default payload contains no answer text, and the opt-in setting adds it. Verify: task test:server -- assistant
- [ ] A failing notifier neither fails nor delays the run, retries with backoff, and shows its last failure in Settings. Verify: task test:server -- assistant
- [ ] A message a person sends in the Assistant session triggers no notification. Verify: task test:server -- assistant
- [ ] The notifier credential is read from the secrets vault and appears in no log or error. Verify: task test:server -- assistant, and rg for the test credential in the dev Pi log prints nothing
- [ ] Human: with the dev Pi running, fire a schedule and watch the phone. Expected: a notification on the lock screen within a minute of the answer, and tapping it opens the Assistant session

- [ ] A proactive run whose final answer is exact NO_REPLY triggers no notification. Verify: task test:server -- assistant

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com

## Notes

ROAM-2 findings (docs/findings.md): (Q1) Workspace.activity is a Followed member — call await ws.activity.watch(root) before reading answeredAt, wait for busy===0 && answeredAt>before, then read SessionControl.answer for NO_REPLY suppression. (Q7) Plain fetch() from server facets reaches external HTTPS endpoints with no policy blocking it. (Q8) Server code IS admitted to SessionPresence (non-person holds ignored in count/first), so suppress the doorbell when the owner is present; proactive answers never appear in Inbox and never show unread before the first visit, confirming the external deep-link doorbell is essential.

Deferred as optional (status=draft): revisit later once we decide between an external doorbell or a future native Pi Roam notification surface.
