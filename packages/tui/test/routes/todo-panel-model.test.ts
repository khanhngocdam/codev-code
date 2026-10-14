import { describe, expect, test } from "bun:test"
import { todoSummary, todoWindow } from "../../src/routes/session/todo-panel-model"

const list = (statuses: string[]) => statuses.map((status, index) => ({ content: `task ${index + 1}`, status }))
const contents = (statuses: string[]) => todoWindow(list(statuses)).map((item) => item.content)

describe("todoWindow", () => {
  test("returns nothing for an empty list", () => {
    expect(todoWindow([])).toEqual([])
  })

  test("returns short lists whole", () => {
    expect(contents(["completed", "in_progress", "pending"])).toEqual(["task 1", "task 2", "task 3"])
    expect(contents(["completed", "in_progress", "pending", "pending"])).toEqual([
      "task 1",
      "task 2",
      "task 3",
      "task 4",
    ])
  })

  test("windows one item before the active item", () => {
    expect(contents(["completed", "completed", "completed", "in_progress", "pending", "pending"])).toEqual([
      "task 3",
      "task 4",
      "task 5",
      "task 6",
    ])
  })

  test("clamps when the active item is first", () => {
    expect(contents(["in_progress", "pending", "pending", "pending", "pending", "pending"])).toEqual([
      "task 1",
      "task 2",
      "task 3",
      "task 4",
    ])
  })

  test("clamps to a full window when the active item is last", () => {
    expect(contents(["completed", "completed", "completed", "completed", "completed", "in_progress"])).toEqual([
      "task 3",
      "task 4",
      "task 5",
      "task 6",
    ])
  })

  test("falls back to the first pending item without an in_progress one", () => {
    expect(contents(["completed", "completed", "completed", "completed", "pending", "pending"])).toEqual([
      "task 3",
      "task 4",
      "task 5",
      "task 6",
    ])
  })

  test("falls back to the last item when nothing is active", () => {
    expect(contents(["completed", "cancelled", "completed", "completed", "completed", "cancelled"])).toEqual([
      "task 3",
      "task 4",
      "task 5",
      "task 6",
    ])
  })

  test("prefers in_progress over an earlier pending item", () => {
    expect(contents(["pending", "pending", "pending", "in_progress", "pending", "pending"])).toEqual([
      "task 3",
      "task 4",
      "task 5",
      "task 6",
    ])
  })
})

describe("todoSummary", () => {
  test("counts remaining items before anything is finished", () => {
    expect(todoSummary(list(["pending", "pending", "in_progress"]))).toEqual({
      text: "still 3 items in the TODO list",
      finished: false,
    })
  })

  test("uses the singular form for one item", () => {
    expect(todoSummary(list(["pending"]))).toEqual({ text: "still 1 item in the TODO list", finished: false })
  })

  test("shows progress once something is finished", () => {
    expect(todoSummary(list(["completed", "in_progress", "pending"]))).toEqual({
      text: "1 of 3 finished",
      finished: true,
    })
  })

  test("does not count cancelled items as finished", () => {
    expect(todoSummary(list(["completed", "cancelled", "pending"]))).toEqual({
      text: "1 of 3 finished",
      finished: true,
    })
    expect(todoSummary(list(["cancelled", "cancelled"]))).toEqual({
      text: "still 2 items in the TODO list",
      finished: false,
    })
  })
})
