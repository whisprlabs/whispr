import type { Conversation, LocalMessage } from "@whispr/sdk"
import { expect, test } from "vitest"
import { dayLabel, duration, fileSize, receiptOf } from "../src/lib/format.ts"
import { mediaKind } from "../src/lib/media-kind.ts"

test("a receipt needs everyone in a group", () => {
  const member = (id: string, deliveredSeq: number, readSeq: number) => ({
    user: { id },
    deliveredSeq,
    readSeq,
  })
  const at = (...members: ReturnType<typeof member>[]) =>
    receiptOf(
      { status: "sent", seq: 5 } as LocalMessage,
      { detail: { members: [member("me", 9, 9), ...members] } } as unknown as Conversation,
      "me",
    )
  expect(at()).toBe("sent")
  expect(at(member("a", 5, 5), member("b", 4, 4))).toBe("sent")
  expect(at(member("a", 5, 5), member("b", 5, 4))).toBe("delivered")
  expect(at(member("a", 5, 5), member("b", 6, 6))).toBe("read")
})

test("dates read the way people say them", () => {
  const now = new Date(2026, 5, 15, 0, 30).getTime()
  expect(dayLabel(new Date(2026, 5, 15, 0, 1).getTime(), now)).toBe("Today")
  expect(dayLabel(new Date(2026, 5, 14, 23, 59).getTime(), now)).toBe("Yesterday")
  expect(duration(65)).toBe("1:05")
  expect(fileSize(1536)).toBe("2 KB")
})

test("files that could run scripts are never drawn", () => {
  for (const mime of ["image/svg+xml", "text/html", "application/xhtml+xml", "", "IMAGE/SVG+XML"]) {
    expect(mediaKind(mime)).toBe("file")
  }
  expect(mediaKind("IMAGE/PNG")).toBe("image")
  expect(mediaKind("audio/webm;codecs=opus")).toBe("audio")
})
