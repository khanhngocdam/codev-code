# CoDev Code

CoDev Code is a fork of [OpenCode](https://github.com/anomalyco/opencode) that tracks upstream while carrying a set of specific changes. Read [DIVERGENCES.md](DIVERGENCES.md) before editing any upstream file — it defines where changes are allowed to live.

## Bumping the version

All workspace packages share one version — the one releases publish — kept in lockstep (`packages/codev-gateway` is fork-only and versions independently). There are only two ways it changes:

- **Upstream sync** — the version comes from upstream; never pick one yourself. The sync restores the plain upstream value (e.g. `1.17.18-2` → `1.17.19`). Its [procedure](DIVERGENCES.md#syncing-with-upstream) drops the fork's suffix with the same script on the way, so upstream's version applies cleanly.
- **Fork-only re-release between syncs** — append or increment a numeric revision suffix: `1.17.18` → `1.17.18-1` → `1.17.18-2` (the Nth fork build of that upstream release). Semver sorts the suffixed form below the bare `1.17.18`, but installs follow the `latest` dist-tag, so that quirk is harmless.

For a fork-only bump, run the script — it rewrites every manifest in lockstep, regenerates `bun.lock`, and verifies nothing was missed:

```sh
bun bump              # increment the revision suffix (1.17.18-2 → 1.17.18-3)
bun bump 1.17.18-5    # or set the revision explicitly
```

It refuses if the target is invalid or unchanged, and won't guess when the current version has a non-numeric prerelease — pass the target explicitly there.

`bun.lock` records workspace versions, so the script regenerates it as part of the bump. Never edit it by hand.

Then commit everything in one PR (`chore: bump version to NEW`) — the `package.json` changes and `bun.lock` belong together. No `DIVERGENCES.md` entry is needed: the `version` field is already documented as deferring to upstream on sync. After merge, publish with `bun release` (see below).

## Publishing to npm

Releases publish the unscoped — therefore **public** — [`codev-code`](https://www.npmjs.com/package/codev-code) package plus one `codev-code-<platform>-<arch>` binary package per platform.

```sh
npm login                # once per machine
bun release              # builds all platforms, then publishes
```

Variants:

```sh
bun release beta            # publish under the `beta` dist-tag instead of `latest`
bun release --skip-build    # reuse an existing dist/ (must match the package.json version)
```

Notes:

- With 2FA-on-publish, npm may prompt once per package (13 of them). A granular automation token avoids that: `npm config set //registry.npmjs.org/:_authToken <token>`.
- The wrapper refuses to run when the version is already on npm — for a fork-only re-release, bump the revision suffix first (see [Bumping the version](#bumping-the-version) above).
- Verify after publishing: `npm view codev-code` and `npm i -g codev-code && codev --version`.

### Publishing from CI

The `release` workflow (GitHub → Actions → release → Run workflow) runs the same `bun run release [channel]` on a GitHub runner, and for the `latest` channel it also creates the `v<version>` GitHub release with the platform binaries attached (`codev-<platform>-<arch>.tar.gz`/`.zip`) — the install docs and the updater's GitHub fallback point at those releases. It needs an `NPM_TOKEN` repository secret: a granular npm automation token with read/write access to the `codev-code` packages.

## Syncing and divergences

The upstream sync procedure and the divergence policy live in [DIVERGENCES.md](DIVERGENCES.md).

## Development

```sh
bun install
bun dev          # run the CLI from source
bun dev:desktop  # run the Electron desktop app from source
bun typecheck    # all packages, via turbo
cd packages/opencode && bun test   # tests must run from a package dir, never the repo root
```
