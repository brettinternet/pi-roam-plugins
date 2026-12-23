---
id: ROAM-6
title: Seed a private Assistant session with a persona and no shell
status: todo
priority: high
labels: [assistant]
blocked_by: [ROAM-2]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T05:17:33Z
---

### Why

Proactive messages need a known destination: one long-lived private session that is
the personal assistant, with a persona and without a shell.

### Scope

- Scaffold `plugins/assistant` (`task plugin:new`).
- On a fresh Pi the plugin seeds one private "Assistant" place with one session, once,
  owned by the Pi's owner. Seeding is idempotent across Apply and restart.
- A persona text (owner-editable in Settings) rendered as a prompt section in that
  session only. The text must change only when its content does, so the provider's
  prompt cache holds.
- Coding tools (read, write, edit, bash, terminals) disabled at the Assistant place.
- One internal server function that the later items call to put an input in front of
  the assistant: a thin wrapper over `SessionControl.send` with the plugin as author,
  a caller-supplied `requestId` for dedupe, and the plugin's own entry kind so the
  transcript draws proactive inputs distinctly.

### Depends on findings

ROAM-2 questions 1 and 6 decide the details. If the built-in identity section cannot
be switched off per place, record what the persona can and cannot override.

### Out of scope

Schedules, ingest, delivery and memory (ROAM-7 through ROAM-10).

### References

- Roam `docs/recipes.md`: "I want one thing of my kind in Pi", "I want to make a
  workspace and things in it from server code", "I want to make a session and send it
  an input", "I want to put text in the agent's prompt"
- Roam `docs/harness.md` ("Prompt sections", "Agent tools: every tool set switchable")

## Acceptance criteria

- [ ] A fresh Pi has exactly one private Assistant place with one session after Apply, and a second Apply and a restart create no more. Verify: task test:server -- assistant
- [ ] Agents in the Assistant session hold no read, write, edit, bash or terminal tools. Verify: task test:server -- assistant (asserts the installed tool names)
- [ ] The persona text is in the Assistant session prompt, in no other session prompt, and byte-identical across two requests when unchanged. Verify: task test:server -- assistant
- [ ] A person with no role on the Assistant place cannot read its transcript or its persona. Verify: task test:server -- assistant (second principal is refused)
- [ ] The send function places an input authored by the plugin, drawn with the plugin entry kind, and a repeated requestId places it once. Verify: task test:server -- assistant and task test:page -- assistant
- [ ] On the dev Pi, editing the persona in Settings changes how the next answer reads. Verify: set the persona to answer only in haiku, send a message, observe a haiku

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
