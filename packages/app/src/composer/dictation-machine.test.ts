import { expect, test } from "bun:test"
import { transitionDictation } from "./dictation-machine"

test("late permission, stop and transcription events cannot finish a different recording", () => {
  const attempt = new AbortController()
  const first = transitionDictation({ type: "idle" }, { type: "start", attempt })
  const idle = transitionDictation(first, { type: "settle", attempt })
  const second = new AbortController()
  const next = transitionDictation(idle, { type: "start", attempt: second })
  const ready = { type: "ready", attempt, stream: "microphone", stop: () => {} } as const
  expect(transitionDictation(next, ready)).toBe(next)
  const recording = transitionDictation(next, { ...ready, attempt: second })
  expect(transitionDictation(recording, { type: "finish", attempt, send: true })).toBe(recording)
  const uploading = transitionDictation(recording, { type: "finish", attempt: second, send: true })
  expect(uploading).toMatchObject({ type: "transcribing", send: true })
  const draft = transitionDictation(recording, { type: "finish", attempt: second, send: false })
  expect(transitionDictation(draft, { type: "finish", attempt: second, send: true })).toMatchObject({
    type: "transcribing",
    send: false,
  })
  expect(transitionDictation(uploading, { type: "settle", attempt })).toBe(uploading)
  expect(transitionDictation(uploading, { type: "settle", attempt: second }).type).toBe("idle")
})
