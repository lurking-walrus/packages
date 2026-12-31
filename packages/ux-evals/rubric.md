# Rubric v1

Generated from `src/rubric.ts` by `pnpm rubric:md`. Do not edit by hand.

Not calibrated yet. Each line is a yes/no question. Yes means pass. Rule numbers are those of the UI standard in `@kornorg/design-system`. WCAG numbers are WCAG 2.2; none means a rule of our own.

## Severity

- **blocker**: Data loss, a task cannot be completed, or content is unreadable.
- **major**: In ordinary use a user is blocked from, or likely to miss, something they need; or a WCAG 2.2 level AA (or A) requirement fails.
- **minor**: Everything else, including edge cases.

The verdict is `fail` if any `new` problem is a blocker or major. `existing` problems never fail a change.

## A. Purpose and hierarchy

| ID | Question | Lowest severity | Evidence |
| --- | --- | --- | --- |
| A1 | Does a visible heading or title say what this screen is? | any | shots, tree |
| A2 | Where there is a main task, does exactly one action stand out as primary in each view or dialog? | any | shots |
| A3 | Is the main content or action visible without scrolling at 1280 wide? | any | desktop |
| A4 | Can you see where you are: an active menu item, breadcrumb or back link? (not_applicable on single-page flows) | any | shots, tree |
| A5 | Are related items grouped, with more space between groups than inside them? | any | shots |

## B. Consistency

| ID | Question | Lowest severity | Evidence |
| --- | --- | --- | --- |
| B1 | Do buttons with the same role look the same (variant, shape, height, colour)? | any | shots |
| B2 | Do inputs, cards, tables and badges look like the library's components in this product's theme? | any | shots, diff |
| B3 | Do edges of stacked or side-by-side blocks line up? | any | shots |
| B4 | Is there one font family, with heading levels that step down in size? | any | shots, tree |
| B5 | Do icons share one style, and does each match its meaning? | any | shots |
| B6 | Is the same thing called by the same name everywhere, in sentence case? | any | shots, tree |

## C. States

| ID | Question | Lowest severity | Evidence |
| --- | --- | --- | --- |
| C1 | Empty state: does it say what will appear here, and offer a next step? | any | empty |
| C2 | Loading state: is there a sign of work that keeps the page layout? | any | loading |
| C3 | Error state: does it say in plain words what went wrong and what to do, and stay on the page? | any | error |
| C4 | Is the screen free of raw errors, stack traces, `undefined`, `null`, `NaN` and placeholder text? | any | shots, tree |
| C5 | Does a completed action get a visible confirmation, and does a button that starts slow work show progress and refuse a second press? | any | shots, diff |
| C6 | Do disabled controls look disabled, with the reason visible or nearby? | any | shots, tree |

## D. Forms and risky actions

| ID | Question | Lowest severity | Evidence |
| --- | --- | --- | --- |
| D1 | Does every field have a visible label that is not only a placeholder? | major | shots, tree |
| D2 | Is each field error text with an icon, beside its field, saying how to fix it? | any | invalid, tree |
| D3 | Does a destructive action look different from the primary one, and ask for confirmation or offer undo? | any | shots, diff |
| D4 | Does each button say what it does ("Save changes", not "OK" or "Submit")? | any | shots, tree |

## E. Readability and access

