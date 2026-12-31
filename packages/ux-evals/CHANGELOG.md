# Changelog

All notable changes to `@kornorg/ux-evals` are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Each section is published as that version's
GitHub Release notes.

## [0.1.0]

The first release. The rubric and the judge prompt have not been calibrated yet.

### Added

- The rubric (version 0) as typed data, and `rubric.md` generated from it.
- `judgePrompt` and `journeyPrompt`.
- `resultSchema`, the JSON Schema of the judge's answer, with its TypeScript types.
- `checkResult` and `summarize`.
- `@kornorg/ux-evals/testing`: `evidenceProblems` and `passingResult`.
