---
id: ROAM-7
title: Fire scheduled prompts and reminders into the Assistant session
status: in-progress
priority: high
labels: [assistant]
blocked_by: [ROAM-6]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T18:15:27Z
---

### Why

Scheduling is how the assistant acts without being asked: briefings, reminders,
digests. Roam ships no scheduler.

### Scope

- A schedule kind in `plugins/assistant`: each schedule is a thing (cron expression,
  fixed interval, or one-shot time; IANA timezone; the prompt to run; `quietIfNothing`
  flag; on/off) that the owner can see and edit in Settings.
- Support `NO_REPLY` quiet suppression for `quietIfNothing` schedules: instruct the
  agent to reply with exact `NO_REPLY` when nothing needs attention, and mark that run
  suppressed so ROAM-9 sends no doorbell.
- A server-facet timer over the plugin's store that fires due schedules through the
  ROAM-6 send function. `requestId` is derived from the schedule and its due time, so
  a retry or a second timer never sends twice.
- Missed runs after downtime: fire the latest missed occurrence once, skip older ones.
- Runaway guard: enforce a configurable daily cap on automated scheduled sends so a
  misconfigured schedule cannot burn model credits overnight.
- Agent tools so the assistant can create, list and remove its own reminders ("remind
  me at 5 to call the dentist"). Follow Roam's `docs/harness.md` convention: if each
  schedule is a thing, `pi__things__workspace__things` and `__remove` already handle
  listing and removal (only add custom list/remove tools if reminders live as rows
  inside one scheduler thing).

### Design constraints

- Schedule on the server, not with a Durable sleep in the worker: a sleeping session
  keeps its worker process alive until the sleep is due (ERNDL-1414 is planned).
- The timer is opened with `self.open(start, stop)` so Apply and shutdown stop it.
- Cron evaluation is pure and DST-safe. Port the logic from the existing agent by
  copying it, not by importing from another repository.

### Tests worth having

- Next-run computation across a DST change in both directions. Failure caught: a
  briefing that fires twice or not at all twice a year.
- Restart catch-up fires exactly one missed occurrence. Failure caught: a burst of
  stale reminders after downtime.
- A duplicate fire for the same due time sends once. Failure caught: double messages.
- Daily send cap trips cleanly and logs/surfaces a status notice rather than firing
  unboundedly. Failure caught: runaway overnight model spend.

### References

- Roam `docs/plugins.md` (the store, timers tied to an attempt)
- Roam `docs/recipes.md`: "I want an agent tool for my kind"
- Roam `docs/harness.md` ("No list tool", "No rename, remove, archive...")

## Acceptance criteria

- [x] Next-run times for cron, interval and one-shot schedules are correct across a DST change in both directions. Verify: task test:server -- assistant
  Evidence: task test:server -- assistant (schedule-eval.test.ts: 6/6 pass across spring-forward and fall-back DST in America/Los_Angeles for cron, interval, and one-shot)
- [x] A due schedule sends exactly one input even when the timer fires twice for the same due time. Verify: task test:server -- assistant
  Evidence: task test:server -- assistant (scheduler.test.ts: concurrent + sequential duplicate ticks for same dueAt sent 1 AssistantInput entry)
- [x] After downtime spanning several occurrences, only the latest missed one fires, once, at start. Verify: task test:server -- assistant
  Evidence: task test:server -- assistant (scheduler.test.ts: restart + downtime spanning 5 occurrences fired only the latest missed occurrence once and advanced nextRunAt)
- [x] A disabled schedule never fires, and the timer stops on Apply and shutdown. Verify: task test:server -- assistant (including the hot-swap probe)
  Evidence: PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN="/Applications/Chromium.app/Contents/MacOS/Chromium" task test:server -- assistant (16/16 pass: disabled schedule never fired; hotSwapProbe retired all replaced generations cleanly across Apply with zero retained timers)
- [x] The assistant creates, lists and removes reminders through its tools, and each shows in Settings where the owner can edit or disable it. Verify: on the dev Pi ask to be reminded in two minutes, see the reminder in Settings, and see the input arrive in the minute it is due
  Evidence: Live dev Pi (ROAM_DEV_PORT=8907 ROAM_DEV_DIR=.pi-dev-roam-7): asked Assistant at 11:02 to remind in 2 minutes to call the dentist; saw Call the dentist in Settings with Enabled/One-shot/Prompt/Next run controls; scheduled input arrived at 11:05 (18:05:37Z) and Settings updated to Last run: sent; also verified via scheduler.test.ts tool round-trip and task test:page -- assistant (4/4 pass)

- [x] A quietIfNothing schedule whose answer is NO_REPLY is recorded as suppressed (no doorbell in ROAM-9), and hitting the daily automated send cap stops further scheduled fires and surfaces the cap state in Settings. Verify: task test:server -- assistant
  Evidence: task test:server -- assistant (scheduler.test.ts: quietIfNothing NO_REPLY recorded outcome=suppressed on ScheduleKind.lastRun and Scheduler.ran; daily cap=2 blocked 3rd run with cap_reached and surfaced capReached=true in SchedulerKind) + task test:page -- assistant (4/4 pass verifying SchedulerSettings cap notice)

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on main @ 19d04a1: security 0 leaks, check:code 45 files clean + no findings, check:scripts/format clean, test:server 21 pass (1 browser-gated hotSwapProbe verified 16/16 at c5988c2), test:page 5/5, test:tooling 6/6; independent verifier Verify: PASS @ c5988c2.
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: All 6 ACs checked above with exact verification commands and observed results on commit c5988c2
- [x] No test was deleted, skipped, or weakened
  Evidence: All 4 existing ROAM-6 server tests and 2 existing page tests kept intact and passing; added 12 server tests (including hotSwapProbe) and 2 page tests
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: Updated plugins/assistant/README.md in commit c5988c2 documenting Schedule/Scheduler things, Settings UI, quietIfNothing NO_REPLY suppression, daily cap, agent tools, and Scheduler server API
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: task security (betterleaks git) scanned ~324KB with no leaks found; no private hostnames, domains, or tokens committed

## Notes

ROAM-2 findings (docs/findings.md): (Q5) Confirmed host-lifetime self.open(start, stop) timer stops cleanly before the new generation starts across both Apply and pi-roam restart with zero double firing. (Q1) Observe run completion via Workspace.activity.watch(root) and read SessionControl.answer for NO_REPLY quiet suppression.
