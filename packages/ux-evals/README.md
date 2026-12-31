# @kornorg/ux-evals

Evaluate a page's UI and UX with an AI judge that did not build it. Code measures what code
can measure; a separate judge answers each written criterion with pass, fail, not applicable
or unknown, with evidence. It never gives a score.

**Not calibrated yet.** Nobody has measured how often the judge misses a defect or blocks a
good change.

| Layer | What it does | In this package |
| --- | --- | --- |
| L0 static | Code guards over the source | not yet |
| L1 measured | Contrast, overflow, focus, target size in a browser | not yet |
| L2 picture diff | Screenshots before and after a change | not yet |
| L3 judge | A separate agent reviews a change from evidence | rubric, prompt, schema, checkers |
| L4 calibration | The judge is tested on pages with known defects | not yet |

It calls no model, opens no browser and takes no screenshot, and has no dependency.

## Install

```bash
pnpm add -D --save-exact @kornorg/ux-evals
```

Node 24 or newer.

| Entry point | Use it for |
| --- | --- |
| `@kornorg/ux-evals` | the rubric, prompt, schema and checks |
| `@kornorg/ux-evals/testing` | your tests: is the evidence pack complete |
| `@kornorg/ux-evals/rubric.md` | the rubric to read, with its UI standard and WCAG mapping |
| `@kornorg/ux-evals/rubric.json` | the rubric as data |

## The evidence pack

The judge gets files and a manifest (`EvidenceManifest`) that describes them:

- For each changed screen, pictures at 390 and 1280 wide, in light and dark, of its default
  state and of its loading, empty, error, focused and invalid states where they exist. The
  manifest says for each of the five whether it exists.
- Every picture is taken after animations end (`animations_finished`).
- For a screen that existed before, before pictures of its default state too.
- The accessibility tree of each screen, and the diff.
- Optionally, measurements made by code (contrast ratios, target sizes, scroll widths).

`validateManifest` rejects a malformed manifest and lists what is missing. A missing item makes
the criteria that need it `unknown`: the checker rejects a `pass` on them. It reads no file, so
check that the files exist.

## A review

```ts
import { computeVerdict, judgePrompt, resultSchema, validateManifest } from "@kornorg/ux-evals";

const { errors, missing } = validateManifest(manifest);
const { system, user } = judgePrompt({ manifest, description });
// Give a fresh judge the prompt, resultSchema and the files. Parse its JSON answer.
const review = computeVerdict(answer, manifest); // throws on an answer it cannot trust
```

The judge is never the author, changes nothing, and is told nothing by the author beyond the
pull request description.

### The verdict

| Verdict | When |
| --- | --- |
| `fail` | any `new` problem is a blocker or major, from a criterion or from `uncovered` |
| `insufficient_evidence` | otherwise, when more than 20% of the criteria that apply are `unknown` (also when none applies) |
| `pass` | otherwise |

Only `pass` is a pass. `existing` problems never fail a change: file them for follow-up. A
judge run that was refused or cut off did not happen.

The 20% limit (`UNKNOWN_SHARE_LIMIT`) lets a few criteria stay open, such as motion or
announcements that pictures cannot show, but not a whole kind of evidence on top of them.
`not_applicable` criteria are left out of the share so that they do not dilute it. It is a
starting value, to be revised with calibration.

### The fix loop

1. At most three fix rounds (`MAX_FIX_ROUNDS`). After that the orchestrator decides: a smaller
   change, a stronger builder, or accept with a recorded reason.
2. A fix round's changes are re-judged in full, with fresh evidence and a fresh judge.
3. Prefer deleting custom behaviour over adding more.
4. A cause in shared tokens or a shared component goes to its own change.

## Version 0

Version 0 (route review by sections A to G, journeys J, voting with `summarizeV0`) is kept
under names ending in `V0`, and in `rubric-v0.md`. Version 1 has no journey criteria: they need
a live run, so use `journeyPromptV0` for them.

## Upgrade and stop using it

A criterion ID keeps its meaning. Read the CHANGELOG before upgrading: a new criterion can
fail a change that passed. To stop, remove the dependency; it stores nothing.
