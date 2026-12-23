---
id: ROAM-2
title: Verify the Roam primitives the assistant depends on
status: todo
priority: high
labels: [dev]
blocked_by: [ROAM-1]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T05:17:33Z
---

### Why

The assistant plan rests on Roam behaviours read from docs and source at 1.11.0, not
observed. `/v1` is explicitly not frozen. Settle the open questions against a running
Pi before building on them, and write the answers down.

### Questions to answer

1. **Proactive send.** Does `SessionControl.send` from a server facet start a run in
   a session whose worker has idle-stopped, and does `SessionControl.answer` return
   the final answer? (`docs/recipes.md` "I want to put an input in front of a
   session's agent from server code")
2. **Unauthenticated route.** Can a third-party plugin route under `/x/<name>/` be
   reached without a Roam sign-in, so a webhook can authenticate with its own bearer
   token? The sign-in plugin's routes are public; confirm for third-party plugins.
3. **Silent entry.** Can a plugin place a transcript entry without starting a run (a
   display-only write, as `pi.sessions.chat` does)?
4. **Store search.** Does the plugin `local` store support full-text search, or does
   memory recall need its own index? May a server facet open its own `node:sqlite`
   file under the data directory?
5. **Timers.** Does a timer opened with `self.open(start, stop)` in a server facet
   survive Apply and a `pi-roam restart` without double firing?
6. **Persona.** Can the coding tools and the built-in `pi.docs` identity section be
   switched off for one place only, so a persona prompt section governs that session?
7. **Outbound HTTP.** Does plain `fetch` from a server facet reach an arbitrary HTTPS
   endpoint with no policy in the way?
8. **Where it shows.** Where does a proactive entry appear on a phone (unread mark,
   Inbox), and what does the person have to tap to reach it?

### Deliverable

`docs/findings.md`: one section per question with **Answer** (yes, no, partial), the
evidence (test name or reproduction steps and what was observed), and the consequence
for ROAM-6 through ROAM-11. A throwaway plugin is fine; do not ship it.

### Out of scope

Building the real plugins.

## Acceptance criteria

- [ ] docs/findings.md has one section per question (eight) with an Answer of yes, no or partial and the evidence observed. Verify: rg -c "^\*\*Answer" docs/findings.md prints 8
- [ ] Question 1 is proven on the dev Pi: an input sent from a server facet into a session whose worker has stopped produces an answer that SessionControl.answer returns. Verify: follow the reproduction recorded under question 1 and observe the answer
- [ ] Each finding names its consequence, and every item whose scope it changes (ROAM-6 to ROAM-11) carries a note saying so. Verify: bl show on each affected item lists the note
- [ ] No spike plugin ships. Verify: the README plugin table and ls plugins show no spike plugin

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
