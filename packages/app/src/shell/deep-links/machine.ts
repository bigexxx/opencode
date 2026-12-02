import { parseSessionLink, type SessionLinkTarget } from "@opencode/util/session-link"

// `opencode://` links opened with the desktop app.
// - `open-project?directory=<folder>` opens the folder as a project, in a new session.
// - `new-session?directory=<folder>&prompt=<text>` does the same with the prompt typed in, not sent.
// - `open-session?sessionID=<id>&server=<url>` opens an existing chat, defaulting to the built-in server.

export type DeepLink =
  | { readonly type: "open-project"; readonly directory: string }
  | { readonly type: "new-session"; readonly directory: string; readonly prompt: string | undefined }
  | ({ readonly type: "open-session" } & SessionLinkTarget)

type Readiness = "starting" | "shell-ready" | "projects-ready"

export type DeepLinkState =
  | { readonly type: "starting" | "shell-ready"; readonly queued: readonly DeepLink[] }
  | { readonly type: "projects-ready"; readonly queued: readonly [] }

export type DeepLinkEvent =
  | { readonly type: "links.received"; readonly urls: readonly string[] }
  | { readonly type: "readiness"; readonly value: Readiness }

export type DeepLinkEffect = { readonly type: "open"; readonly link: DeepLink }

export type DeepLinkTransition = { readonly state: DeepLinkState; readonly effects: readonly DeepLinkEffect[] }

export const INITIAL_DEEP_LINK_STATE: DeepLinkState = { type: "starting", queued: [] }

export function transitionDeepLinks(state: DeepLinkState, event: DeepLinkEvent): DeepLinkTransition {
  const readiness = event.type === "readiness" ? event.value : state.type
  const incoming = event.type === "links.received" ? event.urls.flatMap((url) => parseDeepLink(url) ?? []) : []

  if (incoming.length === 0 && readiness === state.type) return { state, effects: [] }
  const links = [...state.queued, ...incoming]

  if (readiness === "starting") return { state: { type: "starting", queued: links }, effects: [] }

  if (readiness === "projects-ready")
    return { state: state.type === readiness ? state : { type: readiness, queued: [] }, effects: links.map(open) }

  // Open only the ready prefix, so a waiting draft cannot steal focus back from a later session link.
  const blocked = links.findIndex((link) => link.type !== "open-session")
  const count = blocked === -1 ? links.length : blocked

  return {
    state: { type: readiness, queued: links.slice(count) },
    effects: links.slice(0, count).map(open),
  }
}

function open(link: DeepLink): DeepLinkEffect {
  return { type: "open", link }
}

export function parseDeepLink(value: string): DeepLink | undefined {
  if (!URL.canParse(value)) return
  const url = new URL(value)

  if (url.protocol !== "opencode:") return

  if (url.hostname === "open-session") {
    const target = parseSessionLink(url)

    return target && { type: "open-session", ...target }
  }

  const directory = url.searchParams.get("directory")

  if (!directory || /[\u0000-\u001f\u007f]/.test(directory)) return

  if (url.hostname === "open-project") return { type: "open-project", directory }

  if (url.hostname !== "new-session") return

  return { type: "new-session", directory, prompt: url.searchParams.get("prompt") || undefined }
}
