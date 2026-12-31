# Changelog

All notable changes to `@kornorg/ux-evals` are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Each section is published as that version's
GitHub Release notes.

## [0.3.0]

`ux-evals`, a command that builds the evidence pack the version 1 judge needs. Nothing to
change if you use the library only: the rubric, prompt, schema and checks are the same.

### Added

- `ux-evals capture`: pictures at 390 and 1280 in light and dark, taken once the page stops
  changing, accessibility trees, `measurements.json` (contrast, focus, target size, overflow,
  names, reduced motion) and a `manifest.json` for `validateManifest`.
- `ux-evals summarize`: measured failures and unknowns per rubric ID, with totals, exit 1 on a major one, with
  `--baseline` to fail only on what is worse.
- Optional peer dependency: `playwright` (or `@playwright/test`), loaded only by `capture`.

## [0.2.0]

Version 1 of the rubric, judge prompt and result schema, for reviewing a UI pull request.
Not calibrated yet.

**Change your code if you used 0.1.0:** the unsuffixed names are now version 1, and version 0
is under names ending in `V0` (`rubricV0`, `judgePromptV0`, `checkResultV0`, `summarizeV0`,
`journeyPromptV0`, `resultSchemaV0`; in `./testing`, `passingResultV0` and
`evidenceProblemsV0`). `rubric.md` is now version 1; version 0 is `rubric-v0.md`.

### Added

- Rubric v1: contrast, focus indicator, keyboard, target size, reduced motion, dialogs on small
  screens, announced messages and look and feel, each mapped to the UI standard and WCAG 2.2.
  Also `rubric.json`.
- Defined severities, `new` against `existing` problems, and an `uncovered` list.
- `validateResult` and `computeVerdict` (`pass`, `fail` or `insufficient_evidence`).
- The evidence pack manifest and `validateManifest`.
- `judgePrompt` v1.

### Removed from version 1

- G1 and G2 (taste) and J1 to J6 (journeys, which need a live run). Version 0 keeps them.

## [0.1.0]

The first release. The rubric and the judge prompt have not been calibrated yet.

### Added

- The rubric (version 0) as typed data, and `rubric.md` generated from it.
- `judgePrompt` and `journeyPrompt`.
- `resultSchema`, the JSON Schema of the judge's answer, with its TypeScript types.
- `checkResult` and `summarize`.
- `@kornorg/ux-evals/testing`: `evidenceProblems` and `passingResult`.
