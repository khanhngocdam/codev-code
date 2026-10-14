import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { app } from "electron"

const root = dirname(fileURLToPath(import.meta.url))

// The sandbox providers bind-mount a real dist/node directory into the guest,
// so the server copy inlined into the main bundle via virtual:codev-server
// cannot serve them. Packaged builds ship the directory as the server-bundle
// extraResource (electron-builder.config.ts); dev runs use the workspace build
// the desktop bundle itself was compiled from, so both stay version-locked to
// the running app.
export function serverBundleDir() {
  return app.isPackaged ? join(process.resourcesPath, "server-bundle") : join(root, "../../../opencode/dist/node")
}
