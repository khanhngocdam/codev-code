import { expect, test } from "bun:test"
import type { EditorSelection } from "../src/context/editor"
import { editorContextFileLabel } from "../src/feature-plugins/sidebar/editor-context-label"

// A range is [startLine, endLine, endCharacter] — an endCharacter of 0 on a
// single line is a bare caret, which carries no line suffix.
function selection(filePath: string, ...ranges: [number, number, number][]): EditorSelection {
  return {
    filePath,
    ranges: ranges.map(([start, end, character]) => ({
      text: "",
      selection: {
        start: { line: start, character: 0 },
        end: { line: end, character },
      },
    })),
  }
}

test("labels a caret-only position by its basename alone", () => {
  expect(editorContextFileLabel({ selection: selection("/repo/src/footer.tsx", [12, 12, 0]), width: 36 })).toBe(
    "footer.tsx",
  )
})

test("qualifies an index file with its directory", () => {
  expect(editorContextFileLabel({ selection: selection("/repo/src/prompt/index.tsx", [12, 12, 0]), width: 36 })).toBe(
    "prompt/index.tsx",
  )
})

test("suffixes a single-line selection with its line", () => {
  expect(editorContextFileLabel({ selection: selection("/repo/src/footer.tsx", [42, 42, 10]), width: 36 })).toBe(
    "footer.tsx#42",
  )
})

test("suffixes a multi-line selection with its range", () => {
  expect(editorContextFileLabel({ selection: selection("/repo/src/footer.tsx", [42, 58, 4]), width: 36 })).toBe(
    "footer.tsx#42-58",
  )
})

test("counts the extra ranges beyond the first selected one", () => {
  expect(
    editorContextFileLabel({
      selection: selection("/repo/src/footer.tsx", [42, 58, 4], [70, 71, 4], [90, 92, 4]),
      width: 36,
    }),
  ).toBe("footer.tsx#42-58 +2")
})

test("prefers the first range that actually selects something", () => {
  expect(
    editorContextFileLabel({ selection: selection("/repo/src/footer.tsx", [12, 12, 0], [42, 58, 4]), width: 36 }),
  ).toBe("footer.tsx#42-58 +1")
})

test("middle-truncates to the sidebar width", () => {
  const label = editorContextFileLabel({
    selection: selection("/repo/src/a-very-long-component-file-name-here.tsx", [42, 58, 4]),
    width: 20,
  })
  expect(label.length).toBeLessThanOrEqual(20)
  expect(label).toContain("#42-58")
})
