import { describe, expect, test } from "bun:test"
import { createBrowseModel } from "./browse-model"

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe("skillhub browse model", () => {
  test("input debounces into the search query and resets the page", async () => {
    const model = createBrowseModel(10)
    model.setPage(3)
    model.setInput("p")
    model.setInput("pg ")
    expect(model.input()).toBe("pg ")
    // Not yet settled: the query and page are untouched.
    expect(model.search()).toBe("")
    expect(model.page()).toBe(3)
    await settle(25)
    expect(model.search()).toBe("pg")
    expect(model.page()).toBe(1)
  })

  test("sort and domain changes reset the page", () => {
    const model = createBrowseModel(10)
    model.setPage(4)
    model.setSort("downloads")
    expect(model.page()).toBe(1)
    model.setPage(2)
    model.setDomain("developer")
    expect(model.page()).toBe(1)
    expect(model.sort()).toBe("downloads")
    expect(model.domain()).toBe("developer")
  })
})
