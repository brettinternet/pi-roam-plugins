---
id: ROAM-15
title: Trial Roam as a daily assistant and write the evaluation
status: todo
labels: [eval]
blocked_by: [ROAM-5, ROAM-8, ROAM-11, ROAM-12, ROAM-19, ROAM-20]
created: 2026-12-23T05:17:34Z
updated: 2026-12-23T06:27:50Z
---

### Why

The point of this repository is to find out what Roam is like as a personal assistant
without migrating to it. That needs a deliberate trial and a written verdict.

### Scope

- Run the deployed Pi as a daily assistant for at least a week: the morning briefing,
  at least two event sources, reminders created by asking, memory in use, ephemeral
  chats from the phone.
- `docs/evaluation.md`, compared against the existing agent on:
    - proactive delivery: latency from event to phone, missed or duplicate messages,
      how well the doorbell replaces real push;
    - reliability: restarts, Apply, worker crashes, anything lost;
    - upgrade cost: what broke moving to each new Roam release during the trial;
    - security posture actually achieved versus the existing agent's no-shell,
      policy-gated kernel;
    - effort: lines written here versus the equivalent subsystems there;
    - what Roam gave for free that the existing setup lacks.
- A recommendation: keep both, move specific pieces, or stop.

### Out of scope

Migrating anything.

## Acceptance criteria

- [ ] Human: run the deployed Pi as the daily assistant for at least seven days with the briefing, two event sources, reminders, memory and phone chats in use
- [ ] docs/evaluation.md covers each comparison area with observations from the trial: proactive delivery, reliability, upgrade cost, security posture, effort, and what Roam gave for free. Verify: read the six sections
- [ ] docs/evaluation.md ends with a recommendation: keep both, move specific pieces, or stop. Verify: read the last section
- [ ] Every defect found during the trial is a backlog item or is listed as an upstream issue candidate. Verify: bl ls lists them and the evaluation links each

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
