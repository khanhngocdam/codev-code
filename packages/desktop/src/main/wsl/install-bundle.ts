import { createWriteStream, existsSync } from "node:fs"
import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Writable } from "node:stream"
import electron from "electron"
import {
  WSL_DISTRO_IMAGE_NAME,
  WSL_INSTALLER_MANIFEST_URL,
  WSL_INSTALLER_ZIP_URL,
  fetchWslInstallerManifest,
  requireWslInstallerAsset,
  stageAsset,
} from "@codev/sandbox"
import type { RunWslOptions, WslCommandResult } from "./runtime"
import {
  installWslDistro,
  installWslRuntimeElevated,
  resolveSystem32Command,
  runInteractiveCommand,
  runPowerShell,
} from "./runtime"

// The customer fleet sits behind whitelist-only proxies that cannot reach
// Microsoft's servers, so WSL setup prefers what is hand-uploaded to the codev
// storage host and only falls back to the original `wsl --install` paths when
// that cannot be obtained. Genuine install failures are NOT retried on the
// fallback: both paths need the same elevation, and a second UAC prompt right
// after a failed one helps nobody.
//
// Two things are published there, for two callers. The runtime is a
// per-architecture MSI behind its own manifest, staged through the same
// resumable, digest-verified downloader the guest images use — a 250MB
// installer over a link measured in tens of KB/s cannot afford to restart from
// zero when a connection drops. The sandbox needs only that, since it imports
// its own rootfs and mounts its own server, and it is what makes ARM64
// reachable at all. The distro image for WSL *servers* still travels in the
// x64-only wsl.zip, which is fetched whole because nothing there is
// content-addressed.

// What the distro image registers itself as (its embedded
// /etc/wsl-distribution.conf shortname), and also the name Microsoft's online
// catalog lists — which is what makes the by-name fallback equivalent. Must
// move together with WSL_DISTRO_IMAGE_NAME.
export const BUNDLED_DISTRO_NAME = "Ubuntu-24.04"

const INSTALL_TIMEOUT_MS = 15 * 60_000
// 643MB over a slow corporate link; observed as low as ~35 KB/s.
const DOWNLOAD_TIMEOUT_MS = 6 * 60 * 60_000

type InstallLogger = {
  log: (message: string, meta?: unknown) => void
  error: (message: string, meta?: unknown) => void
}

// Which of the two long steps an install is on. The elevated step reports no
// bytes — msiexec is silent until it exits — so a caller showing progress has
// to switch from a bar to a spinner here rather than stall at 100%.
export type WslInstallProgress = { phase: "downloading"; bytes: number; totalBytes: number } | { phase: "installing" }

export type InstallBundleOptions = RunWslOptions & {
  dir?: string
  url?: string
  // Overrides the runtime installer manifest's URL. Separate from `url`, which
  // addresses the distro bundle's zip; a caller can be pointed at a fixture
  // for one without redirecting the other.
  manifestUrl?: string
  arch?: string
  fetchImpl?: typeof fetch
  onProgress?: (progress: WslInstallProgress) => void
}

export async function installWslRuntimeDualPath(
  opts?: InstallBundleOptions,
  logger?: InstallLogger,
): Promise<WslCommandResult> {
  const primary = await installWslRuntimeFromMsi(opts).catch(intoError)
  if (!(primary instanceof Error)) return primary
  if (opts?.signal?.aborted) throw primary
  logger?.error("bundled WSL install unavailable; falling back to wsl --install", { message: primary.message })
  // The fallback downloads through Microsoft's own installer, which reports
  // nothing back here; from the caller's side it is one opaque step.
  opts?.onProgress?.({ phase: "installing" })
  return installWslRuntimeElevated(opts)
}

