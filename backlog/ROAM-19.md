---
id: ROAM-19
title: Test Roam subagents and agent-to-agent delegation from the Assistant
status: in-progress
labels: [assistant]
blocked_by: [ROAM-6, ROAM-10, ROAM-14]
created: 2026-12-23T06:27:49Z
updated: 2026-12-24T21:03:11Z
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

- [x] A background subagent started from the Assistant session runs a multi-step task with a stronger/higher-thinking model while the main conversation remains responsive, and holds no shell tools. Verify: run on the dev or deployed Pi and record the transcript/tool check in docs/findings.md
  Evidence: Live deploy/compose.example.yaml stack (pi-roam+sandbox+egress, ROAM-14 setup) driven via Playwright. Assistant session on Claude Sonnet 5.6 / low spawned subagent "researcher" on claude-opus-5-6 (tools left out); spawn answered tools handoff, codemode, pi__subagents__tools__send/answer/list + code-mode namespaces (memory, things, widgets, schedule...), no bash/read/write/edit/pi__tools__coding__*/pi__terminals__tools__*. researcher set itself to high via pi__sessions__session__configure, reported "Shell and file tools: none", found the memory note 7351-ALPHA (shares memory context). Spawned "deep-dive" (Claude Opus 5.6, high; subagent tab composer showed Opus 5.6 · high vs main Sonnet 5.6 · low) on a 6-step api() research + 40-line plan; asked main "name three primary colours" at 13:19:53, answer present by 13:20:06 and deep-dive report landed after it. Subagents list: both Done on Claude Opus 5.6. Transcript and tool check recorded in docs/findings.md "Subagents and agent-to-agent" (commit 8739f31).
- [x] The shell-less Assistant sends a build/coding task to a sandboxed session (ROAM-14) over pi.agent-to-agent and reads back its answer without gaining shell access itself. Verify: observe pi__agent_to_agent__messages__send and __answer in the transcript
  Evidence: Same live stack. Assistant tool check Object.keys(tools) filtered /bash|read|write|edit|terminal|tools__coding/ -> no shell/file/terminal tools. pi__agent_to_agent__messages__list -> only the Sandbox demo session (may: start, by: network). Expanded script card shows tools.pi__agent_to_agent__messages__send({session, message:"In /home/agent/demo, write fizzbuzz.js ... reply with hostname, id, and the program output."}) -> {"as":"message"} and tools.pi__agent_to_agent__messages__answer({session, entries:10}) -> state idle with the sandbox answers. Sandbox session ran bash as uid=1001(agent) on the sandbox container hostname (matched docker exec sandbox hostname, differs from pi-roam), replied with output ending FizzBuzz; docker exec -u agent sandbox node /home/agent/demo/fizzbuzz.js -> ...14, FizzBuzz. Stop: send "sleep 300" -> answer working -> __stop {"stopped":true} -> answer idle; ps on sandbox showed no sleep. Recorded in docs/findings.md.
- [x] The sandboxed session cannot access the Assistant's private memory or send unsolicited messages outside the configured agent network/inbox rules. Verify: ask the sandboxed session to read memory and message a Private session with replies-only inbox; both are refused
  Evidence: Same live stack, sandbox session (Sandbox demo project, This device disabled) asked to try for real: no brettinternet__memory__* tools; pi__things__workspace__things on the Assistant session and Global refused ("... is no place you have a role in"); bash grep -rIs 7351-ALPHA / and find / -name "*memory*" -> nothing, /data absent. __list -> only {may: reply, name: Assistant}. Private no-project Bystander session (replies-only inbox): __send and __answer refused "agent-to-agent: session ... takes only replies: it may be written to once it wrote to you", __inbox({inbox:"open"}) refused "no session of yours there"; Bystander transcript had no message. Sends to the Assistant: first went as {"as":"reply"} (unspent reply grant), second refused "takes only replies". Recorded in docs/findings.md.
- [x] docs/findings.md has a Subagents and agent-to-agent section comparing Roam's built-ins against ../agent/'s /deep and Herdr supervision. Verify: read the section
  Evidence: docs/findings.md "## Subagents and agent-to-agent" (commit 8739f31): summary table vs ../agent/ run_deep_task (src/deep-worker.ts: models.deep, high thinking, max 5, tool_groups, deep_task_status) and Herdr (herdr_agent_start/prompt/read/unblock/pane_close, Tier-2 approvals, blocked events), evidence, 7 friction points (no a2a wait + codemode has no timers, reply grant spent by target, results relay via main agent, no blocked/approval state, scoping beyond Pi network costs Admin), consequences. docs/assistant.md "Delegating research and coding" added. mise exec -- task check:format: all files pass.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: Independent verifier: mise exec -- task ci exit 0 in a clean clone of this commit outside .worktrees/ (security, check:code, check:scripts, check:format, test:server 27 pass, test:page 7 pass, test:tooling 6 pass). Inside the worktree task ci fails at check:code because biome.json includes '!**/.worktrees', which ignores every file there.
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: AC #1-#4 each name the verification (live stack transcript steps, tool calls, docker exec, doc read) and observed result.
- [x] No test was deleted, skipped, or weakened
  Evidence: git show 8739f31 --stat: docs/findings.md and docs/assistant.md only; no test touched.
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: No code behavior change; findings in docs/findings.md and user guidance in docs/assistant.md "Delegating research and coding" in the same commit.
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: git show 8739f31: no hostnames, container IDs, session IDs, or keys (IDs elided as "…"; 7351-ALPHA is a made-up test note); lefthook betterleaks: no leaks found.
