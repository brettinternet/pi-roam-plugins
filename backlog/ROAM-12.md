---
id: ROAM-12
title: Set up ephemeral chat sessions and judge the built-in experience
status: todo
labels: [chat]
blocked_by: [ROAM-1, ROAM-5]
created: 2026-12-23T05:17:34Z
updated: 2026-12-23T06:27:49Z
---

### Why

Besides the long-lived assistant, I want throwaway conversations the way a normal LLM
chat works: open, ask, forget. Roam's built-in apps are Home and Coding, and a session
started without a project ("Work without a project") runs in a scratch folder with
coding and terminal tools on.

### Scope

- Try the built-in route first: a "Chat" place with both `pi.tools.coding` and
  `pi.terminals.tools` disabled (or `This device` disabled there) and session defaults
  set (model, thinking level), where a new session is one action away. Use it from a
  phone for a few days.
- Record the friction in `docs/findings.md`: taps from Home Screen to first token,
  what a new session is named, how old sessions are archived or cleaned up, whether
  memory (ROAM-10) should apply here, what the phone layout gets wrong for chat.
- Decide, with that evidence, whether ROAM-16 (a dedicated chat app plugin) is worth
  building, and record the decision on ROAM-16.

### Out of scope

Building the app plugin.

### References

- Roam `plugins/coding/README.md`, `plugins/sessions/README.md`
- Roam `plugins/tools/README.md` (Disable here), `plugins/terminals/README.md`, `docs/apps.md`

## Acceptance criteria

- [ ] A Chat place exists with the coding tools disabled and session defaults set, with the steps in docs/. Verify: start a session there and ask the agent to run a shell command; it has no tool to do so
- [ ] Human: use it from the phone for at least three days of ordinary quick questions
- [ ] docs/findings.md has an Ephemeral chat section covering taps to first token, session naming, archiving and cleanup, whether memory should apply, and phone layout problems. Verify: read the section
- [ ] ROAM-16 carries a note recording the decision to build the chat app or cancel it, with the reasons. Verify: bl show ROAM-16

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
