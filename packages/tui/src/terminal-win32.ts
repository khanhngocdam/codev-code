import { dlopen, ptr } from "bun:ffi"
import type { ReadStream } from "node:tty"

const STD_INPUT_HANDLE = -10
const STD_OUTPUT_HANDLE = -11
const ENABLE_PROCESSED_INPUT = 0x0001
const TMPF_TRUETYPE = 0x04
// CONSOLE_FONT_INFOEX: cbSize u32, nFont u32, dwFontSize 2×i16, FontFamily u32,
// FontWeight u32, FaceName wchar[32]. FontFamily sits at byte offset 12.
const CONSOLE_FONT_INFOEX_SIZE = 84
const FONT_FAMILY_OFFSET = 12

const kernel = () =>
  dlopen("kernel32.dll", {
    GetStdHandle: { args: ["i32"], returns: "ptr" },
    GetConsoleMode: { args: ["ptr", "ptr"], returns: "i32" },
    SetConsoleMode: { args: ["ptr", "u32"], returns: "i32" },
    FlushConsoleInputBuffer: { args: ["ptr"], returns: "i32" },
    GetCurrentConsoleFontEx: { args: ["ptr", "i32", "ptr"], returns: "i32" },
  })

let k32: ReturnType<typeof kernel> | undefined

function load() {
  if (process.platform !== "win32") return false
  try {
    k32 ??= kernel()
    return true
  } catch {
    return false
  }
}

/**
 * Clear ENABLE_PROCESSED_INPUT on the console stdin handle.
 */
export function win32DisableProcessedInput() {
  if (process.platform !== "win32") return
  if (!process.stdin.isTTY) return
  if (!load()) return

  const handle = k32!.symbols.GetStdHandle(STD_INPUT_HANDLE)
  const buf = new Uint32Array(1)
  if (k32!.symbols.GetConsoleMode(handle, ptr(buf)) === 0) return

  const mode = buf[0]!
  if ((mode & ENABLE_PROCESSED_INPUT) === 0) return
  k32!.symbols.SetConsoleMode(handle, mode & ~ENABLE_PROCESSED_INPUT)
}

/**
 * Discard any queued console input (mouse events, key presses, etc.).
 */
export function win32FlushInputBuffer() {
  if (process.platform !== "win32") return
  if (!process.stdin.isTTY) return
  if (!load()) return

  const handle = k32!.symbols.GetStdHandle(STD_INPUT_HANDLE)
  k32!.symbols.FlushConsoleInputBuffer(handle)
}

/**
 * Current console input mode, read through the same kernel32 handle the guard
 * uses. Undefined means the guard could not read it either — not win32, not a
 * TTY, or the dlopen/GetConsoleMode call failed.
 */
export function win32ConsoleMode() {
  if (process.platform !== "win32") return
  if (!process.stdin.isTTY) return
  if (!load()) return

  const buf = new Uint32Array(1)
  if (k32!.symbols.GetConsoleMode(k32!.symbols.GetStdHandle(STD_INPUT_HANDLE), ptr(buf)) === 0) return
  return buf[0]!
}

/**
 * True when stdout is a legacy console (conhost) window rendering with a
 * raster font.
 *
 * Raster fonts can only draw characters from the OEM code page, so even a
 * correctly written Unicode buffer is best-fit converted at draw time — every
 * character outside the code page shows as "?" (Vietnamese diacritics, CJK,
 * box drawing). The env guards skip hosts that render fine regardless of the
 * reported font: Windows Terminal sets WT_SESSION, and other modern hosts
 * (VS Code, mintty, ssh) set TERM_PROGRAM or TERM, which conhost never does.
 */
export function win32RasterFontConsole() {
  if (process.platform !== "win32") return false
  if (!process.stdout.isTTY) return false
  if (process.env.WT_SESSION || process.env.TERM_PROGRAM || process.env.TERM) return false
  if (!load()) return false

  const info = new Uint8Array(CONSOLE_FONT_INFOEX_SIZE)
  const view = new DataView(info.buffer)
  view.setUint32(0, CONSOLE_FONT_INFOEX_SIZE, true)
  const handle = k32!.symbols.GetStdHandle(STD_OUTPUT_HANDLE)
  if (k32!.symbols.GetCurrentConsoleFontEx(handle, 0, ptr(info)) === 0) return false
  return (view.getUint32(FONT_FAMILY_OFFSET, true) & TMPF_TRUETYPE) === 0
}

let unhook: (() => void) | undefined

/**
 * Keep ENABLE_PROCESSED_INPUT disabled.
 *
 * On Windows, Ctrl+C becomes a CTRL_C_EVENT (instead of stdin input) when
 * ENABLE_PROCESSED_INPUT is set. Various runtimes can re-apply console modes
 * (sometimes on a later tick), and the flag is console-global, not per-process.
 *
 * We combine:
 * - A `setRawMode(...)` hook to re-clear after known raw-mode toggles.
 * - A low-frequency poll as a backstop for native/external mode changes.
 */
export function win32InstallCtrlCGuard() {
  if (process.platform !== "win32") return
  if (!process.stdin.isTTY) return
  if (!load()) return
  if (unhook) return unhook

  const stdin = process.stdin as ReadStream
  const original = stdin.setRawMode

  const handle = k32!.symbols.GetStdHandle(STD_INPUT_HANDLE)
  const buf = new Uint32Array(1)

  if (k32!.symbols.GetConsoleMode(handle, ptr(buf)) === 0) return
  const initial = buf[0]!

  const enforce = () => {
    if (k32!.symbols.GetConsoleMode(handle, ptr(buf)) === 0) return
    const mode = buf[0]!
    if ((mode & ENABLE_PROCESSED_INPUT) === 0) return
    k32!.symbols.SetConsoleMode(handle, mode & ~ENABLE_PROCESSED_INPUT)
  }

  // Some runtimes can re-apply console modes on the next tick; enforce twice.
  const later = () => {
    enforce()
    setImmediate(enforce)
  }

  let wrapped: ReadStream["setRawMode"] | undefined

  if (typeof original === "function") {
    wrapped = (mode: boolean) => {
      const result = original.call(stdin, mode)
      later()
      return result
    }

    stdin.setRawMode = wrapped
  }

  // Ensure it's cleared immediately too (covers any earlier mode changes).
  later()

  const interval = setInterval(enforce, 100)
  interval.unref()

  let done = false
  unhook = () => {
    if (done) return
    done = true

    clearInterval(interval)
    if (wrapped && stdin.setRawMode === wrapped) {
      stdin.setRawMode = original
    }

    k32!.symbols.SetConsoleMode(handle, initial)
    unhook = undefined
  }

  return unhook
}
