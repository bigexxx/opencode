import { describe, expect, test } from "bun:test"
import { INITIAL_DEEP_LINK_STATE, parseDeepLink, transitionDeepLinks, type DeepLink, type DeepLinkEvent } from "./machine"

const project = `opencode://open-project?directory=${encodeURIComponent("C:\\work\\api")}`

const session = `opencode://new-session?directory=%2Frepo&prompt=${encodeURIComponent("fix the build")}`

const existing = "opencode://open-session?sessionID=ses_existing"

const ready = { type: "readiness", value: "projects-ready" } as const

const projectLink = { type: "open-project", directory: "C:\\work\\api" } as const

const existingLink = { type: "open-session", sessionID: "ses_existing" } as const

describe("deep links", () => {
  test.each([
    { url: project, link: projectLink },
    { url: "opencode://open-project?directory=/repo", link: { type: "open-project", directory: "/repo" } },
    { url: session, link: { type: "new-session", directory: "/repo", prompt: "fix the build" } },
    { url: existing, link: existingLink },
    {
      url: `${existing}&server=https%3A%2F%2Fbackend.example%2F`,
      link: { type: "open-session", sessionID: "ses_existing", server: "https://backend.example" },
    },
    { url: `${existing}&server=https%3A%2F%2Fuser%3Asecret%40backend.example`, link: undefined },
    { url: `${existing}&server=https%3A%2F%2Fbackend.example%2F%3Ftoken%3Dsecret`, link: undefined },
    { url: `${existing}&token=secret`, link: undefined },
    { url: `${existing}&sessionID=ses_other`, link: undefined },
    { url: "opencode://open-session?sessionID=ses_a%2F..", link: undefined },
    {
      url: "opencode://new-session?directory=/repo",
      link: { type: "new-session", directory: "/repo", prompt: undefined },
    },
    { url: "opencode://open-project", link: undefined },
    { url: "opencode://open-project?directory=%2Frepo%0A", link: undefined },
    { url: "opencode://console/authorized?window=a", link: undefined },
    { url: "https://open-project?directory=/repo", link: undefined },
    { url: "opencode://open-project/%E0%A4%A%", link: undefined },
  ])("reads $url", ({ url, link }) => {
    expect(parseDeepLink(url)).toEqual(link)
  })

  test("a link that started the app waits for the app's server, then each opens in order", () => {
    const events: DeepLinkEvent[] = [
      { type: "links.received", urls: [project, "opencode://console/authorized?window=a"] },
      { type: "readiness", value: "shell-ready" },
      { type: "links.received", urls: [session] },
      { type: "links.received", urls: [existing] },
      ready,
    ]

    const result = events.reduce(
      (acc, event) => {
        const next = transitionDeepLinks(acc.state, event)

        return { state: next.state, opened: [...acc.opened, ...next.effects.map((effect) => effect.link)] }
      },
      { state: INITIAL_DEEP_LINK_STATE, opened: new Array<DeepLink>() },
    )

    expect(result.opened).toEqual([
      projectLink,
      { type: "new-session", directory: "/repo", prompt: "fix the build" },
      existingLink,
    ])
    expect(result.state.queued).toEqual([])
  })

  test("while the server is ready a link opens at once, and after it drops links wait again", () => {
    const mounted = transitionDeepLinks(INITIAL_DEEP_LINK_STATE, ready).state
    const opened = transitionDeepLinks(mounted, { type: "links.received", urls: [project] })

    expect(opened.state).toBe(mounted)
    expect(opened.effects).toEqual([{ type: "open", link: { type: "open-project", directory: "C:\\work\\api" } }])

    const lost = transitionDeepLinks(mounted, { type: "readiness", value: "shell-ready" }).state
    const waiting = transitionDeepLinks(lost, { type: "links.received", urls: [project] })

    expect(waiting.effects).toEqual([])
    expect(waiting.state.queued).toEqual([projectLink])
  })

  test("an existing chat can open after shell hydration without waiting for the local server's projects", () => {
    const arrived = { type: "links.received", urls: [existing] } as const
    const cold = transitionDeepLinks(INITIAL_DEEP_LINK_STATE, arrived)
    const mounted = transitionDeepLinks(cold.state, { type: "readiness", value: "shell-ready" })

    expect(cold.effects).toEqual([])
    expect(mounted.effects).toEqual([{ type: "open", link: existingLink }])
    expect(mounted.state.queued).toEqual([])
    expect(transitionDeepLinks(mounted.state, arrived).effects).toEqual(mounted.effects)
  })

  test("a link the app doesn't open changes nothing", () => {
    const next = transitionDeepLinks(INITIAL_DEEP_LINK_STATE, { type: "links.received", urls: ["opencode://other"] })

    expect(next.state).toBe(INITIAL_DEEP_LINK_STATE)
    expect(next.effects).toEqual([])
  })
})
