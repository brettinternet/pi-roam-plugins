---
id: ROAM-19
title: Test Roam subagents and agent-to-agent delegation from the Assistant
status: in-progress
labels: [assistant]
blocked_by: [ROAM-6, ROAM-10, ROAM-14]
created: 2026-12-23T06:27:49Z
updated: 2026-12-24T20:10:25Z
---

### Why

`../agent/` relies on `/deep` (`run_deep_task`) for background multi-step research and
Herdr supervision for coding agents. Pi Roam ships both `pi.subagents` and
`pi.agent-to-agent` natively; test how well they cover those workflows from the
shell-less Assistant session.

### Scope

- **Subagents (`pi.subagents`):** run a multi-step research task from the Assistant
  session using a subagent with a stronger model / higher thinking level while the main
  conversation stays responsive. Verify the subagent inherits the Assistant's read/MCP/memory
  context without gaining shell tools.
- **Agent-to-agent (`pi.agent-to-agent`):** configure a scoped agent network so the
  shell-less Assistant can send a task to a coding session running on the credential-free
  sandbox machine (ROAM-14), read its answer, and stop it if needed — without giving
  the Assistant shell tools on This device.
- **Security boundary check:** confirm the sandboxed coding session cannot read the
  Assistant's private memory or unsolicitedly message other sessions outside the
  configured network/inbox rules.
- Record observations and comparison against `../agent/`'s `/deep` and Herdr in
  `docs/findings.md` (Subagents and agent-to-agent section).

### References

- Roam `plugins/subagents/README.md`, `plugins/agent-to-agent/README.md`
- `../agent/` `/deep` (`run_deep_task`) and Herdr extension

## Acceptance criteria

- [ ] A background subagent started from the Assistant session runs a multi-step task with a stronger/higher-thinking model while the main conversation remains responsive, and holds no shell tools. Verify: run on the dev or deployed Pi and record the transcript/tool check in docs/findings.md
- [ ] The shell-less Assistant sends a build/coding task to a sandboxed session (ROAM-14) over pi.agent-to-agent and reads back its answer without gaining shell access itself. Verify: observe pi__agent_to_agent__messages__send and __answer in the transcript
- [ ] The sandboxed session cannot access the Assistant's private memory or send unsolicited messages outside the configured agent network/inbox rules. Verify: ask the sandboxed session to read memory and message a Private session with replies-only inbox; both are refused
- [ ] docs/findings.md has a Subagents and agent-to-agent section comparing Roam's built-ins against ../agent/'s /deep and Herdr supervision. Verify: read the section

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
