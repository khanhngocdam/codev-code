import { beforeEach, describe, expect, test } from "bun:test"

const src = await Bun.file(new URL("../public/oc-theme-preload.js", import.meta.url)).text()

const run = () => Function(src)()

beforeEach(() => {
  document.head.innerHTML = ""
  document.documentElement.removeAttribute("data-theme")
  document.documentElement.removeAttribute("data-color-scheme")
  localStorage.clear()
  Object.defineProperty(window, "matchMedia", {
    value: () =>
      ({
        matches: false,
      }) as MediaQueryList,
    configurable: true,
  })
})

describe("theme preload", () => {
  test("migrates legacy oc-1 to oc-2 before mount", () => {
    localStorage.setItem("opencode-theme-id", "oc-1")
    localStorage.setItem("opencode-theme-css-light", "--background-base:#fff;")
    localStorage.setItem("opencode-theme-css-dark", "--background-base:#000;")

    run()

    expect(document.documentElement.dataset.theme).toBe("oc-2")
    expect(document.documentElement.dataset.colorScheme).toBe("light")
    expect(localStorage.getItem("opencode-theme-id")).toBe("oc-2")
    expect(localStorage.getItem("opencode-theme-css-light")).toBeNull()
    expect(localStorage.getItem("opencode-theme-css-dark")).toBeNull()
    expect(document.getElementById("oc-theme-preload")).toBeNull()
  })

  test("drops a theme picked before the picker was removed", () => {
    localStorage.setItem("opencode-theme-id", "nightowl")
    localStorage.setItem("opencode-theme-css-light", "--background-base:#fff;")

    run()

    expect(document.documentElement.dataset.theme).toBe("oc-2")
    expect(localStorage.getItem("opencode-theme-id")).toBe("oc-2")
    expect(localStorage.getItem("opencode-theme-css-light")).toBeNull()
    expect(document.getElementById("oc-theme-preload")).toBeNull()
  })

  test("leaves the shipped theme alone", () => {
    localStorage.setItem("opencode-theme-id", "oc-2")
    localStorage.setItem("opencode-color-scheme", "dark")

    run()

    expect(document.documentElement.dataset.theme).toBe("oc-2")
    expect(document.documentElement.dataset.colorScheme).toBe("dark")
    expect(document.getElementById("oc-theme-preload")).toBeNull()
  })

  test("records the shipped theme on a fresh profile", () => {
    run()

    expect(document.documentElement.dataset.theme).toBe("oc-2")
    expect(localStorage.getItem("opencode-theme-id")).toBe("oc-2")
    expect(document.documentElement.dataset.colorScheme).toBe("light")
  })

  test("follows the system scheme when none is stored", () => {
    Object.defineProperty(window, "matchMedia", {
      value: () => ({ matches: true }) as MediaQueryList,
      configurable: true,
    })

    run()

    expect(document.documentElement.dataset.colorScheme).toBe("dark")
    expect(document.documentElement.style.backgroundColor).toBe("#080808")
  })

  // The migration has to happen here rather than after mount: the window
  // paints before the app boots, so a leftover palette would show for a frame.
  test("never injects cached palette css", () => {
    localStorage.setItem("opencode-theme-id", "synthwave84")
    localStorage.setItem("opencode-theme-css-light", "--background-base:#ff00ff;")
    localStorage.setItem("opencode-theme-css-dark", "--background-base:#ff00ff;")

    run()

    expect(document.head.querySelector("style")).toBeNull()
    expect(document.documentElement.style.backgroundColor).toBe("#fafafa")
  })
})
