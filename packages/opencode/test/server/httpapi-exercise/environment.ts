import { Flag } from "@opencode-ai/core/flag/flag"
import { Effect } from "effect"
import fs from "fs"
import path from "path"

const preserveExerciseGlobalRoot = !!process.env.CODEV_HTTPAPI_EXERCISE_GLOBAL
export const exerciseGlobalRoot =
  process.env.CODEV_HTTPAPI_EXERCISE_GLOBAL ??
  path.join(process.env.TMPDIR ?? "/tmp", `opencode-httpapi-global-${process.pid}`)
process.env.XDG_DATA_HOME = path.join(exerciseGlobalRoot, "data")
process.env.XDG_CONFIG_HOME = path.join(exerciseGlobalRoot, "config")
process.env.XDG_STATE_HOME = path.join(exerciseGlobalRoot, "state")
process.env.XDG_CACHE_HOME = path.join(exerciseGlobalRoot, "cache")
process.env.CODEV_DISABLE_SHARE = "true"
export const exerciseConfigDirectory = path.join(exerciseGlobalRoot, "config", "codev")
export const exerciseDataDirectory = path.join(exerciseGlobalRoot, "data", "codev")

// Fork: sharing defaults to disabled, which would 500 the share/unshare
// scenarios. Opt back in via codev.json (global config.json support was
// removed with the codev.json rename; updateGlobal patch-merges keys, so the
// global.config.update scenario cannot clobber this); actual share network
// calls stay stubbed by CODEV_DISABLE_SHARE above.
fs.mkdirSync(exerciseConfigDirectory, { recursive: true })
fs.writeFileSync(path.join(exerciseConfigDirectory, "codev.json"), JSON.stringify({ share: "manual" }, null, 2))

const preserveExerciseDatabase = !!process.env.CODEV_HTTPAPI_EXERCISE_DB
export const exerciseDatabasePath =
  process.env.CODEV_HTTPAPI_EXERCISE_DB ??
  path.join(process.env.TMPDIR ?? "/tmp", `opencode-httpapi-exercise-${process.pid}.db`)
process.env.CODEV_DB = exerciseDatabasePath
Flag.CODEV_DB = exerciseDatabasePath

export const original = {
  CODEV_SERVER_PASSWORD: Flag.CODEV_SERVER_PASSWORD,
  CODEV_SERVER_USERNAME: Flag.CODEV_SERVER_USERNAME,
}

export const cleanupExercisePaths = Effect.promise(async () => {
  const fs = await import("fs/promises")
  if (!preserveExerciseDatabase) {
    await Promise.all(
      [exerciseDatabasePath, `${exerciseDatabasePath}-wal`, `${exerciseDatabasePath}-shm`].map((file) =>
        fs.rm(file, { force: true }).catch(() => undefined),
      ),
    )
  }
  if (!preserveExerciseGlobalRoot)
    await fs.rm(exerciseGlobalRoot, { recursive: true, force: true }).catch(() => undefined)
})
