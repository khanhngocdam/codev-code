import { TextAttributes } from "@opentui/core"
import { For } from "solid-js"
import { useTheme } from "../context/theme"
import { brand, wordmarkHalves } from "../logo"

// Fork: lowercase "codev" wordmark (half the height of the block banner),
// matching the landing page wordmark (codev-landing-page
// app/components/PixelWordmark.tsx): "co" in the brand navy on light and the
// theme foreground on dark, "dev" in the brand red, with no drop shadow.
export function Logo() {
  const { theme, mode } = useTheme()

  return (
    <box>
      <For each={wordmarkHalves}>
        {(row) => (
          <box flexDirection="row" gap={1}>
            <text fg={mode() === "light" ? brand.navy : theme.text} attributes={TextAttributes.BOLD} selectable={false}>
              {row.left}
            </text>
            <text fg={brand.red} attributes={TextAttributes.BOLD} selectable={false}>
              {row.right}
            </text>
          </box>
        )}
      </For>
    </box>
  )
}