export async function installWslDistroDualPath(
  name: string,
  opts?: InstallBundleOptions,
  logger?: InstallLogger,
): Promise<WslCommandResult> {
  const bundle =
    bundleProvidesDistro(name) && bundleSupportsThisMachine()
      ? await ensureWslInstallBundle(opts).catch(intoError)
      : new Error(`the WSL install bundle does not provide ${name}`)
  if (!(bundle instanceof Error)) {
    return runInteractiveCommand(
      resolveSystem32Command("wsl.exe"),
      ["--install", "--from-file", bundle.distroImagePath, "--no-launch"],
      { ...opts, timeoutMs: opts?.timeoutMs ?? INSTALL_TIMEOUT_MS },
      INSTALL_TIMEOUT_MS,
    )
  }
  if (opts?.signal?.aborted) throw bundle
  logger?.error("bundled distro install unavailable; falling back to --web-download", { message: bundle.message })
  return installWslDistro(name, opts)
}

export function bundleProvidesDistro(name: string) {
  return name.toLowerCase() === BUNDLED_DISTRO_NAME.toLowerCase()
}

// Acquisition problems (download) throw and let the caller fall back; the
// elevated install itself ran once we return a result, even a failing one.
export async function installWslRuntimeFromMsi(opts?: InstallBundleOptions): Promise<WslCommandResult> {
  const msiPath = await ensureWslRuntimeMsi(opts)
  opts?.onProgress?.({ phase: "installing" })
  const scriptPath = join(dirname(msiPath), "install-wsl-runtime.ps1")
  await writeFile(scriptPath, wslRuntimeInstallScript(msiPath))
  const command = [
    "$ErrorActionPreference = 'Stop'",
    `$process = Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"{0}"' -f ${psQuote(scriptPath)})) -Wait -PassThru`,
    "if ($null -ne $process.ExitCode) { exit $process.ExitCode }",
  ].join("; ")
  return runPowerShell(command, { ...opts, timeoutMs: opts?.timeoutMs ?? INSTALL_TIMEOUT_MS })
}

// ERROR_SUCCESS_REBOOT_REQUIRED from dism and msiexec: the install worked but
// VirtualMachinePlatform does not run until Windows restarts.
export const WSL_INSTALL_REBOOT_REQUIRED = 3010

// One elevated script covers every step so the user sees a single UAC prompt.
// Both Windows features are enabled, not just VirtualMachinePlatform: on
// Windows 10 the standalone MSI still requires the Microsoft-Windows-
// Subsystem-Linux optional component (observed live as `wsl --status` failing
// with Wsl/WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED while `wsl --version`
// reported 2.x), and on a machine that already has it dism exits 0 without
// touching anything, so there is nothing to gate on the Windows build.
//
// 3010 is ERROR_SUCCESS_REBOOT_REQUIRED from both dism and msiexec — the
// expected outcome on a machine that never had these features. It is
// re-raised rather than mapped to 0: the exit code is the only thing that
// crosses the RunAs boundary (the elevated console's output is not captured),
// and no later probe can stand in for it — `wsl --version` answers from the
// freshly installed MSI before the features are active, so it reports a
// working WSL on a machine whose first `wsl --import` can only fail.
export function wslRuntimeInstallScript(msiPath: string) {
  return [
    "$ErrorActionPreference = 'Continue'",
    "& dism.exe /online /enable-feature /featurename:VirtualMachinePlatform /all /norestart",
    "$vmp = $LASTEXITCODE",
    "if (($vmp -ne 0) -and ($vmp -ne 3010)) { exit $vmp }",
    "& dism.exe /online /enable-feature /featurename:Microsoft-Windows-Subsystem-Linux /all /norestart",
    "$wsl = $LASTEXITCODE",
    "if (($wsl -ne 0) -and ($wsl -ne 3010)) { exit $wsl }",
    `$msi = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', ('"{0}"' -f ${psQuote(msiPath)}), '/qn', '/norestart') -Wait -PassThru`,
    "if (($msi.ExitCode -ne 0) -and ($msi.ExitCode -ne 3010)) { exit $msi.ExitCode }",
    "if (($vmp -eq 3010) -or ($wsl -eq 3010) -or ($msi.ExitCode -eq 3010)) { exit 3010 }",
    "exit 0",
  ].join("\r\n")
}

