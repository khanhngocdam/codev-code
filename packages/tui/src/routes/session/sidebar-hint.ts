export function sidebarHintLabel(files: number) {
  if (files) return `${files} modified file${files > 1 ? "s" : ""}`
}
