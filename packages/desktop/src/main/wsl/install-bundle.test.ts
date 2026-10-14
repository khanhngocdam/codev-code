import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { WSL_DISTRO_IMAGE_NAME, wslInstallerAssetUrl } from "@codev/sandbox"
import type { WslInstallProgress } from "./install-bundle"
import {
  bundleProvidesDistro,
  ensureWslInstallBundle,
  ensureWslRuntimeMsi,
  wslRuntimeInstallScript,
} from "./install-bundle"

// Built with zip.js rather than checked in as a fixture: the test only cares
// that members are found and extracted by exact name, not about zip bytes.
async function fixtureZip() {
  const { BlobWriter, TextReader, ZipWriter, configure } = await import("@zip.js/zip.js")
  configure({ useWebWorkers: false })
  const writer = new ZipWriter(new BlobWriter("application/zip"))
  await writer.add("wsl.2.7.11.0.x64.msi", new TextReader("msi-bytes"))
  await writer.add(WSL_DISTRO_IMAGE_NAME, new TextReader("distro-bytes"))
  return writer.close()
}

const MANIFEST_URL = "https://example.test/installers/wsl/manifest.json"

// A real MSI is a quarter of a gigabyte; 64 deterministic bytes exercise the
// same digest-and-resume path.
function fixtureInstaller(arch: "x64" | "arm64") {
  const bytes = new Uint8Array(64).map((_, index) => (index * 7) % 251)
  return {
    bytes,
    url: wslInstallerAssetUrl("2.7.11", arch),
    sha256: createHash("sha256").update(bytes).digest("hex"),
  }
}

function fixtureManifest(arch: "x64" | "arm64") {
  const installer = fixtureInstaller(arch)
  return {
    installer,
    manifest: {
      schema: 1,
      version: "2.7.11",
      recommendedMinBuild: 19041,
      assets: { [arch]: { url: installer.url, sha256: installer.sha256, bytes: installer.bytes.length } },
    },
  }
}

test("stages the installer this machine's architecture needs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wsl-msi-"))
  const { installer, manifest } = fixtureManifest("arm64")
  const asked: string[] = []
  const fetchImpl = (async (url: string) => {
    asked.push(url)
    return url.endsWith("manifest.json") ? Response.json(manifest) : new Response(installer.bytes)
  }) as unknown as typeof fetch

  const staged = await ensureWslRuntimeMsi({ dir, arch: "arm64", manifestUrl: MANIFEST_URL, fetchImpl })

  expect(basename(staged)).toBe(basename(new URL(installer.url).pathname))
  expect(new Uint8Array(await readFile(staged))).toEqual(installer.bytes)
  expect(asked).toEqual([MANIFEST_URL, installer.url])
})

// Content-addressed staging is what makes a second call free, and it is also
// what lets a future version land beside this one rather than over it.
test("a staged installer is not downloaded again", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wsl-msi-"))
  const { installer, manifest } = fixtureManifest("x64")
  let downloads = 0
  const fetchImpl = (async (url: string) => {
    if (url.endsWith("manifest.json")) return Response.json(manifest)
    downloads += 1
    return new Response(installer.bytes)
  }) as unknown as typeof fetch

  const first = await ensureWslRuntimeMsi({ dir, arch: "x64", manifestUrl: MANIFEST_URL, fetchImpl })
  const second = await ensureWslRuntimeMsi({ dir, arch: "x64", manifestUrl: MANIFEST_URL, fetchImpl })

  expect(second).toBe(first)
  expect(downloads).toBe(1)
})

// The reason this goes through stageAsset at all: 250MB over a link observed
// at ~35 KB/s cannot start again from zero every time a connection drops.
test("an interrupted download resumes instead of restarting", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wsl-msi-"))
  const { installer, manifest } = fixtureManifest("x64")
  const ranges: (string | undefined)[] = []
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("manifest.json")) return Response.json(manifest)
    const range = (init?.headers as Record<string, string> | undefined)?.range
    ranges.push(range)
    if (!range) {
      // Half the file, then the connection drops mid-body. Pull-based rather
      // than enqueue-then-error, which discards the queued chunk and would
      // leave nothing on disk to resume from.
      let sent = false
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent) return controller.error(new Error("connection reset"))
            sent = true
            controller.enqueue(installer.bytes.slice(0, 32))
          },
        }),
      )
    }
    const offset = Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0)
    return new Response(installer.bytes.slice(offset), { status: 206 })
  }) as unknown as typeof fetch

  const staged = await ensureWslRuntimeMsi({ dir, arch: "x64", manifestUrl: MANIFEST_URL, fetchImpl })

  // The second attempt asked for the remainder, not the whole file again.
  expect(ranges).toEqual([undefined, "bytes=32-"])
  expect(new Uint8Array(await readFile(staged))).toEqual(installer.bytes)
})

// A truncated or swapped installer must never reach msiexec.
test("an installer that does not match its digest is rejected", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wsl-msi-"))
  const { installer, manifest } = fixtureManifest("x64")
  const fetchImpl = (async (url: string) =>
    url.endsWith("manifest.json")
      ? Response.json(manifest)
      : new Response(new Uint8Array(installer.bytes.length))) as unknown as typeof fetch

  expect(ensureWslRuntimeMsi({ dir, arch: "x64", manifestUrl: MANIFEST_URL, fetchImpl })).rejects.toThrow("sha256")
})

