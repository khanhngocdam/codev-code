import type { SandboxJob } from "./types"

// What an in-flight create is doing, for the Add sandbox dialog's status line.
//
// The job carries progress for fetching the image and nothing else, so the
// phase has to be read from what that progress is *not* saying: a report that
// has reached its total, or no report at all, means the fetch is done (or was
// never needed) and the slow part — unpacking and building the sandbox — is
// under way. Getting this wrong leaves the dialog claiming to download a file
// it already has, or one the user supplied from their own disk.
export type SandboxCreatePhase = "idle" | "queued" | "downloading" | "creating"

export function sandboxCreatePhase(input: { adding: boolean; job?: SandboxJob }): SandboxCreatePhase {
  if (!input.adding) return "idle"
  if (input.job?.status === "queued") return "queued"
  const reported = input.job?.progress
  return reported && reported.bytes < reported.totalBytes ? "downloading" : "creating"
}
