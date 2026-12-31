# Lurking Walrus packages

The small shared npm packages of Lurking Walrus apps, in one repository, each versioned and
released on its own.

| Package | What it is |
| --- | --- |
| `@kornorg/billing` | Stripe subscription billing |
| `@kornorg/email` | Sending email and the support form |
| `@kornorg/app-tools` | Database, setup and migration tooling |
| `@kornorg/legal` | Consent and legal page parts |
| `@kornorg/operations` | The operation registry: define an action once |
| `@kornorg/ux-evals` | UI/UX evaluation: rubric, judge prompt and result checkers |

`@kornorg/auth`, `@kornorg/design-system` and the CLI kit have their own repositories.
They are libraries, not services: each runs inside an app, on the app's own database.
Each package's README says how to install, wire up, upgrade and stop using it.

## Using a package in an app

[docs/CONSUMING.md](docs/CONSUMING.md): exact pins, and Dependabot pull requests that merge
only when the app's own tests pass.

## Changing a package

1. Change `packages/<name>/`, bump its `version` and add a `## [<version>]` section to its
   `CHANGELOG.md`. `Version bump` fails a pull request that ships a change without both,
   or sets a version that is not higher than every one on npm.
2. Merge. CI publishes to npm with provenance, checks the version installs, then tags
   `<name>@<version>` and creates the Release. There is no publish command to run.

```bash
pnpm install
pnpm check          # Biome
pnpm build          # every package
pnpm typecheck      # after a build
pnpm test           # every package, and the repository's own scripts
pnpm boundaries     # no package imports an app's code
pnpm check:packages # manifests, publint, are-the-types-wrong (after a build)
pnpm release:plan   # what a merge of this tree would publish
```

## Releases

| Step | Where |
| --- | --- |
| Decide per package, prepare the notes | `release.yml` job `plan`, no install |
| Build, test, pack | job `build`, nothing to publish or write with |
| Publish by npm trusted publishing (no token) | job `publish`, environment `npm`, `id-token` only |
| Install from npm and verify provenance and signatures | job `verify` |
| Tag and GitHub Release, for what verified | job `release`, `contents: write` |

One package failing does not stop the others; the run ends red and names it. Running the
workflow again is safe: published versions are skipped, and a missing tag or Release is made.
It also runs daily for that reason. The decisions are in `scripts/lib/`, with tests.

A new package name needs one command from the owner, once:
[docs/FIRST-PUBLISH.md](docs/FIRST-PUBLISH.md). Adding one:
[docs/ADDING-A-PACKAGE.md](docs/ADDING-A-PACKAGE.md).

## License

[Apache-2.0](LICENSE)
