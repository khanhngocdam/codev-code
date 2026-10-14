import { beforeEach, describe, expect, test } from "bun:test"
import { renameLegacyLocalStorage } from "./storage-rebrand"

class MemoryStorage implements Storage {
  private values = new Map<string, string>()

  clear() {
    this.values.clear()
  }

  get length() {
    return this.values.size
  }

  key(index: number) {
    return Array.from(this.values.keys())[index] ?? null
  }

  getItem(key: string) {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    this.values.set(key, value)
  }

  removeItem(key: string) {
    this.values.delete(key)
  }
}

const storage = new MemoryStorage()

beforeEach(() => {
  storage.clear()
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true })
})

describe("storage rebrand", () => {
  test("renames pre-rebrand keys and leaves the rest alone", () => {
    storage.setItem("opencode.global.dat:server", '{"list":[]}')
    storage.setItem("opencode.workspace.home-foo.abc.dat:workspace:layout", '"wide"')
    storage.setItem("opencode.settings.dat:defaultServerUrl", "http://localhost:4096")
    storage.setItem("legacy.direct.key", '{"value":1}')

    renameLegacyLocalStorage()

    expect(Array.from({ length: storage.length }, (_, index) => storage.key(index)).sort()).toEqual([
      "codev.global.dat:server",
      "codev.settings.dat:defaultServerUrl",
      "codev.workspace.home-foo.abc.dat:workspace:layout",
      "legacy.direct.key",
    ])
    expect(storage.getItem("codev.global.dat:server")).toBe('{"list":[]}')
    expect(storage.getItem("legacy.direct.key")).toBe('{"value":1}')
  })

  test("keeps the rebranded value when both keys exist", () => {
    storage.setItem("opencode.global.dat:server", '{"list":["old"]}')
    storage.setItem("codev.global.dat:server", '{"list":["new"]}')

    renameLegacyLocalStorage()

    expect(storage.length).toBe(1)
    expect(storage.getItem("codev.global.dat:server")).toBe('{"list":["new"]}')
  })

  test("is a no-op once the sweep has run", () => {
    storage.setItem("codev.global.dat:server", '{"list":[]}')

    renameLegacyLocalStorage()
    renameLegacyLocalStorage()

    expect(storage.getItem("codev.global.dat:server")).toBe('{"list":[]}')
    expect(storage.length).toBe(1)
  })
})
