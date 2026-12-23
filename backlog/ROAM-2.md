---
id: ROAM-2
title: Verify the Roam primitives the assistant depends on
status: in-progress
priority: high
labels: [dev]
blocked_by: [ROAM-1]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T17:14:53Z
---

### Why

The assistant plan rests on Roam behaviours read from docs and source at 1.11.0, not
observed. `/v1` is explicitly not frozen. Settle the open questions against a running
Pi before building on them, and write the answers down.

### Questions to answer

1. **Proactive send and run completion.** Does `SessionControl.send` from a server
   facet start a run in a session whose worker has idle-stopped, how does server code
   observe that the run finished (since `send` returns immediately on submit; e.g.
   watching `SessionWorkspace` facts `run`/`answeredAt` or `AgentKind`), and does
   `SessionControl.answer` return the final answer? (`docs/recipes.md` "I want to put
   an input in front of a session's agent from server code")
2. **Unauthenticated route.** Chord's `HttpRouteOptions` accepts `{ public: true, handler }`.
   Confirm a third-party plugin's `public: true` route under `/x/<name>/` bypasses
   Roam sign-in while still honouring `Host` admission, so a webhook can authenticate
   with its own bearer token.
3. **Silent entry.** Can a third-party plugin place a transcript entry without starting
   a run (a display-only write, as `pi.sessions.chat` does in its worker commit, since
   `SessionControl` exposes only `send`, `answer` and `stop`)?
4. **Store search.** `pi.search` already opens `node:sqlite` (`DatabaseSync`) at
   `join(server.dataDir, "server", "search.sqlite")` via `ServerRuntime.dataDir`
   (derived data outside `pi.backup`). Confirm whether a third-party server facet can
   read `ServerRuntime.dataDir` and open/reopen a derived FTS5 `.sqlite` index across
   Apply without locking errors while keeping authoritative notes in Chord tables.
5. **Timers.** Does a timer opened with `self.open(start, stop)` in a server facet
   survive Apply and a `pi-roam restart` without double firing?
6. **Persona and tool lockdown.** `pi.docs` installs its `identity` section globally
   via `HarnessPlugins` (`plugins/docs/worker.ts`) and cannot be switched off per place
   (only `pi.docs.tools` is per-place); `pi.prompt.instructions` already renders
   per-place prompt text. Confirm disabling both `pi.tools.coding` and
   `pi.terminals.tools` (or `This device`) for one place only, and how a persona prompt
   section behaves alongside the always-on `identity` section.
7. **Outbound HTTP.** Does plain `fetch` from a server facet reach an arbitrary HTTPS
   endpoint with no policy in the way?
8. **Where it shows and presence.** Where does a proactive entry appear on a phone
   (unread mark, Inbox), what does the person have to tap to reach it, and can server
   code hold `SessionPresence` (whose `bySession` ignores non-person holds) to tell
   whether the owner already has the session open?

### Deliverable

`docs/findings.md`: one section per question with **Answer** (yes, no, partial), the
evidence (test name or reproduction steps and what was observed), and the consequence
for ROAM-6 through ROAM-11. A throwaway plugin is fine; do not ship it.

### Out of scope

Building the real plugins.

## Acceptance criteria

- [x] docs/findings.md has one section per question (eight) with an Answer of yes, no or partial and the evidence observed. Verify: rg -c "^\*\*Answer" docs/findings.md prints 8
  Evidence: rg -c '^\*\*Answer' docs/findings.md prints 8 (six yes, two partial: Q3 silent entry and Q8 phone visibility/presence), each with concrete observed evidence.
- [x] Question 1 is proven on the dev Pi: an input sent from a server facet into a session whose worker has stopped produces an answer that SessionControl.answer returns. Verify: follow the reproduction recorded under question 1 and observe the answer
  Evidence: Proven on live dev Pi (task roam:start, created session with gpt-4o-mini, task roam:stop && task roam:start with ps confirming 0 worker processes, POST /x/test.spike/send called SessionControl.send, watched Workspace.activity via watch(root), and SessionControl.answer returned {state:'idle', answers:[{text:'PONG', author:{kind:'plugin', plugin:'test.spike', name:'Spike'}}]}). Also proven across idle-stop in testServer({idleMs:400}).
- [x] Each finding names its consequence, and every item whose scope it changes (ROAM-6 to ROAM-11) carries a note saying so. Verify: bl show on each affected item lists the note
  Evidence: Each section in docs/findings.md names its consequences, and bl note was recorded on ROAM-6, ROAM-7, ROAM-8, ROAM-9, and ROAM-10 (verified via bl show; ROAM-11 scope unchanged).
- [x] No spike plugin ships. Verify: the README plugin table and ls plugins show no spike plugin
  Evidence: Throwaway plugins/spike and .pi-dev removed via trash; git status clean, ls plugins shows no spike plugin, and rg spike README.md prints nothing.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on merged main commit 8c7622c (security: 0 leaks, check:code: 10 files, check:scripts, check:format, test:tooling 6/6 passed).
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: Every checked AC (1-4) records its exact verification command and observed result.
- [x] No test was deleted, skipped, or weakened
  Evidence: No existing test was deleted, skipped, or weakened; only docs/findings.md was added (commit 4652ab2).
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: Deliverable docs/findings.md committed in 4652ab2 and formatted with Prettier (task check:format passes).
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: task security (betterleaks) scanned repo with no leaks found; rg checked docs/findings.md for local paths/hostnames/tokens (clean, uses roam.example.com and 127.0.0.1:8899 placeholders).
