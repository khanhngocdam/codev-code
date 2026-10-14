import type { Accessor } from "solid-js"

export type UpdaterState =
  | { status: "disabled" }
  | { status: "idle" }
  | { status: "checking" }
  // Found, not fetched: where a check stops when automatic downloading is off.
  // The download is the expensive half, so this is the state that exists for
  // the user to consent to it.
  | { status: "available"; version: string }
  | { status: "downloading"; version: string; percent?: number }
  | { status: "ready"; version: string }
  | { status: "up-to-date" }
  | { status: "installing"; version: string }
  | { status: "error"; message: string }

// Owned by the main process, which is where the update timer runs. The
// renderer only ever renders and edits them.
export type UpdaterPrefs = {
  // Gates the check at launch and the periodic one after it. Never gates a
  // check the user asked for: "Check now" works with this off.
  autoCheck: boolean
  // Whether finding an update also fetches it. Off stops the check at
  // "available" and waits to be told.
  autoDownload: boolean
}

// Checking on, downloading off: the launch check has to run for the update
// prompt to have anything to announce, and it has to stop at "available" for
// that prompt to be an ask rather than a report of a download already spending
// a few hundred megabytes.
export const UPDATER_PREFS_DEFAULT: UpdaterPrefs = { autoCheck: true, autoDownload: false }

export type UpdaterPlatform = {
  state: Accessor<UpdaterState>
  prefs: Accessor<UpdaterPrefs>
  check(): Promise<UpdaterState>
  download(): Promise<UpdaterState>
  // "Update now": one decision covering the download, the install and the
  // restart, so a download that finishes after the user has moved on still
  // installs instead of waiting behind a dialog nobody is looking at.
  downloadAndInstall(): Promise<UpdaterState>
  install(): Promise<void>
  setPrefs(next: Partial<UpdaterPrefs>): Promise<void>
}
