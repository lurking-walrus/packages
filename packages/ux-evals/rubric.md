# Rubric v0

Generated from `src/rubric.ts` by `pnpm rubric:md`. Do not edit by hand.

A first version, not calibrated yet. Each line is a yes/no question. Yes means pass.

Sources: N1 to N10 are Nielsen's heuristics, WCAG is WCAG 2.2, DS is the design system.

## A. Purpose and hierarchy

| ID | Question | Severity | Evidence | Decided by | Source |
| --- | --- | --- | --- | --- | --- |
| A1 | Does a visible heading or title say what this page is? | major | pictures, tree | judge | N1 |
| A2 | If the page has a main task, does exactly one action stand out as primary in each view or dialog? | major | pictures | judge | N8, DS |
| A3 | Is the main content or action visible without scrolling at desktop size? | minor | pictures | judge | N8 |
| A4 | Can you see where you are: an active menu item, breadcrumb or back link? (n/a on single-page flows) | major | pictures, tree | judge | N1, N3 |
| A5 | Are related items grouped, with more space between groups than inside them? | minor | pictures | judge | N8 |

## B. Consistency with the design system

| ID | Question | Severity | Evidence | Decided by | Source |
| --- | --- | --- | --- | --- | --- |
| B1 | Do buttons with the same role look the same on the page (shape, height, color)? | major | pictures | judge | N4, DS |
| B2 | Do inputs, cards, tables and badges match the design-system reference picture? | major | pictures | judge | DS |
| B3 | Do edges of stacked or side-by-side blocks line up? | minor | pictures | judge | DS |
| B4 | Is there one font family, with heading levels that step down in size? | minor | pictures, tree | judge | DS |
| B5 | Do icons share one style, and does each match its meaning? | minor | pictures | judge | N4 |
| B6 | Is the same thing called by the same name throughout the page? | minor | pictures, tree | judge | N4 |

## C. States

Use only the states in the evidence. If a required state is missing, answer `unknown` and name it.

| ID | Question | Severity | Evidence | Decided by | Source |
| --- | --- | --- | --- | --- | --- |
| C1 | Empty state: does it say what will appear here, and offer a next step? | major | pictures | judge | N1 |
| C2 | Loading state: is there a visible sign of work that keeps the page layout? | major | pictures | judge | N1 |
| C3 | Error state: does it say in plain words what went wrong and what to do? | major | pictures | judge | N9 |
| C4 | Is the page free of raw errors, stack traces, `undefined`, `null`, `NaN` and placeholder text? | blocker | pictures, tree | judge | N2, N9 |
| C5 | After a completed action, does the page confirm it? | major | pictures, tree | judge | N1 |
| C6 | Do disabled controls look disabled, with the reason visible or nearby? | minor | pictures, tree | judge | N5 |

## D. Forms and risky actions

| ID | Question | Severity | Evidence | Decided by | Source |
| --- | --- | --- | --- | --- | --- |
| D1 | Does every field have a visible label that is not only a placeholder? | major | pictures, tree | judge | WCAG 3.3.2 |
| D2 | Do field errors sit beside their field and say how to fix it? | major | pictures, tree | judge | WCAG 3.3.1, 3.3.3 |
| D3 | Does a destructive action look different from the primary one, and ask for confirmation or offer undo? | blocker | pictures, tree | judge | N3, N5 |
| D4 | Does each button say what it does ("Save changes", not "OK" or "Submit")? | minor | pictures, tree | judge | N2 |

## E. Readability and access

Contrast, target size, focus and overflow are measured in L1. Do not judge them here.

| ID | Question | Severity | Evidence | Decided by | Source |
| --- | --- | --- | --- | --- | --- |
| E1 | Is all text readable, with none cut off, overlapped or hidden in any variant? | blocker | pictures | judge | N8 |
| E2 | Is meaning never carried by color alone? | major | pictures | judge | WCAG 1.4.1 |
| E3 | Do link and button names make sense when read alone in the tree? | major | tree | judge | WCAG 2.4.4 |
| E4 | Does the reading order in the tree match the visual order? | major | pictures, tree | judge | WCAG 1.3.2 |
| E5 | Is the wording plain, without internal terms, codes or IDs that a user would not know? | major | pictures | judge | N2 |

## F. Variants

| ID | Question | Severity | Evidence | Decided by | Source |
| --- | --- | --- | --- | --- | --- |
| F1 | Phone: is the content rearranged for the width, not just shrunk or squeezed? | major | pictures | judge | DS |
| F2 | Phone: can you still reach every main action seen on desktop? | blocker | pictures, tree | judge | N7 |
| F3 | Dark: does every panel, image, icon and border fit the dark theme? | major | pictures | judge | DS |
| F4 | Does each visual change match the stated intent, with nothing else changed? (only with a diff) | major | pictures | judge | process |

## G. Taste: comment only, never blocks

| ID | Question | Severity | Evidence | Decided by | Source |
| --- | --- | --- | --- | --- | --- |
| G1 | Does the page look closer to the owner's "good" examples than to the "bad" ones? | comment | pictures | judge |  |
| G2 | Is there at least one deliberate choice that makes this product recognizable? | comment | pictures | judge |  |

## J. Journeys: from the live run

---

| ID | Question | Severity | Evidence | Decided by | Source |
| --- | --- | --- | --- | --- | --- |
| J1 | Was the goal reached? (decided by code) | blocker | journey | code |  |
| J2 | Was it reached within the step limit? (decided by code) | major | journey | code |  |
| J3 | Was the next step always visible, with no guessing or typed URLs? | major | journey | judge |  |
| J4 | Did every action give visible feedback? | major | journey | judge |  |
| J5 | Could you go back or cancel at each step without losing work? | major | journey | judge |  |
| J6 | Was every request for information needed at that point? | minor | journey | judge |  |
