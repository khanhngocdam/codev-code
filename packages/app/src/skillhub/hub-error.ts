import type { SkillStackErrorCode } from "@opencode-ai/sdk/v2/client"

// The server answers Skill Hub failures with a SkillHubError carrying a
// machine-readable code the dialogs key their UI off (`already-installed`
// drives an overwrite offer, `auth` a sign-in prompt, `network` the
// hub-unreachable state); anything else on the wire still carries a message.
export function hubError(error: unknown): { code: SkillStackErrorCode; message: string } {
  if (typeof error === "object" && error !== null && "_tag" in error && error._tag === "SkillHubError") {
    const typed = error as unknown as { code: SkillStackErrorCode; message: string }
    return { code: typed.code, message: typed.message }
  }
  const message =
    typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
      ? error.message
      : String(error)
  return { code: "unknown", message }
}
