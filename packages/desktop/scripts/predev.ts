import { $ } from "bun"
// Electron 42 dropped the postinstall hook that downloaded the platform binary and exposes
// it as the `install-electron` bin instead, so `bun install` alone leaves node_modules/electron
// without a dist/ and `electron-vite dev` dies with "Error: Electron uninstall". The installer
// exits immediately once the binary matches package.json, so this is a no-op after the first run.
await $`bun run install-electron`

// The node-sidecar build below bakes Script.channel into the server bundle,
// and with CODEV_CHANNEL unset packages/script falls back to
// `git branch --show-current`. The channel suffixes the session database
// (core database.ts: opencode-<channel>.db), so every branch's dev runs landed
// in a fresh DB and the previous branch's sessions seemed to vanish. Pin local
// dev builds to one channel; an explicitly set value wins.
process.env.CODEV_CHANNEL ??= "dev"

await $`bun ./scripts/copy-icons.ts ${process.env.CODEV_CHANNEL}`

await $`cd ../opencode && bun script/build-node.ts`

// The sandbox vz backend needs the codev-vmm helper; without it a dev run's
// Work side answers every sandbox dialog with "sandbox VM helper is not
// installed". Packaging builds it in prebuild, but nothing built it for `bun
// dev`, so fresh clones sat in that state. Host arch only (packaging does
// --universal), incremental (~1.5s when up to date), and non-fatal: a machine
// without a Swift toolchain still gets a working app, minus sandboxes.
if (process.platform === "darwin") {
  await $`cd ../codev-sandbox && bun script/build-vzhelper.ts`.catch(() => {
    console.warn(
      "could not build the sandbox VM helper (is a Swift toolchain installed?); Work sandboxes will be unavailable",
    )
  })
}
