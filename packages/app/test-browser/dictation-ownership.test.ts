import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createDictation } from "@/composer/dictation"

test("a pending mic request belongs to the draft across toolbar lifetimes and is aborted on draft disposal", async () => {
  const permission = Promise.withResolvers<boolean>()

  const draft = createRoot((dispose) => ({
    dispose,
    recording: createDictation(
      {
        permission: () => permission.promise,
        transcribe: () => Promise.reject(new Error("unexpected upload")),
        insert: () => {
          throw new Error("unexpected insert")
        },
        send: () => false,
      },
      { t: (key) => key },
    ),
  }))

  const view = createRoot((dispose) => ({ start: draft.recording.start(), dispose }))
  const state = draft.recording.state()

  expect(state.type).toBe("starting")

  if (state.type !== "starting") throw new Error("microphone request did not start")
  view.dispose()
  expect(draft.recording.state()).toBe(state)
  expect(state.attempt.signal.aborted).toBe(false)
  draft.dispose()
  expect(state.attempt.signal.aborted).toBe(true)
  permission.resolve(true)
  await view.start
  expect(draft.recording.state().type).toBe("idle")
})
