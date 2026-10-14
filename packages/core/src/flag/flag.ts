import { Config } from "effect"

export function truthy(key: string) {
  const value = process.env[key]?.toLowerCase()
  return value === "true" || value === "1"
}

const copy = process.env["CODEV_EXPERIMENTAL_DISABLE_COPY_ON_SELECT"]
const fff = process.env["CODEV_DISABLE_FFF"]

function enabledByExperimental(key: string) {
  return process.env[key] === undefined ? truthy("CODEV_EXPERIMENTAL") : truthy(key)
}

export const Flag = {
  OTEL_EXPORTER_OTLP_ENDPOINT: process.env["OTEL_EXPORTER_OTLP_ENDPOINT"],
  OTEL_EXPORTER_OTLP_HEADERS: process.env["OTEL_EXPORTER_OTLP_HEADERS"],

  CODEV_AUTO_HEAP_SNAPSHOT: truthy("CODEV_AUTO_HEAP_SNAPSHOT"),
  CODEV_GIT_BASH_PATH: process.env["CODEV_GIT_BASH_PATH"],
  CODEV_CONFIG: process.env["CODEV_CONFIG"],
  CODEV_CONFIG_CONTENT: process.env["CODEV_CONFIG_CONTENT"],
  CODEV_DISABLE_AUTOUPDATE: truthy("CODEV_DISABLE_AUTOUPDATE"),
  CODEV_ALWAYS_NOTIFY_UPDATE: truthy("CODEV_ALWAYS_NOTIFY_UPDATE"),
  CODEV_DISABLE_PRUNE: truthy("CODEV_DISABLE_PRUNE"),
  CODEV_DISABLE_TERMINAL_TITLE: truthy("CODEV_DISABLE_TERMINAL_TITLE"),
  CODEV_SHOW_TTFD: truthy("CODEV_SHOW_TTFD"),
  CODEV_DISABLE_AUTOCOMPACT: truthy("CODEV_DISABLE_AUTOCOMPACT"),
  CODEV_DISABLE_MODELS_FETCH: truthy("CODEV_DISABLE_MODELS_FETCH"),
  CODEV_DISABLE_MOUSE: truthy("CODEV_DISABLE_MOUSE"),
  CODEV_FAKE_VCS: process.env["CODEV_FAKE_VCS"],
  CODEV_SERVER_PASSWORD: process.env["CODEV_SERVER_PASSWORD"],
  CODEV_SERVER_USERNAME: process.env["CODEV_SERVER_USERNAME"],
  CODEV_DISABLE_FFF: fff === undefined ? process.platform === "win32" : truthy("CODEV_DISABLE_FFF"),

  // Experimental
  CODEV_EXPERIMENTAL_FILEWATCHER: Config.boolean("CODEV_EXPERIMENTAL_FILEWATCHER").pipe(Config.withDefault(false)),
  CODEV_EXPERIMENTAL_DISABLE_FILEWATCHER: Config.boolean("CODEV_EXPERIMENTAL_DISABLE_FILEWATCHER").pipe(
    Config.withDefault(false),
  ),
  CODEV_EXPERIMENTAL_DISABLE_COPY_ON_SELECT:
    copy === undefined ? process.platform === "win32" : truthy("CODEV_EXPERIMENTAL_DISABLE_COPY_ON_SELECT"),
  CODEV_MODELS_URL: process.env["CODEV_MODELS_URL"],
  CODEV_MODELS_PATH: process.env["CODEV_MODELS_PATH"],
  CODEV_DB: process.env["CODEV_DB"],
  CODEV_SQLITE_SYNCHRONOUS: process.env["CODEV_SQLITE_SYNCHRONOUS"],

  CODEV_WORKSPACE_ID: process.env["CODEV_WORKSPACE_ID"],
  CODEV_EXPERIMENTAL_WORKSPACES: enabledByExperimental("CODEV_EXPERIMENTAL_WORKSPACES"),

  // Evaluated at access time (not module load) because tests, the CLI, and
  // external tooling set these env vars at runtime.
  get CODEV_DISABLE_PROJECT_CONFIG() {
    return truthy("CODEV_DISABLE_PROJECT_CONFIG")
  },
  get CODEV_EXPERIMENTAL_REFERENCES() {
    return enabledByExperimental("CODEV_EXPERIMENTAL_REFERENCES")
  },
  get CODEV_TUI_CONFIG() {
    return process.env["CODEV_TUI_CONFIG"]
  },
  get CODEV_CONFIG_DIR() {
    return process.env["CODEV_CONFIG_DIR"]
  },
  get CODEV_PURE() {
    return truthy("CODEV_PURE")
  },
  get CODEV_PERMISSION() {
    return process.env["CODEV_PERMISSION"]
  },
  get CODEV_PLUGIN_META_FILE() {
    return process.env["CODEV_PLUGIN_META_FILE"]
  },
  get CODEV_CLIENT() {
    return process.env["CODEV_CLIENT"] ?? "cli"
  },
}
