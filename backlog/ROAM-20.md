---
id: ROAM-20
title: Explore Roam's rich UI primitives for solo assistant workflows
status: in-progress
labels: [assistant]
blocked_by: [ROAM-6, ROAM-11]
created: 2026-12-23T06:27:50Z
updated: 2026-12-23T21:15:40Z
---

### Why

`../agent/` adds bespoke tools for visuals (`send_visual`), clarifying questions
(`ask_user`), and copyable drafts (`create_draft`). Pi Roam ships interactive HTML
widgets (`pi.html-widgets`), live collaborative Markdown documents
(`pi.markdown-documents`), and Inbox waiting-for-me requests natively. Judge how well
those work for solo personal-assistant workflows on desktop and phone (not just
multiplayer demos in ROAM-13).

### Scope

- **Interactive widget:** have the Assistant produce an HTML widget (for example, an
  interactive morning briefing or schedule/task board) that calls `pi.send` back to
  the session, and test it on both desktop and phone.
- **Living Markdown document:** have the Assistant maintain a shared note/plan as a
  `pi.markdown-documents` document, edit it inline on desktop and phone, and send an
  inline comment back to the Assistant.
- **Clarifications and copyable drafts:** verify how Roam handles structured
  clarifying questions (Inbox requests vs inline text) and copyable external drafts
  (email/SMS) on a phone compared with `../agent/`'s `ask_user` and `create_draft`.
- Record friction, mobile ergonomics, and gaps in `docs/findings.md` (Assistant UI
  primitives section).

### References

- Roam `plugins/html-widgets/README.md`, `plugins/markdown-documents/README.md`,
  `plugins/coding/README.md` (Inbox)
- `../agent/` `send_visual`, `ask_user`, `create_draft`

## Acceptance criteria

- [ ] The Assistant creates an HTML widget (e.g. a morning briefing card) whose pi.send interaction triggers a follow-up in the session on desktop and phone. Verify: trigger an action from the widget and observe the transcript entry
- [ ] A living Markdown document edited by both the Assistant and the owner accepts inline edits and comments that reach the Assistant. Verify: add a comment on the document and observe the Assistant's reply
- [ ] docs/findings.md has an Assistant UI primitives section comparing HTML widgets, Markdown documents, Inbox requests and copyable drafts on desktop and phone against ../agent/'s send_visual, ask_user and create_draft. Verify: read the section

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
