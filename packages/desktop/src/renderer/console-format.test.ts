import { expect, test } from "bun:test"
import { formatConsoleArg } from "./console-format"

test("passes primitives through untouched", () => {
  expect(formatConsoleArg("message")).toBe("message")
  expect(formatConsoleArg(42)).toBe(42)
  expect(formatConsoleArg(false)).toBe(false)
  expect(formatConsoleArg(null)).toBe(null)
  expect(formatConsoleArg(undefined)).toBe(undefined)
})

test("serializes plain objects instead of [object Object]", () => {
  expect(formatConsoleArg({ pending: true, url: "http://127.0.0.1:1" })).toBe(
    '{"pending":true,"url":"http://127.0.0.1:1"}',
  )
})

test("keeps an Error's name, message and stack", () => {
  const formatted = formatConsoleArg({ error: new TypeError("fetch failed") }) as string
  const parsed = JSON.parse(formatted)
  expect(parsed.error.name).toBe("TypeError")
  expect(parsed.error.message).toBe("fetch failed")
  expect(typeof parsed.error.stack).toBe("string")
})

test("survives circular references", () => {
  const value: Record<string, unknown> = { name: "loop" }
  value.self = value
  expect(formatConsoleArg(value)).toBe('{"name":"loop","self":"[circular]"}')
})

test("truncates oversized payloads", () => {
  const formatted = formatConsoleArg({ blob: "x".repeat(20_000) }) as string
  expect(formatted.length).toBeLessThan(9_000)
  expect(formatted).toContain("chars)")
})
