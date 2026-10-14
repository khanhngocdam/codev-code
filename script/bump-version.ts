#!/usr/bin/env bun
import { $ } from "bun"

// Fork-only helper: `bun bump [version]` — the fork-only re-release step from
// README "Bumping the version". Rewrites every manifest carrying the shared
// workspace version, then regenerates bun.lock (which records workspace versions).
//
// packages/opencode/package.json is the single source of truth: it is what releases
// publish and what an upstream sync rewrites. Manifests on an independent version
// (packages/codev-gateway) never match the current value, so they are skipped
// without needing a hardcoded exclude list.
//
// With no argument this increments the numeric revision suffix, which is the only
// bump the fork makes by hand (1.17.18 → 1.17.18-1 → 1.17.18-2). An upstream sync
// brings its own version and must not be bumped here.

const root = `${import.meta.dirname}/..`
const current = (await Bun.file(`${root}/packages/opencode/package.json`).text()).match(/"version": "([^"]+)"/)?.[1]

if (!current) {
  console.error(`packages/opencode/package.json has no "version" field — nothing to bump from.`)
  process.exit(1)
}

// Matches release.ts's release-version check, so anything this writes is publishable.
const VALID = /^\d+\.\d+\.\d+(-[\w.]+)?$/

const next = process.argv[2] ?? nextRevision(current)

if (!next) {
  console.error(
    `Cannot auto-increment ${JSON.stringify(current)}: it has no numeric revision suffix.\n` +
      `Pass the target explicitly, e.g. \`bun bump ${current.split("-")[0]}-1\`.`,
  )
  process.exit(1)
}

if (!VALID.test(next)) {
  console.error(`${JSON.stringify(next)} is not a valid version. Expected e.g. 1.17.18 or 1.17.18-3.`)
  process.exit(1)
}

if (next === current) {
  console.error(`Already at ${current} — nothing to do.`)
  process.exit(1)
}

const needle = `"version": "${current}"`
const files = (await $`git ls-files ${"*package.json"}`.cwd(root).text()).trim().split("\n")
const bumped = (
  await Promise.all(
    files.map(async (file) => {
      const text = await Bun.file(`${root}/${file}`).text()
      if (!text.includes(needle)) return undefined
      await Bun.write(`${root}/${file}`, text.replaceAll(needle, `"version": "${next}"`))
      return file
    }),
  )
).filter((file) => file !== undefined)

if (!bumped.length) {
  console.error(`No manifest carries ${needle}. Is packages/opencode/package.json out of lockstep?`)
  process.exit(1)
}

console.log(`Bumped ${current} → ${next} across ${bumped.length} manifests:`)
for (const file of bumped) console.log(`  ${file}`)

// bun.lock records workspace versions, so it must be regenerated in the same commit.
console.log("\nRegenerating bun.lock…")
await $`bun install`.cwd(root)

const leftover = (await $`git grep -l ${needle}`.cwd(root).nothrow().text()).trim()
if (leftover) {
  console.error(`\nStill on ${current} after the bump:\n${leftover}`)
  process.exit(1)
}

console.log(`\nNow at ${next}. Commit the manifests and bun.lock together:`)
console.log(`  git commit -am ${JSON.stringify(`chore: bump version to ${next}`)}`)

// 1.17.18 → 1.17.18-1, 1.17.18-2 → 1.17.18-3. Undefined when the current version
// carries a non-numeric prerelease (an upstream beta), which needs an explicit target.
function nextRevision(version: string) {
  const match = version.match(/^(\d+\.\d+\.\d+)(?:-(\d+))?$/)
  if (!match) return undefined
  return `${match[1]}-${Number(match[2] ?? 0) + 1}`
}