// The runtime installer for this machine's architecture. Staged through
// stageAsset, which gives this the same resumable, content-addressed,
// digest-verified download the guest images get: an interrupted transfer
// resumes from where it stopped rather than starting the 250MB again, and a
// truncated or corrupted file is rejected before it reaches msiexec.
export async function ensureWslRuntimeMsi(opts?: InstallBundleOptions) {
  const manifest = await fetchWslInstallerManifest(opts?.manifestUrl ?? WSL_INSTALLER_MANIFEST_URL, {
    fetchImpl: opts?.fetchImpl,
    signal: opts?.signal,
  })
  const asset = requireWslInstallerAsset(manifest, opts?.arch ?? process.arch)
  // Its own cache directory, not the guest images': stageAsset's partial
  // bookkeeping assumes a single writer, and sandbox image downloads are
  // driven by a different queue than this.
  const dir = opts?.dir ?? join(electron.app.getPath("userData"), "wsl-installer")
  return stageAsset(dir, asset, {
    fetchImpl: opts?.fetchImpl,
    signal: opts?.signal,
    onProgress: opts?.onProgress ? (progress) => opts.onProgress?.({ phase: "downloading", ...progress }) : undefined,
  })
}

// Only the distro image is taken from the zip. It also carries a copy of the
// x64 runtime MSI, which nothing reads any more — the runtime comes from the
// installer manifest, for every architecture — so extracting it would cost a
// quarter of a gigabyte of disk to produce a file with no reader.
export async function ensureWslInstallBundle(opts?: InstallBundleOptions) {
  const dir = opts?.dir ?? join(electron.app.getPath("userData"), "wsl-installer")
  const distroImagePath = join(dir, WSL_DISTRO_IMAGE_NAME)
  if (existsSync(distroImagePath)) return { distroImagePath }

  await mkdir(dir, { recursive: true })
  const zipPath = join(dir, "wsl.zip")
  if (!existsSync(zipPath)) await downloadTo(zipPath, opts?.url ?? WSL_INSTALLER_ZIP_URL, opts)
  await extractZipMembers(zipPath, dir, [WSL_DISTRO_IMAGE_NAME])
  if (!existsSync(distroImagePath)) throw new Error(`wsl.zip did not contain ${WSL_DISTRO_IMAGE_NAME}`)
  // Members extracted, so the zip is 643MB of dead weight from here on.
  await rm(zipPath, { force: true })
  return { distroImagePath }
}

async function downloadTo(destination: string, url: string, opts?: InstallBundleOptions) {
  const fetchImpl = opts?.fetchImpl ?? fetch
  const signal = AbortSignal.any(
    [opts?.signal, AbortSignal.timeout(opts?.timeoutMs ?? DOWNLOAD_TIMEOUT_MS)].filter(
      (value): value is AbortSignal => value !== undefined,
    ),
  )
  const response = await fetchImpl(url, { signal })
  if (!response.ok || !response.body) throw new Error(`downloading ${url} failed: HTTP ${response.status}`)
  const partial = `${destination}.partial`
  await response.body.pipeTo(Writable.toWeb(createWriteStream(partial)), { signal })
  await rename(partial, destination)
}

// zip.js instead of PowerShell Expand-Archive: streams each member to disk
// without buffering it, and keeps this file testable off Windows.
async function extractZipMembers(zipPath: string, dir: string, names: string[]) {
  const { openAsBlob } = await import("node:fs")
  const { BlobReader, ZipReader, configure } = await import("@zip.js/zip.js")
  configure({ useWebWorkers: false })
  const reader = new ZipReader(new BlobReader(await openAsBlob(zipPath)))
  const entries = await reader.getEntries()
  for (const name of names) {
    const entry = entries.find((item) => item.filename === name || item.filename.endsWith(`/${name}`))
    if (!entry?.getData) throw new Error(`wsl.zip has no ${name}`)
    const partial = join(dir, `${name}.partial`)
    await entry.getData(Writable.toWeb(createWriteStream(partial)))
    await rename(partial, join(dir, name))
  }
  await reader.close()
}

function bundleSupportsThisMachine() {
  return process.arch === "x64"
}

function psQuote(value: string) {
  return `'${value.replace(/'/g, "''")}'`
}

function intoError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}