| ID | Question | Lowest severity | Evidence |
| --- | --- | --- | --- |
| E1 | Is all content readable at 390 and 1280 wide, with nothing cut off, overlapped or hidden and no sideways scroll? Measure: Page scrollWidth against clientWidth at 390 wide. Report the numbers. | any | phone, desktop |
| E2 | Is state and meaning never shown by colour alone? | major | shots |
| E3 | Do controls have names, and do link and button names make sense read alone? | major | tree |
| E4 | Does the reading order in the tree match the visual order? | major | shots, tree |
| E5 | Is the wording plain, without internal terms, codes or IDs that a user would not know? | any | shots |
| E6 | Is text on page and card surfaces at least 4.5:1 (3:1 for large text), in light and dark? Measure: Contrast ratio of the weakest text in each theme. Report the numbers. | major | light, dark |
| E7 | Is text on coloured fills (buttons, badges, banners, selected and hovered items) at least 4.5:1 (3:1 for large text), in light and dark? Measure: Contrast ratio of text against its fill in each theme. Report the numbers. | major | light, dark |
| E8 | Are control boundaries, and icons and marks that carry meaning, at least 3:1 against what is next to them? Measure: Contrast ratio of the weakest border or graphic in each theme. Report the numbers. | major | light, dark |
| E9 | Is the focus indicator visible on every focused control, at least 3:1, in every state, and not hidden behind other content? Measure: Contrast ratio of the focus indicator against adjacent colours. Report the numbers. | major | focused |
| E10 | Can every control be reached and used by keyboard, in an order that matches the screen, without getting stuck? | major | tree, diff, focused |
| E11 | Is every pointer target at least 24 by 24 CSS px, or within a WCAG spacing or inline exception? Measure: Width and height in CSS px of the smallest target. Report the numbers. | major | phone |
| E12 | With reduced motion requested, does nothing slide, zoom, spin or pulse, and do transitions stay at 200 ms or less? Measure: Read the supplied measurement or the motion classes in the diff. | any | diff |
| E13 | Do dialogs, sheets and menus fit a 390 wide screen, with their title and actions reachable? | any | phone |
| E14 | Are toasts, status messages and errors announced to assistive technology without moving focus? | major | tree, diff |

## F. Variants

| ID | Question | Lowest severity | Evidence |
| --- | --- | --- | --- |
| F1 | At 390 wide, is the content rearranged for the width, not just shrunk or squeezed? | any | phone |
| F2 | At 390 wide, can you still reach every main action seen at 1280? | any | phone, desktop, tree |
| F3 | In dark mode, does every panel, image, icon and border fit the dark theme? | any | dark |
| F4 | Does each visual change match the stated intent, with nothing else changed? (not_applicable when nothing existing changed) | any | before, diff |

## H. Look and feel

| ID | Question | Lowest severity | Evidence |
| --- | --- | --- | --- |
| H1 | Does the changed screen look finished and at home in the product? Pass: what matters most is noticed first; spacing has the same rhythm as neighbouring screens; new or changed parts have the same weight, density and style as what is around them; nothing looks broken. Fail: you name the element, which of these four it breaks, and the neighbour or screen you compared it with. A preference of yours is not a fail. | any | shots |

## Mapping

| ID | UI standard rules | WCAG 2.2 |
| --- | --- | --- |
| A1 | 1.9 | 2.4.2 |
| A2 | 1.10 | none |
| A3 | 1.11 | none |
| A4 | 1.8 | none |
| A5 | 1.12 | none |
| B1 | 3.5 | none |
| B2 | 2.1, 3.6 | none |
| B3 | 1.13 | none |
| B4 | 3.4 | none |
| B5 | 3.7 | none |
| B6 | 3.8, 8.1 | 3.2.4 |
| C1 | 5.3 | none |
| C2 | 5.1 | none |
| C3 | 5.2, 5.11, 8.3 | none |
| C4 | 5.4, 8.4 | none |
| C5 | 5.6, 5.7 | none |
| C6 | 5.9 | none |
| D1 | 6.1 | 3.3.2 |
| D2 | 6.2, 6.3 | 3.3.1, 3.3.3 |
| D3 | 5.10, 6.7 | 3.3.4 |
| D4 | 6.8 | none |
| E1 | 1.1, 1.2, 1.5, 3.2 | 1.4.4, 1.4.10, 1.4.12 |
| E2 | 2.6, 6.4 | 1.4.1 |
| E3 | 4.7, 4.8 | 2.4.4, 4.1.2 |
| E4 | 4.6 | 1.3.2 |
| E5 | 8.2 | none |
| E6 | 2.2 | 1.4.3 |
| E7 | 2.2, 2.8 | 1.4.3 |
| E8 | 2.3, 2.4 | 1.4.11 |
| E9 | 2.5, 4.1, 4.2, 4.3 | 1.4.11, 2.4.7, 2.4.11 |
| E10 | 4.4, 4.5, 4.6, 4.11 | 2.1.1, 2.1.2, 2.4.3 |
| E11 | 4.9, 4.10 | 2.5.8 |
| E12 | 7.1, 7.2 | none |
| E13 | 1.1 | 1.4.10 |
| E14 | 5.8 | 4.1.3 |
| F1 | 1.3 | none |
| F2 | 1.4 | none |
| F3 | 2.7 | none |
| F4 | 9.2 | none |
| H1 | 1.12, 3.9 | none |
