export type DictationState<S = MediaStream> =
  | { type: "idle" }
  | { type: "starting"; attempt: AbortController }
  | { type: "transcribing"; attempt: AbortController; send: boolean }
  | { type: "recording"; attempt: AbortController; stream: S; stop: () => void }

type Event<S> =
  | { type: "start" | "settle"; attempt: AbortController }
  | { type: "finish"; attempt: AbortController; send: boolean }
  | { type: "ready"; attempt: AbortController; stream: S; stop: () => void }

export function transitionDictation<S>(state: DictationState<S>, event: Event<S>): DictationState<S> {
  if (state.type === "idle") return event.type === "start" ? { type: "starting", attempt: event.attempt } : state

  if (event.attempt !== state.attempt) return state

  if (event.type === "settle") return { type: "idle" }

  if (event.type === "ready" && state.type === "starting") return { ...event, type: "recording" }

  if (event.type === "finish" && state.type === "recording")
    return { type: "transcribing", attempt: state.attempt, send: event.send }

  return state
}
