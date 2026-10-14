#!/usr/bin/env node

import childProcess from "child_process"
import fs from "fs"
import os from "os"
import path from "path"
import { createRequire } from "module"
import { fileURLToPath } from "url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"))

const platformMap = {
  darwin: "darwin",
  linux: "linux",
  win32: "windows",
}
const archMap = {
  x64: "x64",
  arm64: "arm64",
  arm: "arm",
}

const platform = platformMap[os.platform()] ?? os.platform()
const arch = archMap[os.arch()] ?? os.arch()
// Fork: platform binary packages are published as codev-code-<platform>,
// each shipping bin/codev (must match script/build.ts and script/publish.ts).
const base = `codev-code-${platform}-${arch}`
const sourceBinary = platform === "windows" ? "codev.exe" : "codev"
const targetBinary = path.join(__dirname, "bin", "codev.exe")

function supportsAvx2() {
  if (arch !== "x64") return false

  if (platform === "linux") {
    try {
      return /(^|\s)avx2(\s|$)/i.test(fs.readFileSync("/proc/cpuinfo", "utf8"))
    } catch {
      return false
    }
  }

  if (platform === "darwin") {
    try {
      const result = childProcess.spawnSync("sysctl", ["-n", "hw.optional.avx2_0"], {
        encoding: "utf8",
        timeout: 1500,
      })
      if (result.status !== 0) return false
      return (result.stdout || "").trim() === "1"
    } catch {
      return false
    }
  }

  if (platform === "windows") {
    const command =
      '(Add-Type -MemberDefinition "[DllImport(""kernel32.dll"")] public static extern bool IsProcessorFeaturePresent(int ProcessorFeature);" -Name Kernel32 -Namespace Win32 -PassThru)::IsProcessorFeaturePresent(40)'

    for (const executable of ["powershell.exe", "pwsh.exe", "pwsh", "powershell"]) {
      try {
        const result = childProcess.spawnSync(executable, ["-NoProfile", "-NonInteractive", "-Command", command], {
          encoding: "utf8",
          timeout: 3000,
          windowsHide: true,
        })
        if (result.status !== 0) continue
        const output = (result.stdout || "").trim().toLowerCase()
        if (output === "true" || output === "1") return true
        if (output === "false" || output === "0") return false
      } catch {
        continue
      }
    }
  }

  return false
}

function isMusl() {
  if (platform !== "linux") return false

  try {
    if (fs.existsSync("/etc/alpine-release")) return true
  } catch {
    // Ignore filesystem probes that are blocked by the host.
  }

  try {
    const result = childProcess.spawnSync("ldd", ["--version"], { encoding: "utf8" })
    return `${result.stdout || ""}${result.stderr || ""}`.toLowerCase().includes("musl")
  } catch {
    return false
  }
}

function packageNames() {
  const baseline = arch === "x64" && !supportsAvx2()

  if (platform === "linux") {
    if (isMusl()) {
      if (arch === "x64")
        return baseline
          ? [`${base}-baseline-musl`, `${base}-musl`, `${base}-baseline`, base]
          : [`${base}-musl`, `${base}-baseline-musl`, base, `${base}-baseline`]
      return [`${base}-musl`, base]
    }

    if (arch === "x64")
      return baseline
        ? [`${base}-baseline`, base, `${base}-baseline-musl`, `${base}-musl`]
        : [base, `${base}-baseline`, `${base}-musl`, `${base}-baseline-musl`]
    return [base, `${base}-musl`]
  }

  if (arch === "x64") return baseline ? [`${base}-baseline`, base] : [base, `${base}-baseline`]
  return [base]
}

function resolveBinary(name) {
  const packageJsonPath = require.resolve(`${name}/package.json`)
  const binaryPath = path.join(path.dirname(packageJsonPath), "bin", sourceBinary)
  if (!fs.existsSync(binaryPath)) throw new Error(`Binary not found at ${binaryPath}`)
  return binaryPath
}

