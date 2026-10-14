import { EOL } from "os"
import { win32ConsoleMode, win32InstallCtrlCGuard } from "@opencode-ai/tui/terminal-win32"
import { cmd } from "../cmd"

// Console input mode bits (wincon.h). ENABLE_PROCESSED_INPUT is the one that
// decides ctrl+c's fate: set, the console turns it into a CTRL_C_EVENT for
// every process attached to the console; clear, it arrives as ordinary input
// and the TUI's own double-ctrl+c exit handles it.
const MODE_FLAGS = {
  ENABLE_PROCESSED_INPUT: 0x0001,
  ENABLE_LINE_INPUT: 0x0002,
  ENABLE_ECHO_INPUT: 0x0004,
  ENABLE_WINDOW_INPUT: 0x0008,
  ENABLE_MOUSE_INPUT: 0x0010,
  ENABLE_INSERT_MODE: 0x0020,
  ENABLE_QUICK_EDIT_MODE: 0x0040,
  ENABLE_EXTENDED_FLAGS: 0x0080,
  ENABLE_VIRTUAL_TERMINAL_INPUT: 0x0200,
}

export const ConsoleCommand = cmd({
  command: "console",
  describe: "report the console input mode and ctrl+c guard status (Windows)",
  builder: (yargs) =>
    yargs.option("json", {
      type: "boolean",
      default: false,
      describe: "emit the report as JSON",
    }),
  handler(args) {
    const report = collect()
    process.stdout.write((args.json ? JSON.stringify(report, null, 2) : format(report)) + EOL)
  },
})

function collect() {
  const terminal = process.env.WT_SESSION
    ? "Windows Terminal"
    : (process.env.TERM_PROGRAM ?? process.env.TERM ?? "unknown")
  const base = { platform: process.platform, terminal, tty: Boolean(process.stdin.isTTY) }
  if (process.platform !== "win32") return { ...base, applicable: false as const }

  // Read, install the real guard, read again, unhook, read again. This is the
  // exact sequence the tui command runs at startup and exit, so a console the
  // guard cannot actually tame shows ENABLE_PROCESSED_INPUT still set in the
  // `guarded` sample instead of cleared.
  const before = win32ConsoleMode()
  const unguard = win32InstallCtrlCGuard()
  const guarded = win32ConsoleMode()
  unguard?.()
  const restored = win32ConsoleMode()

  return {
    ...base,
    applicable: true as const,
    // The guard's own preconditions, split so a failure names itself: no ffi
    // means dlopen or GetConsoleMode failed, guard-not-installed on top of
    // working ffi means it bailed before hooking.
    ffi: before !== undefined,
    guardInstalled: unguard !== undefined,
    mode: { before: hex(before), guarded: hex(guarded), restored: hex(restored) },
    flags: { before: names(before), guarded: names(guarded), restored: names(restored) },
    processedInput: {
      before: processedInput(before),
      guarded: processedInput(guarded),
      restored: processedInput(restored),
    },
    // The headline: ctrl+c reaches the TUI as a keypress rather than as a
    // console break only when the guard clears this bit.
    guardEffective: processedInput(guarded) === false,
  }
}

function hex(mode: number | undefined) {
  if (mode === undefined) return null
  return `0x${mode.toString(16).padStart(4, "0")}`
}

function names(mode: number | undefined) {
  if (mode === undefined) return null
  return Object.entries(MODE_FLAGS)
    .filter(([, bit]) => (mode & bit) !== 0)
    .map(([name]) => name)
}

function processedInput(mode: number | undefined) {
  if (mode === undefined) return null
  return (mode & MODE_FLAGS.ENABLE_PROCESSED_INPUT) !== 0
}

function format(report: ReturnType<typeof collect>) {
  const lines = [
    `platform:   ${report.platform}`,
    `terminal:   ${report.terminal}`,
    `stdin tty:  ${report.tty ? "yes" : "no"}`,
  ]
  if (!report.applicable) {
    lines.push("", "The ctrl+c guard is Windows-only; nothing to check on this platform.")
    return lines.join(EOL)
  }

  const state = (value: boolean | null) => (value === null ? "unknown" : value ? "set" : "clear")
  lines.push(
    `kernel32:   ${report.ffi ? "loaded" : "UNAVAILABLE (dlopen or GetConsoleMode failed)"}`,
    `guard:      ${report.guardInstalled ? "installed" : "NOT INSTALLED"}`,
    `mode:       ${report.mode.before} -> ${report.mode.guarded} (guarded) -> ${report.mode.restored} (restored)`,
    `processed:  ${state(report.processedInput.before)} -> ${state(report.processedInput.guarded)} -> ${state(report.processedInput.restored)}`,
    "",
    report.guardEffective
      ? "ctrl+c guard is working: ctrl+c reaches the TUI as a keypress."
      : "ctrl+c guard is NOT working: ctrl+c will reach this console as a break event, " +
          "which can strand the cmd.exe shims in the launch chain at 'Terminate batch job (Y/N)?'.",
  )
  return lines.join(EOL)
}
