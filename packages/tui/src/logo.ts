// Fork: "codev" wordmark ("co" + "dev"), same pixel font and shadow marks as
// upstream's "open" + "code".
export const logo = {
  left: ["         ", "█▀▀▀ █▀▀█", "█___ █__█", "▀▀▀▀ ▀▀▀▀"],
  right: ["   ▄          ", "█▀▀█ █▀▀█ █__█", "█__█ █^^^ █__█", "▀▀▀▀ ▀▀▀▀  ▀▀ "],
}

// Fork: the landing-page brand palette (codev-landing-page app/globals.css —
// --color-brand-navy / --color-brand-red). The wordmark draws "co" in navy and
// "dev" in red, matching codev-landing-page app/components/PixelWordmark.tsx.
export const brand = {
  navy: "#19224c",
  red: "#ee0033",
}

// Fork: the lowercase "codev" wordmark with the shadow marks substituted to
// glyphs, kept split into its two halves so each takes its own brand color.
const substituteMarks = (line: string) =>
  Array.from(line, (char) =>
    char === "_" ? " " : char === "^" || char === "~" ? "▀" : char === "," ? "▄" : char,
  ).join("")
export const wordmarkHalves = logo.left.map((line, index) => ({
  left: substituteMarks(line),
  right: substituteMarks(logo.right[index] ?? ""),
}))

// Fork: the wordmark composed into plain lines, for banners that cannot color
// the halves separately.
export const wordmark = wordmarkHalves.map((row) => `${row.left} ${row.right}`)

// Fork: ANSI-colored lowercase wordmark for CLI banners, matching the landing
// page wordmark: bold, no drop shadow, with "dev" in the brand red. "co" keeps
// the terminal's default foreground — the CLI banner cannot detect light vs
// dark, and the default foreground is the readable counterpart of the landing
// page's navy-on-white / white-on-dark.
export function ansiWordmark(pad = "") {
  const reset = "\x1b[0m"
  const bold = "\x1b[1m"
  // brand.red as truecolor.
  const red = "\x1b[1m\x1b[38;2;238;0;51m"
  return wordmarkHalves.map((row) => `${pad}${bold}${row.left}${reset} ${red}${row.right}${reset}`)
}

// Fork: the "c" of the codev wordmark, drawn as the compact badge on the
// `codev --mini` entry and exit splashes. Upstream badges those with the "o" of
// the `go` mark below, which is still the background pulse's wordmark. The
// interior shadow-fill marks (`_`) are stripped to spaces so the badge is a
// flat brand-colored outline with no shadow.
export const badge = logo.left.slice(1).map((line) => line.slice(0, 4).replaceAll("_", " "))

export const go = {
  left: ["    ", "█▀▀▀", "█_^█", "▀▀▀▀"],
  right: ["    ", "█▀▀█", "█__█", "▀▀▀▀"],
}

export const marks = "_^~,"
