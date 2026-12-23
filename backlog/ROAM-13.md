---
id: ROAM-13
title: Run the multiplayer features with a guest on my own domain
status: todo
labels: [multiplayer]
blocked_by: [ROAM-5]
created: 2026-12-23T05:17:34Z
updated: 2026-12-23T05:33:31Z
---

### Why

I want to try Roam's multiplayer for real, with a second person, on my own domain:
shared sessions, the canvas, live documents and widgets.

### Scope

- Invite a second person by invite link at the public address, with a chosen role and
  an expiry. Put guests in a group.
- A shared place for demos, separate from the Assistant place. The Assistant place,
  its memory and its schedules stay Private and unreachable to a guest.
- Walk through and record in `docs/multiplayer.md`:
    - a shared session: presence, both people sending, chat mode (people talking to
      each other, `@Pi` to address the agent);
    - a canvas board: live cursors, both people and the agent drawing;
    - a Markdown document: concurrent edits by two people and the agent;
    - an HTML widget the agent writes, open in both browsers.
- Record what does not work without Radius. Known from the docs: port forwards for
  This device are carried only by Radius, so public links to an agent-built dev server
  are unavailable (ROAM-17).

### Security

Before inviting anyone: a guest with Send in a session can drive that session's agent
with the agent's own grants. Confirm what the demo place's agents can reach (which
machine, which tools) and keep the shell off or on the sandbox machine (ROAM-14). Also
override or disable `pi.agent-to-agent.messages` at the demo place so a guest cannot
message other non-Private sessions in Pi's default Global agent network.

### References

- Roam `plugins/sign-in/README.md`, `plugins/things/README.md` (invites, Share)
- Roam `plugins/canvas/README.md`, `plugins/markdown-documents/README.md`,
  `plugins/html-widgets/README.md`, `docs/sessions.md` ("Chat mode")
- Roam `plugins/agent-to-agent/README.md` (what session access grants, agent networks)

## Acceptance criteria

- [ ] Human: a second person joins through an invite link at the public domain with an expiry and lands in the guests group. Expected: they appear under People with the invited role
- [ ] The guest cannot list or open the Assistant place, its memory or its schedules. Verify: signed in as the guest, the places list omits it and its direct link is refused
- [ ] docs/multiplayer.md records what was observed for each walkthrough: shared session with chat mode, canvas, Markdown document, HTML widget. Verify: read the four sections
- [ ] docs/multiplayer.md lists what does not work without Radius, port forwards included. Verify: read the section
- [ ] docs/multiplayer.md records which machine and tools the demo place agents can reach when a guest drives them. Verify: as the guest, ask the agent to list its tools and where it works

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