test("reports download progress against the manifest's size", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wsl-msi-"))
  const { installer, manifest } = fixtureManifest("x64")
  const fetchImpl = (async (url: string) =>
    url.endsWith("manifest.json") ? Response.json(manifest) : new Response(installer.bytes)) as unknown as typeof fetch
  const seen: WslInstallProgress[] = []

  await ensureWslRuntimeMsi({
    dir,
    arch: "x64",
    manifestUrl: MANIFEST_URL,
    fetchImpl,
    onProgress: (progress) => seen.push(progress),
  })

  // Reporting is interval-based, so only the final report is guaranteed — and
  // the total comes from the manifest, so it is known before a byte arrives.
  expect(seen.at(-1)).toEqual({ phase: "downloading", bytes: 64, totalBytes: 64 })
})

// Falling through to Microsoft's installer is the right answer when we publish
// nothing for this machine, so these have to throw rather than resolve.
test("an architecture the manifest does not cover throws so the caller falls back", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wsl-msi-"))
  const { manifest } = fixtureManifest("x64")
  const fetchImpl = (async () => Response.json(manifest)) as unknown as typeof fetch

  expect(ensureWslRuntimeMsi({ dir, arch: "arm64", manifestUrl: MANIFEST_URL, fetchImpl })).rejects.toThrow("arm64")
})

test("an unreachable manifest throws with its status", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wsl-msi-"))
  const fetchImpl = (async () => new Response("nope", { status: 404 })) as unknown as typeof fetch

  expect(ensureWslRuntimeMsi({ dir, arch: "x64", manifestUrl: MANIFEST_URL, fetchImpl })).rejects.toThrow("404")
})

test("downloads and extracts the distro image, and never fetches twice", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wsl-bundle-"))
  const zip = await fixtureZip()
  let fetches = 0
  const fetchImpl = (async () => {
    fetches += 1
    return new Response(zip)
  }) as typeof fetch

  const first = await ensureWslInstallBundle({ dir, fetchImpl })
  expect(await readFile(first.distroImagePath, "utf8")).toBe("distro-bytes")
  // The zip is deleted after extraction and nothing half-written survives. Its
  // x64 runtime MSI is deliberately left in the zip: the runtime comes from the
  // installer manifest now, so extracting it would cost 250MB of disk for a
  // file with no reader.
  expect(await readdir(dir)).toEqual([WSL_DISTRO_IMAGE_NAME])

  const second = await ensureWslInstallBundle({ dir, fetchImpl })
  expect(second).toEqual(first)
  expect(fetches).toBe(1)
})

test("fails loudly when the zip is missing the distro image", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wsl-bundle-"))
  const { BlobWriter, TextReader, ZipWriter, configure } = await import("@zip.js/zip.js")
  configure({ useWebWorkers: false })
  const writer = new ZipWriter(new BlobWriter("application/zip"))
  await writer.add("wsl.2.7.11.0.x64.msi", new TextReader("msi-bytes"))
  const zip = await writer.close()
  const fetchImpl = (async () => new Response(zip)) as typeof fetch

  expect(ensureWslInstallBundle({ dir, fetchImpl })).rejects.toThrow(WSL_DISTRO_IMAGE_NAME)
})

test("elevated script re-raises reboot-required exits and quotes the MSI path", () => {
  const script = wslRuntimeInstallScript(`C:\\Users\\O'Brien\\wsl.msi`)
  expect(script).toContain("/featurename:VirtualMachinePlatform")
  // Windows 10 requires the WSL optional component even for the standalone
  // MSI (Wsl/WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED without it).
  expect(script).toContain("/featurename:Microsoft-Windows-Subsystem-Linux")
  expect(script).toContain("'C:\\Users\\O''Brien\\wsl.msi'")
  // 3010 = ERROR_SUCCESS_REBOOT_REQUIRED, expected from dism and msiexec.
  expect(script).toContain("($vmp -ne 0) -and ($vmp -ne 3010)")
  expect(script).toContain("($wsl -ne 0) -and ($wsl -ne 3010)")
  expect(script).toContain("($msi.ExitCode -ne 0) -and ($msi.ExitCode -ne 3010)")
  // Re-raised, not mapped to 0: the exit code is the only signal that crosses
  // the RunAs boundary, and no later wsl.exe probe can recover it.
  expect(script).toContain("if (($vmp -eq 3010) -or ($wsl -eq 3010) -or ($msi.ExitCode -eq 3010)) { exit 3010 }")
})

test("only Ubuntu-24.04 is served from the bundle", () => {
  expect(bundleProvidesDistro("Ubuntu-24.04")).toBe(true)
  expect(bundleProvidesDistro("ubuntu-24.04")).toBe(true)
  expect(bundleProvidesDistro("Ubuntu-22.04")).toBe(false)
  expect(bundleProvidesDistro("Debian")).toBe(false)
})
