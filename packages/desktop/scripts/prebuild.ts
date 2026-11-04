#!/usr/bin/env bun
import { $ } from "bun"

import { resolveChannel } from "./utils"

// Same channel pin as predev.ts: the node-sidecar build bakes Script.channel,
// which otherwise falls back to `git branch --show-current` and gives every
// branch its own session database. CI's explicit value passes through.
process.env.CODEV_CHANNEL ??= "dev"

const channel = resolveChannel()
await $`bun ./scripts/copy-icons.ts ${channel}`
await $`bun ./scripts/copy-metainfo.ts ${channel}`

// bun installs optionalDependencies for the host CPU only, so on an x64 host
// the win32-arm64 node-pty and @parcel/watcher prebuilds never reach
// node_modules and electron-builder packages an --arm64 installer whose
// terminal backend cannot load: both wrappers pick their platform package from
// process.arch at run time. Installing every CPU's optional packages for the
// host OS is additive (the host's own stay put) and leaves the lockfile as it
// is. Same story for darwin-x64 on Apple Silicon, which --universal needs.
//
// --ignore-scripts: the root install already ran trusted install scripts; a
// second pass only needs other-arch optional packages (prebuilt). Re-running
// tree-sitter-powershell's script on Windows CI fails looking for node-gyp
// under node_modules/ after setup-bun's --linker hoisted layout.
// --linker hoisted on win32 keeps that second pass on the same linker the
// action used, so bun does not reshuffle the tree mid-build.
// `--cpu=*` must go through ${} — a bare * is glob-expanded by Bun's shell
// ("bun: no matches found: --cpu=*") on Linux/macOS.
await $`cd ../.. && bun install ${"--cpu=*"} ${"--ignore-scripts"} ${process.platform === "win32" ? "--linker=hoisted" : []}`

await $`cd ../opencode && bun script/build-node.ts`

// The sandbox vz backend needs the codev-vmm helper shipped as a mac
// extraResource. Universal so one binary serves --arm64, --x64, and
// --universal packaging — @electron/universal copies an already-fat Mach-O
// through without tripping its identical-file check.
if (process.platform === "darwin") await $`cd ../codev-sandbox && bun script/build-vzhelper.ts --universal`
