# Remedy PPT: Vision

Remedy PPT finds and fixes accessibility problems in PowerPoint (`.pptx`) files. It is one
tool in the Remedy family of accessibility remediation tools. It is free, open source (MIT)
and written so any organization can run it.

This document says what the tool is for and where it is going. The specification
(`PowerPoint_Accessibility_Remediator_PRD_and_Technical_Spec.md`) holds the detail. Where
the two differ, the code and `docs/implementation-status.md` say what is true today.

## The problem

Many slide decks have pictures with no description, generic link text such as "click
here", slides with no title, and text with poor contrast. Fixing these one object at a time
in PowerPoint is slow. A checker lists the problems but does not fix them. Some fixes need a
person's judgment, and a tool that guesses can make a deck worse.

## Who it's for

- People who make or share slides and need to fix one deck: teachers, trainers, staff and
  communications teams.
- Accessibility specialists who review many decks and need a clear record of what changed.
- Organizations that want to self-host a free tool without sending deck content to a
  server.

## What it does today

The tool is a pre-release build. It runs as a web app. The deck is opened and edited inside
the browser, in a Web Worker. The deck itself is never uploaded.

- **Intake.** It accepts Transitional `.pptx` files up to 25 MiB, with limits on expanded
  size, entries, slides and shapes. It rejects `.ppt`, `.pptm`, `.ppsx`, `.potx`, Strict
  OOXML, encrypted and signed files, and explains why.
- **Checks.** It runs 13 rules: missing or generic picture descriptions, complex visuals,
  missing or duplicate slide titles, reading order, generic link text, table header rows,
  merged table cells, text contrast, media captions, and objects it cannot assess.
- **Fixes it can write.** Two kinds of edit are turned on:
  - Picture descriptions (alt text) on pictures placed directly on a slide.
  - Link text. Generic text and bare web addresses are replaced with descriptive text. The
    link still goes to the same place.
- **Everything else is reported, not fixed.** Titles, tables, reading order, contrast,
  captions, charts, SmartArt, grouped pictures and decorative marking are flagged for a
  person to fix in PowerPoint. Decorative marks are read, never written.
- **Review.** Every change starts as a draft. A person approves, edits, dismisses (with a
  reason) or defers each finding. Approvals can be undone.
- **Remediate All.** One button applies AI picture descriptions and link text in one run.
  It skips any suggestion the model flags for review or as possibly decorative. Changes made
  this way are labeled "not reviewed by a person" and stay editable.
- **Safe export.** Each edit changes one attribute or one link's text. The tool re-parses
  the edited part and checks that nothing else changed. It then rebuilds the file, reopens
  it and scans it again. If any check fails, there is no download.
- **Report.** The user downloads the fixed `.pptx` plus an HTML and a JSON report of what
  was changed, checked, skipped and left open. The report never claims compliance.
- **AI is optional and off by default.** The AI gateway is a Cloudflare Worker. It ships
  with `AI_ENABLED` set to `"false"` and a mock model for development. When an operator
  turns it on, the user must still consent per deck. Only the selected picture and the
  slide text the user confirms are sent. For links, only the slide title, the sentence and
  the address without its query string are sent. There is also a manual-only mode.
- **No accounts and no stored content.** The gateway checks origin, a rate limit and a
  Turnstile challenge before any model call. It stores nothing and does not log content.

### Not yet verified

The automated tests (unit and package tests across the engine, rules, report, UI state and
gateway) pass. These have not been checked yet:

- A real model call to Workers AI, for pictures or for links, and its quota error shape.
- A PowerPoint round-trip: opening exported files in PowerPoint and checking the Alt Text
  pane.
- Screen-reader, keyboard, axe and 400% zoom testing of the UI.
- Performance against the target limits.
- A network-inspection privacy audit and a review of the provider's data policy.
- AI output quality (hallucinations, missed decorative pictures). This matters more because
  Remediate All applies text without review.

There is no CI workflow and no browser end-to-end test suite yet. The fixtures are three
synthetic decks made with `fixtures/generate.py`.

## Goals

- Fix the problems that can be fixed safely, and do it faster than editing by hand.
- Never damage a deck. Keep every part the tool does not intend to change byte for byte.
- Keep a person in control of meaning. Mark AI output clearly.
- Report honestly. Unassessed means unassessed, not passed.
- Keep deck content private. Edit in the browser, and send the AI only what the user allows.
- Stay free to run on a small hosting budget.
- Add new fixes (titles, table headers, reading order, decorative marking) only after each
  one passes its gate with PowerPoint-authored fixtures.

## Principles

- **Prove it, don't assume it.** Each export is verified and rescanned before download.
- **Fail closed.** If a check fails or a setting is missing, do nothing rather than
  something unsafe.
- **Small, surgical edits.** Change one attribute or one link's text. Leave everything else
  alone.
- **Feature flags follow evidence.** No edit is turned on without fixtures, an ADR and the
  gate in the spec.
- **Say what you don't know.** Limitations go in the UI and the report.
- **Plain language.** Findings and guidance should make sense to someone who is not an
  accessibility expert.

## Non-goals

- Certifying ADA, Section 508 or WCAG compliance.
- Supporting `.ppt`, `.pptm`, password-protected or Strict OOXML files.
- Storing decks on a server, or adding accounts, analytics or content logging.
- Rewriting layouts, flattening tables or recoloring text automatically.
- Writing captions or transcripts for audio and video.
- Fetching link destinations.

## What success looks like

- On the test decks, the tool finds the missing picture descriptions it says it supports.
- Approved descriptions and link text show up in PowerPoint after export.
- Exported files open in PowerPoint, with every untouched part kept as it was.
- A person can review and export a deck without an account.
- Every finding that needs judgment is labeled for review in the report.

These are release targets for a defined set of test decks, not claims about every file.

## Open questions

- How should Remedy PPT relate to other Remedy tools, such as Remedy Server? Nothing is
  shared or connected in the code today. Options include a shared report format, shared
  rules or a common deployment.
- Should Remedy PPT offer batch or server-side processing for people with many decks, and
  how would that fit with keeping decks in the browser?
- Which model should be used? Llama 3.2 11B Vision on Workers AI is the only allowlisted
  model. It still needs the quality evaluation in the spec.
- Should Remediate All stay automatic once real model quality is measured, or require review?
- When should decorative marking, title edits, table header edits and reading-order edits be
  turned on, and who will author the PowerPoint fixtures they need?
- Should bare addresses be kept as plain text after the new link text (option B in ADR
  0004), so printed handouts still show them?
- What does an operator need to self-host it well: hosting docs, CI and release steps?
