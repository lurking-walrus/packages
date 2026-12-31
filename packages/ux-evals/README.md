# @kornorg/ux-evals

Evaluate a page's UI and UX with an AI judge that did not build it. Code measures what code
can measure; a separate judge answers each written criterion with pass, fail, not applicable
or unknown, with evidence. It never gives a score.

**This is a first version.** The rubric and the prompt have not been calibrated: nobody has
measured how often the judge misses a defect or blocks a good page. Do not let it block a
merge on its own until that is done.

| Layer | What it does | In this package |
| --- | --- | --- |
| L0 static | Code guards over the source | not yet |
| L1 measured | Contrast, overflow, focus, target size in a browser | not yet |
| L2 picture diff | Screenshots before and after a change | not yet |
| L3 judge | A separate agent reads the evidence and the rubric | rubric, prompt, schema, checker |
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
| `@kornorg/ux-evals/testing` | your tests: is the evidence complete |
| `@kornorg/ux-evals/rubric.md` | the rubric to read |

## Using it by hand

The agent that runs the work (the orchestrator) does this today:

1. Takes screenshots of the route, at phone and desktop width, in light and dark, for each
   state. Saves the accessibility tree and what it measured.
2. Builds the prompt.

   ```ts
   import { judgePrompt } from "@kornorg/ux-evals";

   const evidence = {
   	route: "/dashboard",
   	pagePurpose: "See what needs attention today.",
   	statesRequired: ["filled"],
   	images: [
   		{ number: 1, state: "filled", viewport: "desktop", theme: "light", file: "1.png" },
   		{ number: 2, state: "filled", viewport: "phone", theme: "dark", file: "2.png" },
   	],
   	tree,
   	facts,
   };
   const { system, user } = judgePrompt(evidence);
   ```

3. Starts a fresh judge agent that did not write the code. It gets the prompt, the pictures
   and `resultSchema`, and nothing else: no code, no chat, no reasons from the builder.
4. Checks the answer. Any problem means the answer is not used.

   ```ts
   import { checkResult, summarize } from "@kornorg/ux-evals";

   const problems = checkResult(answer, {
   	route: evidence.route,
   	images: evidence.images,
   	tree: evidence.tree,
   	notCaptured: ["C1", "C2", "C3"], // there is no empty, loading or error state
   });
   const first = summarize([answer]);
   ```

5. While `overall` is `needs_votes`, asks two more fresh judges only about `needsVotes`
   (`criteria` in both calls above), not telling them the first verdict, then calls
   `summarize([first, second, third])`. A blocker or major failure counts if 2 of 3 say fail.
6. Sends the confirmed findings back to the builder.

For a journey, give a fresh agent with a browser `journeyPrompt({ goal, maxSteps })`, and check
its answer with `criteria: journeyCriteria`. Code, not the judge, decides J1 (the goal was
reached) and J2 (within the step limit); `summarize` does not include them.

## What the checker rejects

An unknown, missing, repeated or unasked criterion; a verdict outside the four; a failure
without an observation, the harm, what would pass, or a place; a picture that does not exist;
quoted text that is not in the tree; an unknown that does not say what is missing; a pass on
something the evidence does not show; and an `overall: "pass"` recorded while a blocker or
major criterion failed.

It cannot know whether the model stopped normally. If the answer was refused or cut off, treat
the review as not run, never as a pass.

## Upgrade and stop using it

A criterion ID keeps its meaning. Read the CHANGELOG before upgrading: a new criterion can
fail a page that passed. To stop, remove the dependency; it stores nothing.