// Fork: records why each step failed in `failures` so the final error says
// what actually went wrong (the package was never installed, npm could not
// start, the binary would not run) instead of only naming packages to retry.
function installPackage(name, failures) {
  const version = packageJson.optionalDependencies?.[name]
  if (!version) {
    failures.push(`${name}: not pinned in optionalDependencies, nothing to fetch`)
    return
  }

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "codev-install-"))
  try {
    const args = [
      "install",
      "--ignore-scripts",
      "--no-save",
      "--loglevel=error",
      "--prefix",
      temp,
      `${name}@${version}`,
    ]
    // Fork: `npm` is `npm.cmd` on Windows, and Node refuses to spawn .cmd
    // files without a shell (EINVAL since 18.20.2/20.12.2, CVE-2024-27980),
    // so this fallback silently never ran there. Go through cmd.exe as the
    // Node docs recommend; Node still quotes each argument, so a temp path
    // with spaces survives.
    const result =
      platform === "windows"
        ? childProcess.spawnSync("cmd.exe", ["/d", "/s", "/c", "npm", ...args], { stdio: "inherit", windowsHide: true })
        : childProcess.spawnSync("npm", args, { stdio: "inherit", windowsHide: true })
    if (result.error) {
      failures.push(`${name}: could not start npm to fetch it (${result.error.message})`)
      return
    }
    if (result.status !== 0) {
      failures.push(`${name}: npm install ${name}@${version} exited with ${result.status ?? `signal ${result.signal}`}`)
      return
    }
    const packageDir = path.join(temp, "node_modules", name)
    copyBinary(path.join(packageDir, "bin", sourceBinary), targetBinary)
    // Before the finally deletes temp — the bundled rg lives in the same package.
    copyRipgrep(packageDir)
    return true
  } catch (error) {
    failures.push(`${name}: fetched, but ${firstLine(error.message)}`)
    return
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

// Fork: the Windows platform packages bundle ripgrep (staged by
// script/build.ts) — fff is disabled on win32, so file search and `@`
// mentions there depend on rg, and the agent's own GitHub download fallback
// is what corporate networks block. Best-effort: a missing or uncopyable
// rg.exe must never fail the install — the agent still resolves rg via PATH,
// its cache, or download at runtime.
function copyRipgrep(packageDir) {
  if (platform !== "windows") return
  const source = path.join(packageDir, "bin", "rg.exe")
  if (!fs.existsSync(source)) return
  try {
    copyBinary(source, path.join(__dirname, "bin", "rg.exe"))
  } catch {
    // Ignore — best-effort only.
  }
}

function copyBinary(source, target) {
  if (!fs.existsSync(source)) throw new Error(`Binary not found at ${source}`)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  if (fs.existsSync(target)) fs.unlinkSync(target)
  try {
    fs.linkSync(source, target)
  } catch {
    fs.copyFileSync(source, target)
  }
  fs.chmodSync(target, 0o755)
}

// Fork: returns null when the binary runs, else a one-line reason. stderr is
// captured (not ignored) because a binary that a security policy or
// antivirus refuses to launch, or one missing a DLL, says so there and
// nowhere else.
function verifyBinary() {
  const result = childProcess.spawnSync(targetBinary, ["--version"], {
    encoding: "utf8",
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  })
  if (result.error) return `${targetBinary} could not be started (${result.error.message})`
  if (result.status === 0) return null
  const stderr = (result.stderr || "").trim()
  const exit = result.status === null ? `was killed by signal ${result.signal}` : `exited with code ${result.status}`
  return `${targetBinary} --version ${exit}${stderr ? `: ${firstLine(stderr)}` : ""}`
}

function firstLine(text) {
  return String(text).split(/\r?\n/, 1)[0].slice(0, 300)
}

function main() {
  const failures = []
  for (const name of packageNames()) {
    let binary
    try {
      binary = resolveBinary(name)
      copyBinary(binary, targetBinary)
    } catch (error) {
      failures.push(`${name}: not installed by your package manager (${firstLine(error.message)})`)
      // Fetch it ourselves; the fallback verifies what it copied.
      if (installPackage(name, failures)) {
        const problem = verifyBinary()
        if (!problem) return
        failures.push(`${name}: fetched, but ${problem}`)
      }
      continue
    }
    const problem = verifyBinary()
    if (!problem) {
      copyRipgrep(path.dirname(path.dirname(binary)))
      return
    }
    failures.push(`${name}: installed, but ${problem}`)
  }

  throw new Error(
    `It seems your package manager failed to install the right codev CLI package. Try manually installing ${packageNames()
      .map((name) => JSON.stringify(name))
      .join(" or ")}.\n\nWhat was tried:\n${failures.map((line) => `  - ${line}`).join("\n")}`,
  )
}

try {
  main()
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
