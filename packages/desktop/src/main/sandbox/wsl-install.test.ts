import { expect, test } from "bun:test"
import type { spawn } from "node:child_process"
import { EventEmitter } from "node:events"
import type { SandboxAvailability } from "@codev/sandbox"
import type { WslInstallState } from "./wsl-install"
import { createWslRuntimeInstaller, restartWindows } from "./wsl-install"

const supported: SandboxAvailability = { supported: true, warning: null }
const unsupported: SandboxAvailability = { supported: false, message: "WSL 2 is not installed." }
const ok = { code: 0, signal: null, stdout: "", stderr: "" }

function record(installer: ReturnType<typeof createWslRuntimeInstaller>) {
  const seen: WslInstallState[] = []
  installer.subscribe((state) => seen.push(state))
  return { seen, statuses: () => seen.map((state) => state.status) }
}

test("reports the download, then the elevated install, then success", async () => {
  const installer = createWslRuntimeInstaller({
    platform: "win32",
    availability: async () => supported,
    install: async (opts) => {
      opts?.onProgress?.({ phase: "downloading", bytes: 100, totalBytes: 400 })
      opts?.onProgress?.({ phase: "installing" })
      return ok
    },
  })
  const events = record(installer)

  await installer.install()

  expect(events.statuses()).toEqual(["downloading", "downloading", "installing", "installed"])
  expect(events.seen[1]).toEqual({ status: "downloading", bytes: 100, totalBytes: 400 })
  expect(installer.getState()).toEqual({ status: "installed" })
})

// The elevated script re-raises 3010 (reboot required): VirtualMachinePlatform
// was just enabled and does not run until Windows restarts. The availability
// probe must not be consulted — `wsl --version` answers from the fresh MSI
// before the feature is active, so it would claim WSL is ready.
test("a reboot-required install reports restart-required without trusting availability", async () => {
  const installer = createWslRuntimeInstaller({
    platform: "win32",
    availability: async () => supported,
    install: async () => ({ code: 3010, signal: null, stdout: "", stderr: "" }),
  })

  await installer.install()

  expect(installer.getState()).toEqual({ status: "restart-required" })
})

// The fallback path (`wsl --install`) reports no reboot signal of its own, so
// a clean exit still says nothing about whether WSL can run yet. Re-probing is
// the backstop.
test("a clean install that leaves WSL unusable reports restart-required", async () => {
  const installer = createWslRuntimeInstaller({
    platform: "win32",
    availability: async () => unsupported,
    install: async () => ok,
  })

  await installer.install()

  expect(installer.getState()).toEqual({ status: "restart-required" })
})

test("a failed install surfaces the installer's own output", async () => {
  const installer = createWslRuntimeInstaller({
    platform: "win32",
    availability: async () => supported,
    install: async () => ({ code: 1603, signal: null, stdout: "", stderr: "  fatal error during installation\n" }),
  })

  await installer.install()

  expect(installer.getState()).toEqual({ status: "failed", message: "fatal error during installation" })
})

test("an installer that exits non-zero silently still names the exit code", async () => {
  const installer = createWslRuntimeInstaller({
    platform: "win32",
    availability: async () => supported,
    install: async () => ({ code: 1603, signal: null, stdout: "", stderr: "" }),
  })

  await installer.install()

  expect(installer.getState()).toEqual({ status: "failed", message: "WSL installation failed (exit 1603)" })
})

test("an acquisition error is reported as a failure", async () => {
  const installer = createWslRuntimeInstaller({
    platform: "win32",
    availability: async () => supported,
    install: async () => {
      throw new Error("downloading wsl.msi failed: HTTP 404")
    },
  })

  await installer.install()

  expect(installer.getState()).toEqual({ status: "failed", message: "downloading wsl.msi failed: HTTP 404" })
})

// Cancelling is the user walking away from a download, not something to report
// back to them as an error.
test("cancelling returns to idle rather than failing", async () => {
  const installer = createWslRuntimeInstaller({
    platform: "win32",
    availability: async () => supported,
    install: async (opts) => {
      installer.cancel()
      opts?.signal?.throwIfAborted()
      return ok
    },
  })

  await installer.install()

  expect(installer.getState()).toEqual({ status: "idle" })
})

// Both create-sandbox dialogs reach the same installer, and two elevated
// installs of the same MSI would stack two UAC prompts.
test("a second install while one is running is a no-op", async () => {
  let starts = 0
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const installer = createWslRuntimeInstaller({
    platform: "win32",
    availability: async () => supported,
    install: async () => {
      starts += 1
      await held
      return ok
    },
  })

  const first = installer.install()
  await installer.install()
  expect(starts).toBe(1)
  expect(installer.getState().status).toBe("downloading")

  release()
  await first
  expect(starts).toBe(1)
})

test("refuses to run anywhere but Windows", async () => {
  const installer = createWslRuntimeInstaller({ platform: "darwin", availability: async () => supported })

  expect(installer.install()).rejects.toThrow("Windows")
})

function fakeShutdown(code: number, stderr = "") {
  const calls: string[][] = []
  const spawnImpl = ((command: string, args: string[]) => {
    calls.push([command, ...args])
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter() })
    queueMicrotask(() => {
      if (stderr) child.stderr.emit("data", stderr)
      child.emit("close", code)
    })
    return child
  }) as unknown as typeof spawn
  return { calls, spawnImpl }
}

test("restartWindows asks shutdown.exe for an immediate restart", async () => {
  const shutdown = fakeShutdown(0)

  await restartWindows({ platform: "win32", spawnImpl: shutdown.spawnImpl })

  expect(shutdown.calls).toHaveLength(1)
  expect(shutdown.calls[0]?.[0]).toEndWith("shutdown.exe")
  expect(shutdown.calls[0]?.slice(1)).toEqual(["/r", "/t", "0"])
})

// shutdown.exe refuses when policy forbids it or a shutdown is already
// pending; the dialog reports that rather than sitting on a restart that will
// never come.
test("restartWindows surfaces shutdown.exe's refusal", async () => {
  const shutdown = fakeShutdown(1190, "A system shutdown has already been scheduled.\r\n")

  expect(restartWindows({ platform: "win32", spawnImpl: shutdown.spawnImpl })).rejects.toThrow("already been scheduled")
})

test("restartWindows refuses to run anywhere but Windows", async () => {
  const shutdown = fakeShutdown(0)

  expect(restartWindows({ platform: "linux", spawnImpl: shutdown.spawnImpl })).rejects.toThrow("Windows")
  expect(shutdown.calls).toHaveLength(0)
})
