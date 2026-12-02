import { expect } from "bun:test"
import { Session } from "@opencode/schema/session"
import { Effect, Schema } from "effect"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

const SessionResponse = Schema.Struct({ data: Schema.toEncoded(Session.Info) })

it.live("searches sessions through the experimental route and falls back to titles without an index", () =>
  Effect.gen(function* () {
    const handler = yield* ServerFetch.make({
      app: { version: "test" },
      database: { path: ":memory:" },
      fs: { filewatcher: false },
      models: { fetch: false },
    })
    const request = (path: string, init?: RequestInit) =>
      Effect.promise(() => handler(new Request(`http://opencode.local${path}`, init)))
    const created = Schema.decodeUnknownSync(SessionResponse)(
      yield* request("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Walrus migration plan" }),
      }).pipe(Effect.flatMap((response) => Effect.promise(() => response.json()))),
    )

    const response = yield* request("/api/experimental/session/search?query=walrus&limit=5")
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.json())).toMatchObject({
      index: "unavailable",
      data: [{ session: { id: created.data.id, title: "Walrus migration plan" }, matches: [] }],
    })
    expect((yield* request("/api/experimental/session/search?query=walrus&archived=true")).status).toBe(200)
    expect((yield* request("/api/experimental/session/search")).status).toBe(400)
  }).pipe(Effect.scoped),
)
