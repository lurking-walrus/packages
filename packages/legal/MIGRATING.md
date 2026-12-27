# Moving from the copied code

For an app made from the template, with its own `cookie-banner.tsx`, `site-footer.tsx`,
`ai-disclosure-notice.tsx`, `(legal)/layout.tsx` and `content/legal/config.ts`.

**Keep your words.** Move each sentence and label across unchanged, and do not bump
`LEGAL_VERSION` for this change. The pages under `(legal)/` stay as they are.

## 1. Install

```bash
pnpm add --save-exact @kornorg/legal
```

## 2. Config

Wrap the existing object in `defineLegalConfig()`. Values, and where `LEGAL_VERSION` lives,
stay as they are.

## 3. Carry over choices already made

Open your `cookie-banner.tsx` and find what it stores.

| Your copy stores | Put in `consentConfig.legacy` |
| --- | --- |
| `localStorage` key set to `"1"` on dismiss (the template uses `cookie-notice-dismissed`; some apps renamed it) | `noticeKeys: ["<your key>"]` |
| Its own yes/no cookie | `choiceCookies: [{ name: "<cookie>", category: "analytics", granted: "<yes>", denied: "<no>" }]` |

- A dismissed notice is **not** consent. If you add an optional category at the same time,
  people who dismissed the notice are asked, once.
- An old yes or no keeps working, in the browser and in `readConsent`, until the person
  changes it; the new cookie then replaces it. Legacy choices count as `version` 1.
- Global Privacy Control now overrides an old yes. Set `honorGpc: false` only for a category
  that is not sale or sharing of data, and decide that deliberately.
- Replace any code that reads the old cookie by name with `hasConsent()`.
- Keep the legacy settings for at least as long as the old cookie or key can matter.

## 4. Replace the components

| Delete | Use |
| --- | --- |
| `components/cookie-banner.tsx` | `ConsentProvider` + `ConsentBanner` in the layout |
| `components/ai-disclosure-notice.tsx` | `DisclosureNotice` (keep a small wrapper holding your sentence) |
| the link list in `components/site-footer.tsx` | `LegalLinks` (keep the footer around it) |
| the frame in `app/(legal)/layout.tsx` | `LegalPage` |

Import `@kornorg/legal/styles.css` after the theme. An app's own `.legal-prose` rules still
win; delete them only if the package's look is what you want. A banner that sat at the top
uses `position="top"`. A banner hidden for signed-in people uses `hidden={signedIn}`.

## 5. Terms acceptance (only if you re-prompt existing users)

The columns are the ones you already have. Replace your own "needs acceptance" and "record
acceptance" functions with `createTermsStore()`, and your dialog with `TermsDialog`. One
difference: a user object without `legalAcceptedVersion` now counts as **not** accepted.
The history table is optional and needs a migration.

## 6. Check

```bash
pnpm kornorg-legal audit
pnpm test
```

Add the two tests from the README. Expect the audit to find providers your privacy page does
not name. Changing that page is a legal wording change for the owner to approve, so do it
separately; until then pass `audit: false` or `ignore` with a comment linking the issue.

Then, in a browser with the old key or cookie set, confirm the banner does not come back.

## Rolling back

Revert the change. The package leaves old `localStorage` keys in place. Someone who answered
after the move is asked again by the old banner (nothing optional is turned on meanwhile).
