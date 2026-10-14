import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { EditorLabelState } from "../src/context/editor"
import { EditorContextLabel } from "../src/feature-plugins/sidebar/editor-context-label"

const text = RGBA.fromHex("#ffffff")
const muted = RGBA.fromHex("#808080")
const accent = RGBA.fromHex("#00ff00")

async function render(label: string | undefined, state: EditorLabelState) {
  const app = await testRender(
    () => (
      <box width={38} height={3}>
        <EditorContextLabel label={label} state={state} text={text} muted={muted} accent={accent} />
        <text fg={text}>~/works/repos/codev-code</text>
      </box>
    ),
    { width: 38, height: 3 },
  )
  try {
    await app.renderOnce()
    return app.captureCharFrame()
  } finally {
    app.renderer.destroy()
  }
}

test("renders the bulleted label above the path while pending", async () => {
  const frame = await render("footer.tsx#42-58", "pending")
  expect(frame).toContain("• footer.tsx#42-58")
  expect(frame.indexOf("footer.tsx")).toBeLessThan(frame.indexOf("~/works/repos/codev-code"))
})

test("still renders the label once the selection has been sent", async () => {
  expect(await render("footer.tsx#42-58", "sent")).toContain("• footer.tsx#42-58")
})

test("renders nothing without a selection", async () => {
  const frame = await render(undefined, "none")
  expect(frame).not.toContain("•")
  expect(frame).toContain("~/works/repos/codev-code")
})
