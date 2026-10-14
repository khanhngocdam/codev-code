export type PromptPermissionMode = "auto" | "manual"

export type PromptPermissionAction =
  | { type: "none" }
  | { type: "session"; sessionID: string; auto: boolean }
  | { type: "directory" }

// What picking `next` in the prompt's permission select has to do.
//
// A session takes an explicit override so it stops following its directory's
// default — that is what makes the choice per-session. A draft has no session
// to override yet, so it steers the directory default instead, which is also
// what the session inherits once the draft is sent. The directory side only
// has a toggle, so the no-op guard is what keeps a re-pick of the current mode
// from flipping it the wrong way.
export function permissionModeAction(input: {
  sessionID?: string
  current: PromptPermissionMode
  next: PromptPermissionMode
}): PromptPermissionAction {
  if (input.next === input.current) return { type: "none" }
  if (!input.sessionID) return { type: "directory" }
  return { type: "session", sessionID: input.sessionID, auto: input.next === "auto" }
}
