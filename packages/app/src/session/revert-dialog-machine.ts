import type { FileDiffInfo } from "@opencode/client/promise"

// A preview that hangs settles as failed, so confirming is never blocked for good.
export const REVERT_PREVIEW_TIMEOUT_MS = 30_000

/** What staging the revert would do to the files. `attempt` advances with every request, so a stale result is dropped. */
export type RevertPreview =
  | { readonly status: "loading"; readonly attempt: number }
  | { readonly status: "ready"; readonly attempt: number; readonly files: readonly FileDiffInfo[] }
  /** The server predates the preview route. Reverting still works, only without the list. */
  | { readonly status: "unsupported"; readonly attempt: number }
  | { readonly status: "failed"; readonly attempt: number; readonly error?: string }

export type RevertDialogState =
  | { readonly status: "open"; readonly files: boolean; readonly preview: RevertPreview }
  /** The revert was handed to the Session's revert pipeline; the dialog only waits to close. */
  | { readonly status: "confirmed" }

export type RevertDialogEvent =
  | { readonly type: "files.changed"; readonly files: boolean }
  | { readonly type: "preview.loaded"; readonly attempt: number; readonly files: readonly FileDiffInfo[] }
  | { readonly type: "preview.unsupported"; readonly attempt: number }
  | { readonly type: "preview.failed"; readonly attempt: number; readonly error?: string }
  | { readonly type: "preview.timed-out"; readonly attempt: number }
  | { readonly type: "retry.requested" }
  | { readonly type: "confirm.requested" }
  | { readonly type: "disposed" }

export type RevertDialogEffect =
  | { readonly type: "preview.load"; readonly attempt: number; readonly files: boolean }
  | { readonly type: "preview.abort" }
  | { readonly type: "revert.run"; readonly files: boolean }
  | { readonly type: "dialog.close" }

export type RevertDialogTransition = {
  readonly state: RevertDialogState
  readonly effects: readonly RevertDialogEffect[]
}

/** Opens restoring files, like the other revert paths, and starts loading what that would change. */
export function openRevertDialog(): RevertDialogTransition {
  return load(true, 1)
}

export function transitionRevertDialog(state: RevertDialogState, event: RevertDialogEvent): RevertDialogTransition {
  if (state.status === "confirmed") return unchanged(state)

  if (event.type === "files.changed") {
    if (event.files === state.files) return unchanged(state)

    return load(event.files, state.preview.attempt + 1, [{ type: "preview.abort" }])
  }

  if (event.type === "retry.requested") {
    if (state.preview.status !== "failed") return unchanged(state)

    return load(state.files, state.preview.attempt + 1)
  }

  if (event.type === "confirm.requested") {
    if (state.preview.status === "loading") return unchanged(state)

    return {
      state: { status: "confirmed" },
      effects: [{ type: "revert.run", files: state.files }, { type: "dialog.close" }],
    }
  }

  // Closing without confirming drops a preview still in flight.
  if (event.type === "disposed") {
    if (state.preview.status !== "loading") return unchanged(state)

    return { state, effects: [{ type: "preview.abort" }] }
  }

  if (state.preview.status !== "loading" || state.preview.attempt !== event.attempt) return unchanged(state)
  const attempt = event.attempt

  if (event.type === "preview.loaded") return settle(state, { status: "ready", attempt, files: event.files })

  if (event.type === "preview.unsupported") return settle(state, { status: "unsupported", attempt })

  if (event.type === "preview.failed") return settle(state, { status: "failed", attempt, error: event.error })

  return { state: { ...state, preview: { status: "failed", attempt } }, effects: [{ type: "preview.abort" }] }
}

export function viewRevertDialog(state: RevertDialogState) {
  if (state.status === "confirmed") return { files: true, preview: undefined, canConfirm: false }

  return { files: state.files, preview: state.preview, canConfirm: state.preview.status !== "loading" }
}

function load(
  files: boolean,
  attempt: number,
  before: readonly RevertDialogEffect[] = [],
): RevertDialogTransition {
  return {
    state: { status: "open", files, preview: { status: "loading", attempt } },
    effects: [...before, { type: "preview.load", attempt, files }],
  }
}

function settle(state: Extract<RevertDialogState, { status: "open" }>, preview: RevertPreview): RevertDialogTransition {
  return { state: { ...state, preview }, effects: [] }
}

function unchanged(state: RevertDialogState): RevertDialogTransition {
  return { state, effects: [] }
}
