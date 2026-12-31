# @kornorg/ux-evals

Evaluate a page's UI and UX with an AI judge that did not build it. Code measures what code
can measure; a separate judge answers each written criterion with pass, fail, not applicable
or unknown, with evidence. It never gives a score.

**Not calibrated yet.** Nobody has measured how often the judge misses a defect or blocks a
good change.

| Layer | What it does | In this package |
| --- | --- | --- |
| L0 static | Code guards over the source | not yet |
| L1 measured | Contrast, overflow, focus, target size in a browser | `ux-evals capture`, `summarize` |
| L2 picture diff | Screenshots before and after a change | not yet |
| L3 judge | A separate agent reviews a change from evidence | rubric, prompt, schema, checkers |
| L4 calibration | The judge is tested on pages with known defects | not yet |

It calls no model and has no dependency. Only `ux-evals capture` opens a browser, with the
Playwright your app installs.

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
| `ux-evals` (command) | capture the evidence pack and gate on its measurements |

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

## Capture an evidence pack

```bash
pnpm add -D playwright   # or use the @playwright/test you have
pnpm exec playwright install chromium
pnpm exec ux-evals capture --out evidence --before evidence-main --diff change.patch
pnpm exec ux-evals summarize evidence --baseline ux-baseline.json
```

`ux-evals.config.json` (or `--config <file>`), for an app that is already running:

```json
{
  "baseUrl": "http://localhost:3000",
  "screens": [
    {
      "id": "settings",
      "path": "/settings",
      "absent": ["loading"],
      "states": [
        { "id": "empty", "path": "/settings?demo=empty" },
        { "id": "invalid", "steps": [{ "click": { "role": "button", "name": "Save changes" } }] },
        {
          "id": "error",
          "steps": [
            { "fill": { "label": "Email" }, "value": "taken@host.test" },
            { "press": "Enter" },
            { "waitFor": { "role": "alert" } }
          ]
        },
        { "id": "menu", "steps": [{ "click": { "testId": "account-menu" } }] }
      ]
    }
  ]
}
```

- **Steps** are `click`, `fill` (with `value`), `press` (with an optional `on`), `focus`,
  `hover` and `waitFor`. An element is found by `role` (and `name`), `label`, `text` or
  `testId`. A config cannot run code.
- **States.** `loading`, `empty`, `error`, `focused` and `invalid` are the manifest's five. One
  that is neither listed nor in `absent` counts as existing and missing, so the judge answers
  `unknown` for it. `focused` is captured by itself (Tab to the first control). Any other ID,
  such as `menu`, becomes a screen of its own, `settings--menu`.
- **A new screen** has `"new": true`, and needs no before pictures.
- **Before pictures** come from an earlier capture of the base branch: `--before <dir>` or
  `"before"` in the config.
- **Optional:** `viewports` (widths 390 and 1280, default heights 844 and 800), `schemes`
  (default light and dark), `storageState` (a Playwright file, for pages behind a sign-in; keep
  it out of the pack and out of git), `maxTabStops` (50) and `stableTimeoutMs` (5000).

Each picture is taken after requests stop, fonts load, finite animations end and two pictures
in a row are the same. Endless animations are held at their start.

| File | What it is |
| --- | --- |
| `manifest.json` | the `EvidenceManifest`, plus `files`, `needs_satisfied`, `missing`, `unknown_criteria` |
| `shots/<screen>.<state>.<width>.<theme>.png` | full-page pictures |
| `trees/<screen>.txt` | the accessibility tree of each state and width, identical ones once |
| `measurements.json` | findings with rubric IDs, plus headings, landmarks, title, language and Tab order |
| `before/` | the earlier capture's pictures and measurements |
| `diff.patch` | the file given with `--diff` |

| Measurement | Rubric | Severity |
| --- | --- | --- |
| Text contrast against the effective background (4.5 or 3) | E6 on surfaces, E7 on fills | major |
| Borders or fill of inputs, selects, checkboxes, switches, outline buttons (3) | E8 | major |
| Focus indicator contrast; focus off screen, or covered at its centre or at most of 9 points | E9 | major |
| Focus partly covered | E9 | minor |
| Elements Tab did not reach | E10 | major |
| Targets under 24 by 24 px, with no spacing, inline or label exception | E11 | major |
| Sideways scroll and elements past the viewport | E1 (and E13 in a dialog) | major |
| Content cut off by `overflow: hidden` | E1 (and E13) | minor |
| Controls without a name, or named by a placeholder only | E3 (D1 for fields) | major |
| Images without `alt` | E3 | major |
| No page title; no `lang` | A1; `uncovered` | major |
| With reduced motion, animations over 200 ms or endless | E12 | minor |

**The builder** runs `capture`, fixes what `summarize` reports, then captures again. `summarize`
exits 1 on any major failure, or on a screen or state that could not be captured. An app that
already has failures commits a copy of `measurements.json` as its baseline and passes it with
`--baseline`: then only a screen with more failures of a kind, or a weaker worst value, fails.

**The judge** gets the directory and the diff, nothing else: call `judgePrompt` with
`manifest.json` and the pull request description.

Limits:

- Chromium only. No screen reader is run, so announcements (E14) stay for the judge.
- Contrast is `unknown` for text and controls over images and gradients, and on checkboxes and
  radios the browser draws.
- Where a focus indicator's colours cannot be read from its style (the browser's default ring,
  a change that is not an outline, ring, border or fill, or a surface with an image or
  gradient), it is measured from two screenshots, with and without focus: the contrast that at
  least a fifth of the changed pixels reach. To take the second, the element is blurred and
  focused again, so its blur and focus handlers run. Something else moving in that area is
  counted as a change. It stays `unknown`, with the reason, when no pixel changes.
- A focus indicator drawn only on a child or a pseudo-element, with nothing changed in the
  element's own style, is reported as none.
- Covering is hit-tested: an overlay with `pointer-events: none`, or one drawn by an ancestor's
  pseudo-element, is not seen. A finding names what covers the element (`coveredBy`).
- Focus is walked in the default state only. Reduced motion is checked at 390 only, and sees
  CSS and Web Animations, not scripts that move things frame by frame.
- Content of iframes and shadow roots is not measured.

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
