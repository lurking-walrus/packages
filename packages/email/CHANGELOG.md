# Changelog

All notable changes to `@kornorg/email` are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.2.1]

### Changed

- The support form's limit counts an IPv6 visitor by the /64 of the address, and an IPv4 address
  written as IPv6 as that IPv4 address. Nothing to change in an app. Counts kept for an IPv6
  address start again once.

## [0.2.0]

### Added

- The support handler's successful result has `emailed`: `true` when the email to the support
  inbox left, `false` when it failed or was suppressed. Before, both answered `{ ok: true }`.
  `ok` and the stored row are as before. Show a person "sent" only when `emailed` is true
  (README, "What to tell the person"). A test that expects exactly `{ ok: true }` needs
  `emailed` added.

## [0.1.1]

### Fixed

- Every export now also answers `require` (a `default` condition), so tools that load files that
  way, such as drizzle-kit and `tsx` in a CommonJS app, no longer fail with
  `ERR_PACKAGE_PATH_NOT_EXPORTED`.

## [0.1.0]

The first release: the email sender and support form of `typescript-template`, as a package.

### Added

- `createMailer`: SES v2 sending with a console or file transport for local development,
  startup checks that refuse a production server with no sender, header-injection checks and
  retries that can't send twice.
- A base template with escaped content and generated plain text.
- One-click unsubscribe with encrypted tokens, a signature-checked SES webhook, and a
  suppression list.
- The support form's schema, handler and spam checks. The app names the header that holds the
  visitor's address (`clientIp`, required).
- `./testing`: memory transport and stores, an SNS signer and `defineEmailSuite`.
