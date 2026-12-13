# Agent instructions

Conventions for coding agents (and people) working on the Roland SP-404MKII cheat sheet.

## Every pull request that changes the site ships a version

Every push to `main` deploys the site, and the version pill in its header shows the `version` in `package.json`. So every pull request that changes more than documentation bumps the version and describes the change in `CHANGELOG.md`, in the same PR:

1. Run `npm run bump -- patch` for a fix, `minor` for a feature, `major` for a big rethink. It updates `package.json` and `package-lock.json` and starts a dated entry at the top of `CHANGELOG.md`.
2. Replace its TODOs: a short title, one or two sentences on what changed for someone using the cheat sheet, and one `- ` line per change under `### Added`, `### Changed` or `### Fixed`.
3. Link the issue the PR closes, and the pull request itself once it's open: `[#N](https://github.com/gustavares/sp404mk2cheatsheet/pull/N)`.

The format is in README.md under "Releases". The What's new page (`/changelog/`) renders the file, so only a summary paragraph and flat lists with `code`, **bold** and links are allowed.

A pull request that only touches documentation needs no bump and no entry. Documentation means Markdown files outside `src/` and `static/` (README.md, AGENTS.md, CLAUDE.md, GEMINI.md, CHANGELOG.md wording, the PR template, the skills in `.gemini/`) and anything under `docs/`. If any other file changes, bump.

## Before you open a pull request

Run `npm run check`, `npm test` and `npm run lint`. `npm run check` fails until the version, the lockfile and the newest `CHANGELOG.md` entry agree, and while a branch changes anything besides documentation without a newer version than `origin/main`.

Shortcuts and lessons are checked against the Roland SP-404MKII v5.50 Reference Manual by the validators in `npm run check`; see `.gemini/skills/sp404-reference/SKILL.md` before editing `src/lib/data/`. What the SP transmits over MIDI comes from the v5.50 MIDI implementation chart in `docs/reference/roland-v550/12-appendix-specs-midi.md`.
