---
id: ROAM-6
title: Seed a private Assistant session with a persona and no shell
status: in-progress
priority: high
labels: [assistant]
blocked_by: [ROAM-2]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T17:45:10Z
---

### Why

Proactive messages need a known destination: one long-lived private session that is
the personal assistant, with a persona and without a shell.

### Scope

- Scaffold `plugins/assistant` (`task plugin:new`).
- On a fresh Pi the plugin seeds one private "Assistant" place with one session, once,
  owned by the Pi's owner. Seeding is idempotent across Apply and restart.
- Persona text via Roam's built-in `pi.prompt.instructions`: seed one instructions thing
  at the Assistant place (owner-editable live in Settings, rendered as a cache-stable
  prompt section in that place only), instead of building a custom persona Settings UI.
- Disable both coding tools (`pi.tools.coding`: read, write, edit, bash) and terminal
  tools (`pi.terminals.tools`) at the Assistant place (or disable `This device` there).
  Keep the Private session's default `replies`-only `pi.agent-to-agent` inbox (or
  disable `pi.agent-to-agent.messages` at the Assistant place) so other sessions cannot
  unsolicitedly message it.
- One internal server function that the later items call to put an input in front of
  the assistant: a thin wrapper over `SessionControl.send` with the plugin as author,
  a caller-supplied `requestId` for dedupe, and the plugin's own entry kind so the
  transcript draws proactive inputs distinctly.

### Depends on findings

ROAM-2 questions 1 and 6 decide the details. `pi.docs` installs its `identity` section
globally via `HarnessPlugins` (`plugins/docs/worker.ts`) and cannot be switched off
per place, so record what the seeded `pi.prompt.instructions` persona can and cannot
override beside it.

### Out of scope

Schedules, ingest, delivery and memory (ROAM-7 through ROAM-10).

### References

- Roam `docs/recipes.md`: "I want one thing of my kind in Pi", "I want to make a
  workspace and things in it from server code", "I want to make a session and send it
  an input", "I want to put text in the agent's prompt"
- Roam `docs/harness.md` ("Prompt sections", "Agent tools: every tool set switchable")
- Roam `plugins/tools/README.md`, `plugins/terminals/README.md`, `plugins/prompt/README.md`,
  `plugins/agent-to-agent/README.md`

## Acceptance criteria

- [x] A fresh Pi has exactly one private Assistant place with one session after Apply, and a second Apply and a restart create no more. Verify: task test:server -- assistant
  Evidence: mise exec -- task test:server -- assistant (pass 4/4): fresh Pi seeds exactly one private AssistantPlace and one private SessionWorkspace, and both t.apply() and t.restart() preserve the same IDs with count 1.
- [x] Agents in the Assistant session hold no read, write, edit, bash or terminal tools. Verify: task test:server -- assistant (asserts the installed tool names)
  Evidence: mise exec -- task test:server -- assistant (pass 4/4): SessionProbe asserts Assistant directTools excludes read/write/edit/bash and callableTools has 0 pi__tools__coding__* and 0 pi__terminals__tools__* tools, while sibling Normal session retains them.
- [x] The persona text is in the Assistant session prompt, in no other session prompt, and byte-identical across two requests when unchanged. Verify: task test:server -- assistant
  Evidence: mise exec -- task test:server -- assistant (pass 4/4): SessionProbe asserts DEFAULT_PERSONA is in Assistant workspace_instructions, absent from Normal session, byte-identical across consecutive unchanged requests (renders[1] === renders[2], systemMessages.length === 1), and <identity> omits plugin-dev paths.
- [x] A person with no role on the Assistant place cannot read its transcript or its persona. Verify: task test:server -- assistant (second principal is refused)
  Evidence: mise exec -- task test:server -- assistant (pass 4/4): second principal Bob (even with Viewer on Pi) cannot see Assistant place in Pi children and is refused Workspace, InstructionsKind (persona), and AgentConversation (transcript).
- [x] The send function places an input authored by the plugin, drawn with the plugin entry kind, and a repeated requestId places it once. Verify: task test:server -- assistant and task test:page -- assistant
  Evidence: mise exec -- task test:server -- assistant (4/4 pass) and mise exec -- task test:page -- assistant (2/2 pass): Assistant.send places plugin-authored input with AssistantInput.kind, repeated requestId places it once, and web entryRenderer renders AssistantInput with source badge and fallback tag.
- [x] On the dev Pi, editing the persona in Settings changes how the next answer reads. Verify: set the persona to answer only in haiku, send a message, observe a haiku
  Evidence: Live dev Pi on ROAM_DEV_PORT=8906 ROAM_DEV_DIR=.pi-dev-roam-6 via playwright-cli: edited Persona in Assistant Settings to answer only in a 5-7-5 haiku, sent 'What is the ocean?' on GPT-4o mini (OpenAI), observed haiku reply: 'Vast and deep it flows, / Waves whisper tales from afar, / Life in blue embrace.'; dev Pi stopped and temp dirs trashed.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on main @ 2ad67d3 (merged c74e35e + bunfig.toml hoisted linker): security 0 leaks, check:code 24 files clean + no findings, check:scripts/format clean, test:server 4/4, test:page 2/2, test:tooling 6/6; independent verifier Verify: PASS @ 168bf09.
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: All 6 acceptance criteria have recorded commands and observed results on commit 168bf09.
- [x] No test was deleted, skipped, or weakened
  Evidence: No existing test was deleted, skipped, or weakened; added 4 server tests and 2 page stand-in tests for plugins/assistant.
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: Updated plugins/assistant/README.md (including Persona vs always-on <identity> note) and root README.md Plugins table in commit 168bf09.
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: mise exec -- task security (betterleaks git) passed with no leaks found; no private hostnames, domains, or tokens committed.

## Notes

ROAM-2 findings (docs/findings.md): (Q1) SessionControl.send wakes idle-stopped workers; completion observers must attach ws.activity.watch(root) before reading answeredAt (Workspace.activity is a Followed member) and handle run==='failed' (e.g. no_model). (Q6) Override CodingToolsKind (all CODING_SWITCHES disabled) and TerminalToolsKind (all TERMINAL_SWITCHES + 'manage' disabled) at the Assistant place remove all coding/terminal tools there only; also disable This device (and optionally pi.docs.tools) at the Assistant place so always-on <identity> omits plugin-dev paths and trims to IDENTITY_BASE. pi.prompt.instructions renders after <identity>.
