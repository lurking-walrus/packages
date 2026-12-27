# Using these packages in an app

The goal: a release here reaches each app as its own pull request, and merges only when that
app's tests pass.

## 1. Pin the exact version

```bash
pnpm add --save-exact @kornorg/billing
```

No `^` or `~`. If the app sets pnpm's `minimumReleaseAge`, add `@kornorg/*` to
`minimumReleaseAgeExclude`.

## 2. Dependabot: one pull request per package, without delay

In the app's `.github/dependabot.yml`, on the `npm` entry:

```yaml
    schedule:
      interval: "daily"
    open-pull-requests-limit: 10
    cooldown:
      # Dependabot otherwise waits 3 days after any release.
      exclude:
        - "@kornorg/*"
    groups:
      all-dependencies:
        patterns:
          - "*"
        # Each of ours arrives alone, so one failing test names the package.
        exclude-patterns:
          - "@kornorg/*"
```

Add the `exclude-patterns` to every group that would otherwise match. Merge these keys into the
entry the app already has; a second `npm` entry for the same directory is refused.

## 3. Gate it on the app's own tests

- Call each package's `./testing` kit from the app's test suite, so an update that breaks the
  wiring fails there.
- Make the job that runs those tests a required check on `main`.
- Merge through `lurking-walrus/gh-automation`'s `dependabot-auto-merge.yml`, which waits for
  the required checks. It merges majors too unless `merge-majors: false`.

Versions below `1.0.0` can break in a minor release, so the test kit is the gate. Read the
CHANGELOG in the pull request; a schema change also needs a migration in the app.
