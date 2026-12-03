import { describe, expect, test } from "bun:test"
import type { FileDiffInfo } from "@opencode/client/promise"
import {
  openRevertDialog,
  transitionRevertDialog,
  viewRevertDialog,
  type RevertDialogEvent,
  type RevertDialogState,
} from "./revert-dialog-machine"

const file: FileDiffInfo = { file: "src/app.ts", status: "modified", additions: 1, deletions: 2, patch: "" }

function replay(events: RevertDialogEvent[]) {
  const steps = [openRevertDialog()]

  for (const event of events) steps.push(transitionRevertDialog(steps[steps.length - 1].state, event))

  return steps
}

describe("transitionRevertDialog", () => {
  test("opens restoring files and loads what that would change", () => {
    const opened = openRevertDialog()

    expect(opened.effects).toEqual([{ type: "preview.load", attempt: 1, files: true }])
    expect(viewRevertDialog(opened.state)).toMatchObject({ files: true, canConfirm: false })
  })

  test("switching to keep files drops the earlier preview, even when its result lands later", () => {
    const steps = replay([
      { type: "files.changed", files: false },
      { type: "preview.loaded", attempt: 1, files: [file] },
      { type: "preview.loaded", attempt: 2, files: [] },
    ])

    expect(steps[1].effects).toEqual([{ type: "preview.abort" }, { type: "preview.load", attempt: 2, files: false }])
    expect(steps[2].state).toBe(steps[1].state)
    expect(viewRevertDialog(steps[3].state)).toEqual({
      files: false,
      preview: { status: "ready", attempt: 2, files: [] },
      canConfirm: true,
    })
  })

  test("confirms with the chosen files value once, then closes", () => {
    const steps = replay([
      { type: "preview.loaded", attempt: 1, files: [file] },
      { type: "files.changed", files: false },
      { type: "preview.loaded", attempt: 2, files: [] },
      { type: "confirm.requested" },
      { type: "confirm.requested" },
    ])

    expect(steps[4].effects).toEqual([{ type: "revert.run", files: false }, { type: "dialog.close" }])
    expect(steps[5].effects).toEqual([])
  })

  test("refuses to confirm before the preview settles", () => {
    const steps = replay([{ type: "confirm.requested" }])

    expect(steps[1].state).toBe(steps[0].state)
    expect(steps[1].effects).toEqual([])
  })

  test("an old server, a failure and a timeout each settle so the revert can still run", () => {
    const outcomes: [RevertDialogEvent, RevertDialogState][] = [
      [
        { type: "preview.unsupported", attempt: 1 },
        { status: "open", files: true, preview: { status: "unsupported", attempt: 1 } },
      ],
      [
        { type: "preview.failed", attempt: 1, error: "boom" },
        { status: "open", files: true, preview: { status: "failed", attempt: 1, error: "boom" } },
      ],
      [
        { type: "preview.timed-out", attempt: 1 },
        { status: "open", files: true, preview: { status: "failed", attempt: 1 } },
      ],
    ]

    for (const [event, state] of outcomes) {
      const settled = transitionRevertDialog(openRevertDialog().state, event)

      expect(settled.state).toEqual(state)
      expect(viewRevertDialog(settled.state).canConfirm).toBe(true)
    }
  })

  test("retry reloads only a failed preview", () => {
    const steps = replay([
      { type: "preview.failed", attempt: 1 },
      { type: "retry.requested" },
      { type: "retry.requested" },
    ])

    expect(steps[2].effects).toEqual([{ type: "preview.load", attempt: 2, files: true }])
    expect(steps[3].state).toBe(steps[2].state)
  })

  test("closing without confirming aborts a preview in flight", () => {
    expect(replay([{ type: "disposed" }])[1].effects).toEqual([{ type: "preview.abort" }])
    expect(replay([{ type: "preview.loaded", attempt: 1, files: [] }, { type: "disposed" }])[2].effects).toEqual([])
  })
})
