;(function () {
  var key = "opencode-theme-id"

  // The app ships a single theme (light/dark is the colour-scheme axis, not a
  // second theme). Any other stored id is a leftover from before the picker was
  // removed, so rewrite it and drop the cached palette here rather than after
  // mount — otherwise the window paints the old theme for a frame on the first
  // launch after the upgrade. With no other theme reachable there is no cached
  // CSS left to inject, so the preload only has to set the mode attributes.
  if (localStorage.getItem(key) !== "oc-2") {
    localStorage.setItem(key, "oc-2")
    localStorage.removeItem("opencode-theme-css-light")
    localStorage.removeItem("opencode-theme-css-dark")
  }

  var scheme = localStorage.getItem("opencode-color-scheme") || "system"
  var isDark = scheme === "dark" || (scheme === "system" && matchMedia("(prefers-color-scheme: dark)").matches)
  var mode = isDark ? "dark" : "light"

  document.documentElement.dataset.theme = "oc-2"
  document.documentElement.dataset.colorScheme = mode
  document.documentElement.style.backgroundColor = isDark ? "#080808" : "#fafafa"

  // Update theme-color meta tag to match app color scheme
  var metas = document.querySelectorAll("meta[name='theme-color']")
  if (metas.length > 0) metas[0].setAttribute("content", isDark ? "#080808" : "#fafafa")
})()
