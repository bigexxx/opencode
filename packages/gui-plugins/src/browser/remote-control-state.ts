import { Browser } from "@opencode/plugin-browser/rpc"

export type RemoteFrame = { id: string; generation: number; width: number; height: number }

export type RemoteState =
  | { status: "idle" }
  | { status: "active"; token: string; expires: number; frame?: RemoteFrame }

type Event =
  | { type: "start"; token: string; now: number }
  | { type: "touch"; now: number }
  | { type: "frame"; frame: RemoteFrame }
  | { type: "consume" }
  | { type: "stop" }

export function remoteHeld(state: RemoteState, now: number): state is Extract<RemoteState, { status: "active" }> {
  return state.status === "active" && state.expires > now
}

export function transitionRemote(state: RemoteState, event: Event): RemoteState {
  if (event.type === "start")
    return { status: "active", token: event.token, expires: event.now + Browser.REMOTE_LEASE_MS }

  if (event.type === "stop") return { status: "idle" }

  if (state.status === "idle") return state

  if (event.type === "touch") return { ...state, expires: event.now + Browser.REMOTE_LEASE_MS }

  if (event.type === "frame") return { ...state, frame: event.frame }

  return { status: "active", token: state.token, expires: state.expires }
}
