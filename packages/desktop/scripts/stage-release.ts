#!/usr/bin/env bun
// Lays a packaged build out the way the update bucket expects it.
// Usage: bun scripts/stage-release.ts [--dist dist] [--out dist/release]
//
// electron-builder names every artifact in latest*.yml by bare filename, which
// resolves against the feed's base URL — so out of the box a release can only
// live at that base, and each one overwrites the last. Prefixing those names
// with the version puts the artifacts in a per-version folder while the
// manifest stays at the base URL, which is the one path an installed build
// ever reads (its app-update.yml is baked at package time and nothing calls
// setFeedURL). electron-updater resolves the prefixed name with
// `new URL(name, base)`, so no client change is needed.
//
// Each release is also mirrored to a stable prefix, so a download link can be
// written down once and keep working. That is for humans only: the manifests
// name <version>/ and an installed build never resolves anything else.
//
// Produces, for base https://…/codev:
//   <out>/latest-mac.yml            -> …/codev/latest-mac.yml
//   <out>/<version>/<artifacts>     -> …/codev/<version>/…
//                                   -> …/codev/latest/…   (copied in-bucket)
import { $ } from "bun"
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"

// A folder named "latest" beside the latest*.yml files. Confusable on a
// listing, but it is the name a download link is expected to have.
const STABLE_PREFIX = "latest"

const distDir = argValue("--dist") ?? join(import.meta.dir, "..", "dist")
const outDir = argValue("--out") ?? join(distDir, "release")

const manifests = (await readdir(distDir)).filter((name) => /^latest(-\w+)*\.yml$/.test(name))
if (!manifests.length) {
  console.error(`no latest*.yml in ${distDir}`)
  console.error("update manifests are only written for beta/prod builds: CODEV_CHANNEL=prod bun run package:mac")
  process.exit(1)
}

for (const manifest of manifests) {
  const original = await readFile(join(distDir, manifest), "utf8")
  const version = /^version:\s*(\S+)\s*$/m.exec(original)?.[1]
  if (!version) {
    console.error(`${manifest} has no version line`)
    process.exit(1)
  }

  // Only the lines that name a file. Rewriting is idempotent so a second run
  // over an already-staged manifest is a no-op rather than a double prefix.
  const named: string[] = []
  const staged = original
    .split("\n")
    .map((line) => {
      const match = /^(\s*-?\s*(?:url|path):\s*)(\S+)\s*$/.exec(line)
      if (!match) return line
      const [, prefix, name] = match
      if (name!.startsWith(`${version}/`)) return line
      named.push(name!)
      return `${prefix}${version}/${name}`
    })
    .join("\n")
  // A format change upstream must fail here rather than quietly publish a
  // manifest whose files resolve to the wrong place.
  if (!named.length) {
    console.error(`${manifest}: no url/path entries were rewritten; check the electron-builder output format`)
    process.exit(1)
  }

  await mkdir(join(outDir, version), { recursive: true })
  await writeFile(join(outDir, manifest), staged)

  // Blockmaps are not listed in the manifest — electron-updater derives their
  // URL from the artifact's — so they have to travel with it or every update
  // silently falls back to a full download.
  for (const name of [...new Set(named)]) {
    for (const file of [name, `${name}.blockmap`]) {
      const source = join(distDir, file)
      if (!(await stat(source).catch(() => null))?.isFile()) {
        if (file.endsWith(".blockmap")) continue
        console.error(`${manifest} names ${file}, which is not in ${distDir}`)
        process.exit(1)
      }
      await copyFile(source, join(outDir, version, file))
    }
  }
  console.log(`${manifest}: ${[...new Set(named)].length} artifact(s) staged under ${version}/`)
}

console.log(`\nstaged in ${outDir}`)
const target = process.env.CODEV_UPDATE_TARGET
const upload = (from: string, to: string) =>
  target
    ? $`mc cp ${from} ${target}/${to}`
    : Promise.resolve(console.log(`  mc cp ${from} <alias>/<bucket>/codev/${to}`))

// Both sides are already in the bucket, so mc issues a server-side copy and no
// bytes travel through here — the mirror costs storage, not another upload.
const mirror = (from: string, to: string) =>
  target
    ? $`mc cp ${target}/${from} ${target}/${to}`
    : Promise.resolve(console.log(`  mc cp <alias>/<bucket>/codev/${from} <alias>/<bucket>/codev/${to}`))

// Every manifest of a release carries the same version, and the loop below
// uploads a version folder whole — so without deduping, four channel files mean
// uploading every artifact four times.
const versions = new Set<string>()
for (const manifest of manifests)
  versions.add(/^version:\s*(\S+)\s*$/m.exec(await readFile(join(outDir, manifest), "utf8"))![1]!)

if (!target) console.log("\nCODEV_UPDATE_TARGET is unset; run these where the storage credentials live:")
// Artifacts first, manifests last: a client that reads the manifest must find
// every file it names already in place.
for (const version of versions)
  for (const file of await readdir(join(outDir, version)))
    await upload(join(outDir, version, file), `${version}/${file}`)

// Then the stable prefix. Nothing reads it — the manifests name <version>/ and
// that is all an installed build ever resolves — it exists so a download link
// can be written down once, in the docs or an email, and keep working.
// Blockmaps are left out: they only mean anything beside the artifact a
// manifest names, which is the versioned copy.
for (const version of versions)
  for (const file of await readdir(join(outDir, version)))
    if (!file.endsWith(".blockmap")) await mirror(`${version}/${file}`, `${STABLE_PREFIX}/${file}`)

for (const manifest of manifests) await upload(join(outDir, manifest), manifest)

function argValue(flag: string) {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? process.argv[index + 1] : undefined
}
