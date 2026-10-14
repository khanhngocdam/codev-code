import { execFile, spawn } from "node:child_process"
import { openSync, closeSync } from "node:fs"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { promisify } from "node:util"

// Fork: macOS updates for builds Squirrel.Mac refuses to install.
//
// electron-updater hands a downloaded update to Squirrel.Mac (ShipIt), which
// validates the new bundle against the running app's designated requirement
// before swapping it in. That requirement needs a real signing identity: an
// unsigned or ad-hoc signed build fails with "code object is not signed at
// all" (or a cdhash mismatch), and the failure arrives on an event nobody
// shows, so "Install and restart" silently does nothing. Windows verifies no
// signature (verifyUpdateCodeSignature: false) and AppImage just replaces the
// file, which is why only macOS is affected.
//
// Fleet builds are made without an Apple Developer ID, so this module does
// what ShipIt would have: extract the zip electron-updater already fetched
// and verified (sha512 against latest-mac.yml), stage the new bundle next to
// the installed one, and once the app has exited, rename the two and launch
// the new one. Everything that can fail — no room, no permission, no .app in
// the archive — happens while the app is still running, so a failure is an
// error the user can read rather than a dead app.

const execFileAsync = promisify(execFile)

export type CodeSignature = "signed" | "adhoc" | "unsigned"

// `codesign --display --verbose=2` reports on stderr and exits non-zero for
// an unsigned bundle; both streams are folded into one report by the caller.
export function parseCodeSignature(report: string): CodeSignature {
  if (/code object is not signed at all/.test(report)) return "unsigned"
  if (/^Signature=adhoc$/m.test(report)) return "adhoc"
  if (/^Authority=/m.test(report)) return "signed"
  return "unsigned"
}

export async function readCodeSignature(appPath: string) {
  const report = await execFileAsync("codesign", ["--display", "--verbose=2", appPath]).then(
    (result) => result.stderr + result.stdout,
    (error: { stderr?: string; stdout?: string }) => (error.stderr ?? "") + (error.stdout ?? ""),
  )
  return parseCodeSignature(report)
}

// Contents/MacOS/<exe> → <name>.app
export function appBundlePath(execPath = process.execPath) {
  return resolve(execPath, "../../..")
}

export function stagedBundlePath(appPath: string) {
  return join(dirname(appPath), `.${basename(appPath)}.update`)
}

// Extracts the update and moves its bundle beside the installed one. A stale
// stage from an earlier attempt is replaced, so a crash mid-way self-heals on
// the next click. `ditto` rather than a JS unzipper: it is what Finder uses,
// so symlinks, permissions, and resource forks inside the bundle survive.
export async function stageMacUpdate(input: { zip: string; app: string }) {
  const scratch = await mkdtemp(join(tmpdir(), "codev-update-"))
  try {
    await execFileAsync("ditto", ["-x", "-k", input.zip, scratch])
    const name = (await readdir(scratch)).find((entry) => entry.endsWith(".app"))
    if (!name) throw new Error(`No application bundle found in ${basename(input.zip)}`)
    const staged = stagedBundlePath(input.app)
    await rm(staged, { recursive: true, force: true })
    // /bin/mv copies when the temp dir sits on another volume; fs.rename would
    // fail with EXDEV.
    await execFileAsync("mv", [join(scratch, name), staged])
    return staged
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

// Detached shell that waits for the app to exit, swaps the bundles with two
// renames (the old one is kept until the new one is in place, so a failed
// second rename restores it), drops the quarantine flag the new files never
// had anyway, and relaunches. Output goes to `log`; nothing here can report
// back to the app, which is gone by then.
const swapScript = `
set -u
app="$1"; staged="$2"; pid="$3"; zip="$4"; relaunch="$5"
i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 300 ]; then echo "timed out waiting for pid $pid to exit"; exit 1; fi
  sleep 0.2
done
old="$app.old.$$"
mv "$app" "$old" || { echo "could not move aside $app"; exit 1; }
if ! mv "$staged" "$app"; then
  echo "could not move $staged into place; restoring"
  mv "$old" "$app"
  exit 1
fi
rm -rf "$old"
rm -f "$zip"
xattr -dr com.apple.quarantine "$app" 2>/dev/null || true
echo "installed $app"
if [ "$relaunch" = "1" ]; then open "$app"; fi
`

export function swapMacUpdate(input: {
  app: string
  staged: string
  zip: string
  pid: number
  log: string
  relaunch?: boolean
}) {
  const fd = openSync(input.log, "a")
  const child = spawn(
    "/bin/sh",
    [
      "-c",
      swapScript,
      "codev-update",
      input.app,
      input.staged,
      String(input.pid),
      input.zip,
      input.relaunch === false ? "0" : "1",
    ],
    { detached: true, stdio: ["ignore", fd, fd] },
  )
  closeSync(fd)
  child.unref()
  return child
}
