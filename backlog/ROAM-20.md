---
id: ROAM-20
title: Explore Roam's rich UI primitives for solo assistant workflows
status: in-progress
labels: [assistant]
blocked_by: [ROAM-6, ROAM-11]
created: 2026-12-23T06:27:50Z
updated: 2026-12-23T21:46:13Z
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

- [x] The Assistant creates an HTML widget (e.g. a morning briefing card) whose pi.send interaction triggers a follow-up in the session on desktop and phone. Verify: trigger an action from the widget and observe the transcript entry
  Evidence: @5ff340b live dev Pi (ROAM_DEV_DIR=.pi-dev-roam-20 ROAM_DEV_PORT=8920 task roam:start, Claude Sonnet 5.6), Playwright: Assistant made+opened widget 'Morning briefing' (pi__html_widgets__widget__make) with pi.send buttons. Desktop 1280x720: tapped Done on Standup -> transcript entry '@Morning briefing Version 1 {action:done,item:Standup}' as Brett's message, Assistant replied 'Got it: Standup is marked done.' Phone viewport 393x852: opened widget tab, tapped Snooze 1h on Dentist reminder -> transcript entry {action:snooze,item:Dentist reminder}, Assistant replied 'Noted: you snoozed the Dentist reminder...'. Real-hardware caveat: Chromium iPhone 15 DPR3 emulation clipped the frame (documented in findings #8); browser checks cannot be a bl command
- [x] A living Markdown document edited by both the Assistant and the owner accepts inline edits and comments that reach the Assistant. Verify: add a comment on the document and observe the Assistant's reply
  Evidence: @5ff340b live dev Pi, Playwright: Assistant made+opened Markdown doc 'Weekend plan'. Desktop: Edit -> added 'Fix bike tire before the ride' -> Done; selected 'Call Mom' -> Comment 'Move this to Sunday morning, and add buy birthday card to Saturday' -> Send; transcript showed comment+quote, Assistant edited doc (Call Mom (morning) under Sunday, Buy birthday card under Saturday) and replied. Phone viewport 393x852: Edit -> added 'Water the plants' (seen live on desktop); selected 'Laundry' -> Comment 'Make this Saturday instead' -> Send; Assistant moved Laundry to Saturday and replied 'I moved Laundry to Saturday...'
- [x] docs/findings.md has an Assistant UI primitives section comparing HTML widgets, Markdown documents, Inbox requests and copyable drafts on desktop and phone against ../agent/'s send_visual, ask_user and create_draft. Verify: read the section
  Evidence: @5ff340b docs/findings.md '## Assistant UI primitives': summary table comparing HTML widgets, Markdown documents, Inbox ask requests and code-block drafts on desktop and phone vs ../agent/ send_visual, ask_user, create_draft; evidence (incl. ask answered from phone Inbox drawer -> 'Brett answered: Thai'; per-code-block Copy -> 'Copied.' under touch emulation), 9 friction/gap items, consequences. task check:format clean

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on merged main commit 078ee1e (security: 0 leaks; check:code: 50 files clean, no findings; check:scripts + check:format clean; test:server 27 pass / 1 browser-gated skip / 0 fail; test:page 7/7 pass; test:tooling 6/6 pass); independent Verify: PASS @ 5ff340b
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: AC1-3 evidence names commit 5ff340b, the verification performed (live dev Pi + Playwright desktop/phone viewport, task check:format) and observed results
- [x] No test was deleted, skipped, or weakened
  Evidence: 5ff340b changes only docs/findings.md; no test files touched
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: No user-visible behavior change (docs-only); findings recorded in docs/findings.md in 5ff340b
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: task security (betterleaks) on 5ff340b: no leaks found; findings use 127.0.0.1 dev Pi and placeholder names only
