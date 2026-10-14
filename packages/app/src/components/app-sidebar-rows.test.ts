import { describe, expect, test } from "bun:test"
import { fitsRecentsRow, HOME_NAV_ROW_GAP, HOME_NAV_ROW_PITCH, recentsRowCapacity } from "./app-sidebar-rows"

// n rows laid out at this pitch occupy 32n - 4: the last row carries no
// trailing gap. Deriving the fixtures rather than hardcoding pixel counts keeps
// the test honest if the row height or the gap ever moves.
const exactly = (rows: number) => rows * HOME_NAV_ROW_PITCH - HOME_NAV_ROW_GAP

describe("recentsRowCapacity", () => {
  test("reserves the last fitting row for View all", () => {
    expect(recentsRowCapacity(exactly(1))).toBe(0)
    expect(recentsRowCapacity(exactly(2))).toBe(1)
    expect(recentsRowCapacity(exactly(5))).toBe(4)
  })

  test("never reports a row it cannot draw whole", () => {
    // One pixel short of fitting a third row is still a two-row box, so the
    // budget stays at one session plus View all.
    expect(recentsRowCapacity(exactly(3) - 1)).toBe(1)
    expect(recentsRowCapacity(exactly(3))).toBe(2)
  })

  test("clamps instead of going negative when nothing fits", () => {
    expect(recentsRowCapacity(0)).toBe(0)
    expect(recentsRowCapacity(exactly(1) - 1)).toBe(0)
    // The observer reports 0 while the section is collapsed and the list is
    // unmounted; a negative slice length would throw off Array.slice.
    expect(recentsRowCapacity(-40)).toBe(0)
  })

  test("grows one session at a time with the box", () => {
    const heights = Array.from({ length: 8 }, (_, index) => exactly(index + 1))
    expect(heights.map(recentsRowCapacity)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })
})

describe("fitsRecentsRow", () => {
  test("takes one whole row of space", () => {
    expect(fitsRecentsRow(exactly(1))).toBe(true)
    expect(fitsRecentsRow(exactly(1) - 1)).toBe(false)
  })

  test("refuses the heights where View all used to be clipped", () => {
    // Measured from the real column: a 380px window leaves 12px of flexible
    // area and a 360px window leaves none, and the list clips rather than
    // scrolls, so View all was drawn cut in half or not at all.
    expect(fitsRecentsRow(12)).toBe(false)
    expect(fitsRecentsRow(0)).toBe(false)
  })

  test("agrees with the capacity budget once a session fits", () => {
    // Anywhere capacity allows a session row, there is by construction room for
    // View all too — the budget reserves it. The two must not disagree.
    for (let height = 0; height <= 400; height += 1) {
      if (recentsRowCapacity(height) > 0) expect(fitsRecentsRow(height)).toBe(true)
    }
  })
})
