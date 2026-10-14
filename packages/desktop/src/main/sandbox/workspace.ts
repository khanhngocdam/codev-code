import { mkdir, rm } from "node:fs/promises"
import { posix, win32 } from "node:path"

// The sandbox Work creates for a user who was never asked to name one. Fixed
// rather than generated: there is only ever one of these, the user sees it in
// the server list, and a name it keeps across machines is easier to talk about
// than "sandbox-3f2a".
export const DEFAULT_SANDBOX_NAME = "default-sandbox"

// The project folders the app invents for itself. A sandbox cannot boot without
// a working directory and the simple flow does not ask for one, so this is
// where those live. Nothing is meant to be kept here: the user mounts their
// real folders afterwards, and this one is hidden from them everywhere.
//
// Takes its environment rather than reading Electron, so the Windows branch —
// the one with a reason to exist — is checkable from a machine that is not
// Windows.
export function createSandboxWorkspaces(env: {
  platform: NodeJS.Platform
  localAppData: string | undefined
  userData: string
  appName: string
}) {
  const path = env.platform === "win32" ? win32 : posix
  // Windows deliberately does not use the Electron userData path: that resolves
  // under %APPDATA%, which a roaming profile or folder redirection can point at
  // a UNC share — and the WSL backend reaches a sandbox's project folder
  // through `wslpath`, which cannot translate one. %LOCALAPPDATA% is never
  // redirected that way. It is a bare root, hence the app-name segment the
  // other platforms get for free from userData. An unset LOCALAPPDATA cannot
  // happen on a real install, and is not worth failing a sandbox over if it
  // somehow does.
  const base = env.platform === "win32" && env.localAppData ? path.join(env.localAppData, env.appName) : env.userData
  const root = path.join(base, "sandbox-workspaces")

  return {
    root,
    // Shared read-write into the guest, which is why it is a dedicated
    // subdirectory rather than the app data root — that holds the sandbox's own
    // boot.json, and with it the guest server's password.
    defaultDir: () => path.join(root, DEFAULT_SANDBOX_NAME),

    ensureDefault: async () => {
      const dir = path.join(root, DEFAULT_SANDBOX_NAME)
      await mkdir(dir, { recursive: true })
      return dir
    },

    // Destroying a sandbox clears the provider's own directories, never its
    // project folder — the usual project folder belongs to the user. A
    // placeholder does not, so it goes with the sandbox instead of being left
    // behind in app data where nobody would ever find it.
    //
    // Guarded here rather than at the call site: this deletes a directory tree,
    // and the only paths it may ever delete are ones this module made up. A
    // projectDir the user chose can never match.
    remove: async (dir: string) => {
      if (!dir.startsWith(`${root}${path.sep}`)) return
      await rm(dir, { recursive: true, force: true })
    },
  }
}
