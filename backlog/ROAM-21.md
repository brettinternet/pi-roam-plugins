---
id: ROAM-21
title: Add Layer-1 event triage, flap debounce, feedback and escalation
status: draft
labels: [assistant]
blocked_by: [ROAM-8, ROAM-9, ROAM-10]
created: 2026-12-23T06:27:50Z
updated: 2026-12-23T06:27:50Z
---

### Why

ROAM-8 starts with deterministic source rules (immediate, digest, drop, cooldown,
quiet hours, rate budget) so the trial stays simple. If the ROAM-15 daily trial shows
noisy alerts or missed urgent follow-ups, this item adds `../agent/`'s higher-order
proactive noise controls.

### Sketch

- **Flap debouncing:** hold rapid `down` -> `up` transitions for a configurable window
  so transient blips self-resolve without waking the Assistant or phone.
- **Layer-1 cheap-model triage:** stateless fast-model classifier (`ignore`, `batch`,
  `notify_now`, `escalate_to_main`) informed by core `notifications.md` preferences
  (ROAM-10) and recent feedback before invoking the main Assistant session.
- **Proactive feedback & stateful resolution:** lightweight thumbs up/down and
  done/dismiss actions on proactive entries so repeated alerts stay correlated and
  feedback shapes future triage.
- **Delayed escalation:** re-alert via high-priority notifier (or Tell) if an urgent
  proactive message stays unacknowledged past a configured delay, cancelling on reply
  or ack.

### Status

Draft. Promote only if ROAM-15's trial shows deterministic ROAM-8 rules are too noisy
or miss urgent unacknowledged alerts.

### References

- `../agent/src/inbox/router.ts`, `../agent/src/inbox/triage.ts`,
  `../agent/src/channels/escalation.ts`

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
