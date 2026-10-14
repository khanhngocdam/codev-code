// HOME_PROJECT_NAV_ROW rows are h-7 (28px) in a flex column with gap-1 (4px),
// so n rows occupy 32n - 4 — the last one carries no trailing gap.
export const HOME_NAV_ROW_PITCH = 32
export const HOME_NAV_ROW_GAP = 4

// How many session rows the sidebar's Recents list may draw into `height` px of
// the flexible area. One row of the budget belongs to "View all", which renders
// inside the same container so it hugs the last session instead of being pushed
// to the bottom — reserving it here is what keeps "View all" reachable without
// scrolling at any window height.
export function recentsRowCapacity(height: number) {
  return Math.max(0, Math.floor((height + HOME_NAV_ROW_GAP) / HOME_NAV_ROW_PITCH) - 1)
}

// Whether the list can draw "View all" at all. The capacity above clamps the
// session rows to zero once the flexible area falls under two rows, but the
// area keeps shrinking past that — under one row at a ~380px window, to nothing
// at ~360 — and the list clips with overflow-hidden, so drawing the row anyway
// just cut it in half. One row is the floor for showing it.
//
// The Pinned section takes a fixed 60px off the column, so those thresholds sit
// ~60px higher whenever it is expanded.
export function fitsRecentsRow(height: number) {
  return height >= HOME_NAV_ROW_PITCH - HOME_NAV_ROW_GAP
}
