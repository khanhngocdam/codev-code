import { readFileSync } from "node:fs"
import solidPlugin from "vite-plugin-solid"
import tailwindcss from "@tailwindcss/vite"
import { fileURLToPath } from "url"

const theme = fileURLToPath(new URL("./public/oc-theme-preload.js", import.meta.url))

// Absolute so it resolves from any consumer's root (the desktop renderer's is
// src/renderer); forward slashes because optimizeDeps.entries is a fast-glob
// pattern, which rejects backslashes.
const markdownWorker = fileURLToPath(
  new URL("../session-ui/src/components/markdown.worker.ts", import.meta.url),
).replaceAll("\\", "/")

const channel = (() => {
  const raw = process.env.CODEV_CHANNEL
  if (raw === "dev" || raw === "beta" || raw === "prod") return raw
  if (process.env.CODEV_CHANNEL === "latest") return "prod"
  return "dev"
})()

/**
 * @type {import("vite").PluginOption}
 */
export default [
  {
    name: "opencode-desktop:config",
    config() {
      return {
        resolve: {
          alias: {
            "@": fileURLToPath(new URL("./src", import.meta.url)),
          },
        },
        define: {
          "import.meta.env.VITE_CODEV_CHANNEL": JSON.stringify(channel),
        },
        worker: {
          format: "es",
        },
        optimizeDeps: {
          // Vite's startup dep scanner does not crawl `?worker&url` entries,
          // so the markdown worker's deps (@shikijs/stream, katex, marked,
          // marked-shiki, remend) were only discovered on the first markdown
          // render — a mid-session re-optimize that full-page reloads the app
          // in dev (e.g. resetting a Skill Hub search). Scanning the worker as
          // an extra entry pre-bundles them at startup. "index.html" restates
          // the default entry, which setting `entries` would otherwise drop.
          entries: ["index.html", markdownWorker],
        },
      }
    },
  },
  {
    name: "opencode-desktop:theme-preload",
    transformIndexHtml(html) {
      return html.replace(
        '<script id="oc-theme-preload-script" src="/oc-theme-preload.js"></script>',
        `<script id="oc-theme-preload-script">${readFileSync(theme, "utf8")}</script>`,
      )
    },
  },
  tailwindcss(),
  solidPlugin(),
]
