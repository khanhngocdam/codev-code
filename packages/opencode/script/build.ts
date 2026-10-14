#!/usr/bin/env bun

import { $ } from "bun"
import path from "path"
import { fileURLToPath } from "url"
import { createSolidTransformPlugin } from "@opentui/solid/bun-plugin"
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from "@zip.js/zip.js"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const dir = path.resolve(__dirname, "..")

process.chdir(dir)

const generated = await import("./generate.ts")

import { Script } from "@opencode-ai/script"
import pkg from "../package.json"

const singleFlag = process.argv.includes("--single")
const baselineFlag = process.argv.includes("--baseline")
const skipInstall = process.argv.includes("--skip-install")
const sourcemapsFlag = process.argv.includes("--sourcemaps")
const plugin = createSolidTransformPlugin()
const skipEmbedWebUi = process.argv.includes("--skip-embed-web-ui")

const createEmbeddedWebUIBundle = async () => {
  console.log(`Building Web UI to embed in the binary`)
  const appDir = path.join(import.meta.dirname, "../../app")
  const dist = path.join(appDir, "dist")
  await $`CODEV_CHANNEL=${Script.channel} bun run --cwd ${appDir} build`
  const files = (await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: dist })))
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => !file.endsWith(".map"))
    .sort()
  const imports = files.map((file, i) => {
    const spec = path.relative(dir, path.join(dist, file)).replaceAll("\\", "/")
    return `import file_${i} from ${JSON.stringify(spec.startsWith(".") ? spec : `./${spec}`)} with { type: "file" };`
  })
  const entries = files.map((file, i) => `  ${JSON.stringify(file)}: file_${i},`)
  return [
    `// Import all files as file_$i with type: "file"`,
    ...imports,
    `// Export with original mappings`,
    `export default {`,
    ...entries,
    `}`,
  ].join("\n")
}

const embeddedFileMap = skipEmbedWebUi ? null : await createEmbeddedWebUIBundle()
const treeSitterWorker = await Bun.file(fileURLToPath(import.meta.resolve("@opentui/core/parser.worker"))).text()

const allTargets: {
  os: string
  arch: "arm64" | "x64"
  abi?: "musl"
  avx2?: false
}[] = [
  {
    os: "linux",
    arch: "arm64",
  },
  {
    os: "linux",
    arch: "x64",
  },
  {
    os: "linux",
    arch: "x64",
    avx2: false,
  },
  {
    os: "linux",
    arch: "arm64",
    abi: "musl",
  },
  {
    os: "linux",
    arch: "x64",
    abi: "musl",
  },
  {
    os: "linux",
    arch: "x64",
    abi: "musl",
    avx2: false,
  },
  {
    os: "darwin",
    arch: "arm64",
  },
  {
    os: "darwin",
    arch: "x64",
  },
  {
    os: "darwin",
    arch: "x64",
    avx2: false,
  },
  {
    os: "win32",
    arch: "arm64",
  },
  {
    os: "win32",
    arch: "x64",
  },
  {
    os: "win32",
    arch: "x64",
    avx2: false,
  },
]

// Fork: the Windows platform packages bundle ripgrep next to the codev
// binary. fff is disabled on win32, so `@` mentions and file search there
// depend entirely on rg — and the agent's runtime GitHub download fallback in
// packages/core/src/ripgrep/binary.ts is exactly what corporate networks
// block on users' machines. The bundled copy is independent of binary.ts's
// VERSION pin, which governs only that runtime download fallback — resolution
// just runs whatever sits beside the codev binary.
//
// "latest" floats to the newest GitHub release on every build (the build
// machine needs GitHub access anyway for the bun compile runtimes); an exact
// version ("15.1.0") pins it.
const RG_VERSION: string = "latest"

interface RgRelease {
  tag_name: string
  assets: { name: string; browser_download_url: string }[]
}

let rgReleaseCache: Promise<RgRelease> | undefined
function rgRelease() {
  rgReleaseCache ??= (async () => {
    const url =
      RG_VERSION === "latest"
        ? "https://api.github.com/repos/BurntSushi/ripgrep/releases/latest"
        : `https://api.github.com/repos/BurntSushi/ripgrep/releases/tags/${RG_VERSION}`
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`ripgrep ${RG_VERSION} release lookup failed (${res.status})`)
    const release = (await res.json()) as RgRelease
    if (!release.tag_name || !Array.isArray(release.assets)) throw new Error("unexpected ripgrep release response")
    return release
  })()
  return rgReleaseCache
}

// x64 and x64-baseline share one download per arch.
const rgDownloads = new Map<string, Promise<Uint8Array>>()
function downloadRipgrep(arch: "arm64" | "x64") {
  const cached = rgDownloads.get(arch)
  if (cached) return cached
  const fetched = fetchRipgrep(arch)
  rgDownloads.set(arch, fetched)
  return fetched
}

async function fetchRipgrep(arch: "arm64" | "x64") {
  const triple = arch === "arm64" ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc"
  const release = await rgRelease()
  const asset = release.assets.find((item) => item.name.endsWith(`-${triple}.zip`))
  if (!asset) throw new Error(`ripgrep ${release.tag_name} has no ${triple} asset`)
  console.log(`bundling ripgrep ${release.tag_name} (${asset.name})`)
  const res = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`ripgrep download failed (${res.status}): ${asset.name}`)
  const zip = new Uint8Array(await res.arrayBuffer())
  // A proxy serving a block page answers 200 with HTML; the PK magic catches it.
  if (zip[0] !== 0x50 || zip[1] !== 0x4b) throw new Error(`ripgrep download is not a zip: ${asset.name}`)
  // In-memory extraction: no unzip/powershell dependency, so local builds work
  // on any host platform.
  const entries = await new ZipReader(new Uint8ArrayReader(zip)).getEntries()
  const entry = entries.find((item) => item.filename.endsWith("/rg.exe"))
  if (!entry?.getData) throw new Error(`${asset.name} does not contain rg.exe`)
  return entry.getData(new Uint8ArrayWriter())
}

