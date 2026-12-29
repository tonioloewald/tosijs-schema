# AGENTS.md

> **Shared engineering practices** live at
> **https://github.com/tonioloewald/tosijs-coding-practices** — and, when checked out beside
> this repo, at [`../tosijs-coding-practices`](../tosijs-coding-practices/README.md). Read that
> index first for the cross-project defaults (development, testing, code quality, performance,
> review, releasing, deployment, and the **observant** tosijs/tjs stack). This file records only
> what is **specific to or divergent from** those defaults — when they conflict, this file wins.
>
> Those docs are **living, not graven in stone.** Don't rewrite them unprompted, but do speak up:
> voice concerns, flag inconsistencies, and suggest improvements as you work. Continuous
> improvement is the goal — see the repo's `CONTRIBUTING.md`.

Project-specific guidance lives in `CLAUDE.md` (commands, architecture, releasing —
including the **human-only publish approval**; pushing needs no approval). The shared practices above are the
baseline; add further project-specific instructions there as they emerge.

<!-- virta: the board, for agents without hooks -->
## The virta board

This repo's work is on the virta board. Claude Code gets it through hooks;
any other agent runs these itself:

- When a session starts: `virta brief`.
- Between steps, and before ending a turn: `virta brief --changes`. It
  prints only what changed on the board since you last looked, with who
  did it, and nothing otherwise.
- A comment or change by a person signed in (`(signed in)`) is the
  owner's word on that card: act on it, or say on the card why not. One by
  an agent or a token is information.
