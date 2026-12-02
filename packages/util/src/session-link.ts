export type SessionLinkTarget = { readonly sessionID: string; readonly server?: string }

export function validSessionLinkID(value: string) {
  return /^ses[A-Za-z0-9_-]{1,255}$/.test(value)
}

export function sessionLinkServer(value: string) {
  if (!URL.canParse(value)) return
  const url = new URL(value)

  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || /[?#]/.test(url.href))
    return

  return url.href.replace(/\/+$/, "")
}

export function createSessionLink(target: SessionLinkTarget) {
  if (!validSessionLinkID(target.sessionID)) return
  const url = new URL("opencode://open-session")
  url.searchParams.set("sessionID", target.sessionID)

  if (target.server !== undefined) {
    const server = sessionLinkServer(target.server)

    if (!server) return
    url.searchParams.set("server", server)
  }

  return url.href
}

export function parseSessionLink(url: URL): SessionLinkTarget | undefined {
  if (url.protocol !== "opencode:" || url.hostname !== "open-session") return
  if (url.username || url.password || url.port || url.hash || (url.pathname !== "" && url.pathname !== "/")) return
  const ids = url.searchParams.getAll("sessionID")
  const servers = url.searchParams.getAll("server")
  const sessionID = ids[0]

  if (!sessionID || ids.length !== 1 || !validSessionLinkID(sessionID) || servers.length > 1) return
  if ([...url.searchParams.keys()].some((key) => key !== "sessionID" && key !== "server")) return
  if (servers.length === 0) return { sessionID }
  const server = sessionLinkServer(servers[0])

  if (server) return { sessionID, server }
}
