#!/usr/bin/env bun
import { $ } from "bun"
import pkg from "../package.json"

// Local release wrapper (fork-only file): `bun run release [channel] [--skip-build]`.
//
// The version is read from package.json — the single source of truth. That
// field stays upstream-synced (their release pipeline rewrites it), so fork
// releases track the upstream version they were built from. For a fork-only
// re-release between upstream syncs, add a numeric revision (1.17.16-1, then
// 1.17.16-2 — the Nth fork build of that upstream release; installs follow
// the latest dist-tag, so the prerelease-sorts-below-base quirk is harmless)
// and let the next sync take upstream's value back.
//
// Channel is the npm dist-tag and defaults to `latest`; pass e.g. `beta` for
// pre-releases. `--skip-build` publishes an existing dist/ after verifying it
// was built with the same version (the build stamps the version into the
// binaries and manifests).
const skipBuild = process.argv.includes("--skip-build")
const args = process.argv.slice(2).filter((a) => a !== "--skip-build")
const version = pkg.version
const channel = args[0] ?? "latest"

if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
  console.error(`package.json version ${JSON.stringify(version)} is not a valid release version.`)
  process.exit(1)
}

console.log(`Releasing codev-code@${version} (dist-tag: ${channel}${skipBuild ? ", skipping build" : ""})`)

if (skipBuild) {
  const manifests = [...new Bun.Glob("*/package.json").scanSync({ cwd: `${import.meta.dirname}/../dist` })]
  const built = manifests.length
    ? ((await Bun.file(`${import.meta.dirname}/../dist/${manifests[0]}`).json()) as { version: string }).version
    : undefined
  if (built !== version) {
    console.error(
      built
        ? `dist/ was built for version ${built}, but package.json says ${version} — rerun without --skip-build.`
        : "No dist/ found — rerun without --skip-build.",
    )
    process.exit(1)
  }
}

// Fail fast on auth before a 15+ minute build. With 2FA-on-publish npm may
// still prompt per published package (13 of them); a granular token
// (`npm config set //registry.npmjs.org/:_authToken <token>`) avoids that.
if ((await $`npm whoami`.nothrow().quiet()).exitCode !== 0) {
  console.error("Not logged in to npm. Run `npm login` (or configure an auth token) first.")
  process.exit(1)
}

// publish.ts skips already-published versions, so a forgotten bump (or an
// unsynced upstream version) would otherwise "succeed" while publishing
// nothing. Catch it up front.
if ((await $`npm view codev-code@${version} version`.nothrow().quiet()).exitCode === 0) {
  console.error(`codev-code@${version} is already published — bump the version in packages/opencode/package.json.`)
  process.exit(1)
}

const env = { ...process.env, CODEV_VERSION: version, CODEV_CHANNEL: channel }
if (!skipBuild) await $`bun ${import.meta.dirname}/build.ts`.env(env)
await $`bun ${import.meta.dirname}/publish.ts`.env(env)

console.log(`\nReleased codev-code@${version} (dist-tag: ${channel})`)
console.log(`Verify: npm view codev-code@${version} && npm install -g codev-code && codev --version`)
