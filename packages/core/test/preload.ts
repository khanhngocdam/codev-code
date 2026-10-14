import path from "path"
import fs from "fs"
import os from "os"

process.env.CODEV_DB = ":memory:"
process.env.CODEV_MODELS_PATH = path.join(import.meta.dir, "plugin", "fixtures", "models-dev.json")
process.env.CODEV_DISABLE_MODELS_FETCH = "true"
// Redirect the XDG cache (Global.Path.cache / Global.Path.bin) into a fresh
// temp dir so tests never read or clobber the developer's real ~/.cache/codev
// — ripgrep-binary.test.ts writes fake bytes at the rg target path. Must
// happen here: xdg-basedir snapshots env when first imported, and bun runs
// the whole suite in one process.
process.env.XDG_CACHE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "codev-test-cache-"))
