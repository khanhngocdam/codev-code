// The terminal and the exported log files receive renderer console output
// through Chromium's console-message event (electron-log's spyRendererConsole
// in src/main/logging.ts), which flattens every non-string argument to
// "[object Object]" before the main process ever sees it. Serialize structured
// arguments up front so the forwarded line carries the data; devtools shows
// the same JSON text.
const MAX_ARG_LENGTH = 8_192

export function installConsoleFormatting() {
  for (const level of ["debug", "log", "info", "warn", "error"] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => original(...args.map(formatConsoleArg))
  }
}

export function formatConsoleArg(arg: unknown) {
  if (arg === null || arg === undefined) return arg
  if (typeof arg === "string" || typeof arg === "number" || typeof arg === "boolean") return arg
  // A throwing getter or unserializable exotic object must not break logging.
  try {
    const json = JSON.stringify(arg, makeReplacer())
    if (json === undefined) return String(arg)
    if (json.length > MAX_ARG_LENGTH) return `${json.slice(0, MAX_ARG_LENGTH)}… (${json.length} chars)`
    return json
  } catch {
    return String(arg)
  }
}

function makeReplacer() {
  const seen = new WeakSet<object>()
  return (_key: string, value: unknown) => {
    if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack }
    if (typeof value === "bigint" || typeof value === "function" || typeof value === "symbol") return String(value)
    if (typeof value === "object" && value !== null) {
      if (seen.has(value)) return "[circular]"
      seen.add(value)
    }
    return value
  }
}
