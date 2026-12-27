# Changelog

All notable changes to `@kornorg/legal` are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Each section is published as that version's
GitHub Release notes.

No release changes an app's legal wording: the package ships none.

## [0.1.0]

The first release.

### Added

- Cookie consent: `ConsentProvider`, `ConsentBanner`, `ConsentSettings`, `ConsentScript`,
  `ConsentGate` and `useConsent`; `readConsent` on the server. Optional categories are off
  until a choice, Global Privacy Control overrides a stored yes, and a choice can be changed
  or withdrawn. Choices made with an app's previous banner carry over.
- Terms versions: `needsTermsAcceptance`, `TermsDialog`, `useTermsAgreement`, and
  `createTermsStore` on the `user` columns `@kornorg/auth` checks, with an optional history
  table.
- `DisclosureNotice`, `LegalLinks`, `LegalPage` and `styles.css`.
- `defineLegalConfig` and `checkLegalConfig`.
- `kornorg-legal audit`: third-party services in use that the privacy page does not name.
- `./testing` (Vitest) and `./testing/browser` (Playwright).
