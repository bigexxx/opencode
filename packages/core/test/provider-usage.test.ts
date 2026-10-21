import { describe, expect, test } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { Provider } from "@opencode/schema/provider"
import { Credential } from "@opencode/core/credential"
import { Integration } from "@opencode/core/integration"
import { ProviderUsage } from "@opencode/core/provider/usage"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)
const payload = {
  rate_limit: {
    primary_window: { used_percent: 20, limit_window_seconds: 18000, reset_at: 1800000000 },
    secondary_window: { used_percent: 75, limit_window_seconds: 604800, reset_at: 1800500000 },
  },
}
const expected: Provider.Usage = {
  status: "available",
  windows: [
    { name: "Weekly", remainingPercent: 25, resetsAt: 1800500000000 },
    { name: "5-hour", remainingPercent: 80, resetsAt: 1800000000000 },
  ],
}

function integration(value: Credential.Value | undefined) {
  return {
    connection: {
      active: () =>
        Effect.succeed({
          type: "credential" as const,
          id: Credential.ID.make("cred_test"),
          label: "Test",
          method: value?.type ?? "key",
        }),
      resolve: () => Effect.succeed(value),
    },
  }
}

describe("subscription usage", () => {
  test("orders windows and encodes account-wide remaining allowance", () => {
    expect(ProviderUsage.parse(payload)).toEqual(expected)
    expect(Schema.encodeSync(Provider.Usage)(ProviderUsage.parse(payload))).toEqual(expected)
    expect(ProviderUsage.parse({ rate_limit: null })).toEqual({ status: "unavailable", windows: [] })
    expect(() => ProviderUsage.parse({ rate_limit: { primary_window: {} } })).toThrow()
  })

  test("clamps allowance and labels actual window durations", () => {
    expect(
      ProviderUsage.parse({
        rate_limit: {
          primary_window: { used_percent: 110, limit_window_seconds: 900, reset_at: 1 },
          secondary_window: { used_percent: -1, limit_window_seconds: 86400, reset_at: 1 },
        },
      }).windows,
    ).toEqual([
      { name: "1-day", remainingPercent: 100, resetsAt: 1000 },
      { name: "15-minute", remainingPercent: 0, resetsAt: 1000 },
    ])
  })

  it.effect("skips unsupported providers and API-key connections", () =>
    Effect.gen(function* () {
      const source = integration({ type: "key", key: "secret" })
      expect(yield* ProviderUsage.read(source, Provider.ID.openai)).toEqual({ status: "unsupported", windows: [] })
      expect(yield* ProviderUsage.read(source, Provider.ID.anthropic)).toEqual({ status: "unsupported", windows: [] })
    }),
  )

  it.live("uses resolved credentials and selected account, and contains upstream failures", () =>
    Effect.gen(function* () {
      const source = integration({
        type: "oauth",
        methodID: Integration.MethodID.make("chatgpt-browser"),
        access: "secret",
        refresh: "refresh",
        expires: 0,
        metadata: { accountID: "account" },
      })
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            port: 0,
            fetch(request) {
              expect(request.headers.get("authorization")).toBe("Bearer secret")
              expect(request.headers.get("chatgpt-account-id")).toBe("account")
              if (new URL(request.url).pathname === "/denied") return new Response("secret", { status: 401 })
              if (new URL(request.url).pathname === "/invalid") return Response.json({})
              return Response.json(payload)
            },
          }),
        ),
        (server) => Effect.sync(() => server.stop(true)),
      )
      for (const path of ["/usage", "/denied", "/invalid"]) {
        const request: typeof fetch = Object.assign(
          (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
            expect(url).toBe("https://chatgpt.com/backend-api/wham/usage")
            expect(init?.redirect).toBe("error")
            expect(init?.signal).toBeDefined()
            return fetch(new URL(path, server.url), init)
          },
          { preconnect: fetch.preconnect },
        )
        expect(yield* ProviderUsage.read(source, Provider.ID.openai, request)).toEqual(
          path === "/usage" ? expected : { status: "unavailable", windows: [] },
        )
      }
    }),
  )
})
