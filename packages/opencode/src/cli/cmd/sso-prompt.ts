import readline from "node:readline"
import { loadAuth, login, silentSso, type AuthData } from "@codev/gateway"
import * as prompts from "@clack/prompts"
import open from "open"
import { EOL } from "os"

// Fork-only: the clack-flavored interactive SSO sign-in shared by `codev
// upload` and `codev skill push`. Browser + loopback, with a paste-back
// fallback for machines whose browser can't reach back.

// Silent session first (cached or refreshable); otherwise the full browser
// login. `afterLogin` runs best-effort on a fresh login only — upload uses it
// to refresh the cached CoDev config so the first attempt doesn't have to
// fail-and-retry just to learn the backend coordinates (hub ensureAuth parity).
export async function interactiveAuth(
  spinner: ReturnType<typeof prompts.spinner>,
  options: { afterLogin?: (auth: AuthData) => Promise<void> } = {},
): Promise<AuthData | null> {
  const cached = loadAuth() ?? (await silentSso())
  if (cached) return cached

  spinner.message("Signing in...")
  let rl: readline.Interface | undefined
  try {
    const auth = await login({
      onLog: (msg) => spinner.message(msg),
      onReady: (openBrowser, url, submitManualCode) => {
        // The copy hint is only offered when the paste prompt below actually
        // runs — without a TTY there is no keystroke to press, and advertising
        // one would be a dead end. The URL itself still works either way: the
        // browser redirects to the loopback callback and sign-in completes.
        const copyHint = process.stdin.isTTY ? ' (press "c" then Enter to copy)' : ""
        prompts.log.info(`If your browser didn't open, sign in here${copyHint}:${EOL}${url}`)
        openBrowser()
        rl = startPasteBack(submitManualCode, url)
      },
      openUrl: (url) => open(url),
    })
    try {
      await options.afterLogin?.(auth)
    } catch {
      // Best-effort — callers cope with the follow-up work not having run.
    }
    return auth
  } finally {
    rl?.close()
  }
}

// Paste-back fallback: when the loopback callback can't reach us (no browser
// on this machine, or it opened elsewhere), the SSO success page shows a code
// the user can paste here instead. Runs alongside the loopback wait — whichever
// completes first wins, and login()'s promise resolving closes the prompt.
//
// A lone "c" copies the sign-in URL instead of submitting (hub parity — its
// install wizard offers the same shortcut). Safe to overload: a real pasted
// callback code arrives as one long string and never settles on a bare "c".
// Unlike the hub's raw-mode TUI this prompt is line-buffered, so the copy
// needs an Enter — which is what the caller's hint says.
function startPasteBack(submit: (pasted: string) => string | null, url: string): readline.Interface | undefined {
  if (!process.stdin.isTTY) return undefined
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr })
  const ask = () => {
    rl.question("After signing in, paste the code shown here: ", (answer) => {
      const action = pasteBackAction(answer)
      if (action === "ignore") return ask()
      if (action === "copy") {
        copyToClipboard(url)
        process.stderr.write(`Copied the sign-in URL to your clipboard.${EOL}`)
        return ask()
      }
      const error = submit(answer.trim())
      if (error) {
        process.stderr.write(error + EOL)
        ask()
      }
    })
  }
  ask()
  return rl
}

// What a line typed at the paste-back prompt means. Overloading "c" onto the
// field the code is pasted into is safe because a real callback code is one
// long string that never settles on a bare "c" — the same reasoning the hub's
// install wizard uses for its copy shortcut. Case-insensitive: the hint says
// "c" but users type what the hub prints, which is "C".
export type PasteBackAction = "ignore" | "copy" | "submit"

export function pasteBackAction(answer: string): PasteBackAction {
  const trimmed = answer.trim()
  if (!trimmed) return "ignore"
  if (trimmed.toLowerCase() === "c") return "copy"
  return "submit"
}

// Best-effort clipboard write via the OSC 52 terminal escape (hub
// lib/clipboard.ts parity). Widely supported — iTerm2, kitty, recent xterm,
// Windows Terminal, tmux with `set-clipboard on` — and terminals that don't
// understand it silently drop the sequence, leaving the printed URL as the
// manual fallback. Write-only: we never read the clipboard, so nothing the
// user already copied is captured. Deliberately not @opencode-ai/tui's
// clipboard helper: that module is not in the package's export map, and
// reaching it would mean editing an upstream manifest for a one-line escape.
function copyToClipboard(text: string): void {
  // OSC (ESC ]) 52 ; c (clipboard selection) ; <base64> ; BEL.
  process.stderr.write(`\x1b]52;c;${Buffer.from(text, "utf-8").toString("base64")}\x07`)
}