const targets = singleFlag
  ? allTargets.filter((item) => {
      if (item.os !== process.platform || item.arch !== process.arch) {
        return false
      }

      // When building for the current platform, prefer a single native binary by default.
      // Baseline binaries require additional Bun artifacts and can be flaky to download.
      if (item.avx2 === false) {
        return baselineFlag
      }

      // also skip abi-specific builds for the same reason
      if (item.abi !== undefined) {
        return false
      }

      return true
    })
  : allTargets

await $`rm -rf dist`

const binaries: Record<string, string> = {}
if (!skipInstall) {
  await $`bun install --os="*" --cpu="*" @opentui/core@${pkg.dependencies["@opentui/core"]}`
  await $`bun install --os="*" --cpu="*" @parcel/watcher@${pkg.dependencies["@parcel/watcher"]}`
  await $`bun install --os="*" --cpu="*" @ff-labs/fff-bun@${pkg.dependencies["@ff-labs/fff-bun"]}`
}
for (const item of targets) {
  const name = [
    pkg.name,
    // changing to win32 flags npm for some reason
    item.os === "win32" ? "windows" : item.os,
    item.arch,
    item.avx2 === false ? "baseline" : undefined,
    item.abi === undefined ? undefined : item.abi,
  ]
    .filter(Boolean)
    .join("-")
  console.log(`building ${name}`)
  await $`mkdir -p dist/${name}/bin`

  const workerPath = "./src/cli/tui/worker.ts"
  const treeSitterWorkerPath = "opentui-tree-sitter-worker.js"
  const bunfsRoot = item.os === "win32" ? "B:/~BUN/root/" : "/$bunfs/root/"

  await Bun.build({
    conditions: ["bun", "node"],
    tsconfig: "./tsconfig.json",
    plugins: [plugin],
    external: ["node-gyp"],
    format: "esm",
    minify: true,
    sourcemap: sourcemapsFlag ? "linked" : "none",
    splitting: true,
    compile: {
      autoloadBunfig: false,
      autoloadDotenv: false,
      autoloadTsconfig: true,
      autoloadPackageJson: true,
      target: name.replace(pkg.name, "bun") as any,
      outfile: `dist/${name}/bin/codev`,
      execArgv: [`--user-agent=opencode/${Script.version}`, "--use-system-ca", "--"],
      windows: {},
    },
    files: {
      [treeSitterWorkerPath]: treeSitterWorker,
      ...(embeddedFileMap ? { "opencode-web-ui.gen.ts": embeddedFileMap } : {}),
    },
    entrypoints: [
      "./src/index.ts",
      workerPath,
      treeSitterWorkerPath,
      ...(embeddedFileMap ? ["opencode-web-ui.gen.ts"] : []),
    ],
    define: {
      FFF_LIBC: JSON.stringify(item.abi === "musl" ? "musl" : "gnu"),
      CODEV_VERSION: `'${Script.version}'`,
      CODEV_MODELS_DEV: generated.modelsData,
      OTUI_TREE_SITTER_WORKER_PATH: bunfsRoot + treeSitterWorkerPath,
      CODEV_WORKER_PATH: workerPath,
      CODEV_CHANNEL: `'${Script.channel}'`,
      CODEV_LIBC: item.os === "linux" ? `'${item.abi ?? "glibc"}'` : "",
      ...(item.os === "linux" ? { "process.env.OPENTUI_LIBC": JSON.stringify(item.abi ?? "glibc") } : {}),
    },
  })

  // Smoke test: only run if binary is for current platform
  if (item.os === process.platform && item.arch === process.arch && !item.abi) {
    const binaryPath = `dist/${name}/bin/codev`
    console.log(`Running smoke test: ${binaryPath} --version`)
    try {
      const versionOutput = await $`${binaryPath} --version`.text()
      console.log(`Smoke test passed: ${versionOutput.trim()}`)
    } catch (e) {
      console.error(`Smoke test failed for ${name}:`, e)
      process.exit(1)
    }
  }

  await $`rm -rf ./dist/${name}/bin/tui`
  if (item.os === "win32") {
    await Bun.file(`dist/${name}/bin/rg.exe`).write(await downloadRipgrep(item.arch))
  }
  await Bun.file(`dist/${name}/package.json`).write(
    JSON.stringify(
      {
        // Published as codev-code-<platform>. The dist DIRECTORY keeps the
        // pkg.name-derived name — the bun compile target string is derived
        // from it above (name.replace(pkg.name, "bun")).
        name: name.replace(pkg.name, "codev-code"),
        version: Script.version,
        preferUnplugged: true,
        os: [item.os],
        cpu: [item.arch],
        ...(item.abi ? { libc: [item.abi] } : {}),
      },
      null,
      2,
    ),
  )
  binaries[name] = Script.version
}

if (Script.release) {
  for (const key of Object.keys(binaries)) {
    if (key.includes("linux")) {
      await $`tar -czf ../../${key}.tar.gz *`.cwd(`dist/${key}/bin`)
    } else {
      await $`zip -r ../../${key}.zip *`.cwd(`dist/${key}/bin`)
    }
  }
  await $`gh release upload v${Script.version} ./dist/*.zip ./dist/*.tar.gz --clobber --repo ${process.env.GH_REPO}`
}

export { binaries }
