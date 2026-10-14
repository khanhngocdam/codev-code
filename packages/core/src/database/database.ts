export * as Database from "./database"

import { EffectDrizzleSqlite } from "@opencode-ai/effect-drizzle-sqlite"
import { layer as sqliteLayer } from "#sqlite"
import { Context, Effect, Layer } from "effect"
import { Global } from "../global"
import { Flag } from "../flag/flag"
import { isAbsolute, join } from "path"
import { DatabaseMigration } from "./migration"
import { InstallationChannel } from "../installation/version"
import { makeGlobalNode } from "../effect/app-node"

const makeDatabase = EffectDrizzleSqlite.makeWithDefaults()
type DatabaseShape = Effect.Success<typeof makeDatabase>

export interface Interface {
  db: DatabaseShape
}

export class Service extends Context.Service<Service, Interface>()("@opencode/v2/storage/Database") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = yield* makeDatabase

    yield* db.run("PRAGMA journal_mode = WAL")
    yield* db.run(`PRAGMA synchronous = ${synchronous()}`)
    yield* db.run("PRAGMA busy_timeout = 5000")
    yield* db.run("PRAGMA cache_size = -64000")
    yield* db.run("PRAGMA foreign_keys = ON")
    yield* db.run("PRAGMA wal_checkpoint(PASSIVE)")
    yield* DatabaseMigration.apply(db)

    return { db }
  }).pipe(Effect.orDie),
)

export function layerFromPath(filename: string) {
  return layer.pipe(Layer.provide(sqliteLayer({ filename })))
}

// WAL + NORMAL survives a process crash but not the machine going away: those
// commits are only in the page cache until the next checkpoint. That is the
// normal case for a sandbox guest, whose stop cuts the VM's power, so those
// guests ask for FULL through this. Whitelisted because it lands in a PRAGMA.
const SYNCHRONOUS = new Set(["OFF", "NORMAL", "FULL", "EXTRA"])

function synchronous() {
  const requested = Flag.CODEV_SQLITE_SYNCHRONOUS?.toUpperCase()
  return requested && SYNCHRONOUS.has(requested) ? requested : "NORMAL"
}

export function path() {
  if (Flag.CODEV_DB) {
    if (Flag.CODEV_DB === ":memory:" || isAbsolute(Flag.CODEV_DB)) return Flag.CODEV_DB
    return join(Global.Path.data, Flag.CODEV_DB)
  }
  if (
    ["latest", "beta", "prod"].includes(InstallationChannel) ||
    process.env.CODEV_DISABLE_CHANNEL_DB === "1" ||
    process.env.CODEV_DISABLE_CHANNEL_DB === "true"
  )
    return join(Global.Path.data, "opencode.db")
  return join(Global.Path.data, `opencode-${InstallationChannel.replace(/[^a-zA-Z0-9._-]/g, "-")}.db`)
}

export const node = makeGlobalNode({ service: Service, layer: layerFromPath(path()), deps: [] })
