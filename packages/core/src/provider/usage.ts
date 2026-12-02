export * as ProviderUsage from "./usage.js"

import { Provider } from "@opencode/schema/provider"
import { Effect, Schema } from "effect"
import { Integration } from "../integration.js"

const Window = Schema.Struct({
  used_percent: Schema.Finite,
  limit_window_seconds: Schema.Finite.check(Schema.isGreaterThan(0)),
  reset_at: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
})
const Usage = Schema.Struct({
  rate_limit: Schema.NullOr(
    Schema.Struct({
      primary_window: Schema.optional(Schema.NullOr(Window)),
      secondary_window: Schema.optional(Schema.NullOr(Window)),
    }),
  ),
})

export function parse(input: unknown): Provider.Usage {
  const data = Schema.decodeUnknownSync(Usage)(input)
  const windows = [data.rate_limit?.primary_window, data.rate_limit?.secondary_window]
    .filter((window) => window !== undefined && window !== null)
    .sort((a, b) => b.limit_window_seconds - a.limit_window_seconds)
    .map((window) => ({
      name:
        window.limit_window_seconds === 604800
          ? "Weekly"
          : window.limit_window_seconds % 86400 === 0
            ? `${window.limit_window_seconds / 86400}-day`
            : window.limit_window_seconds % 3600 === 0
              ? `${window.limit_window_seconds / 3600}-hour`
              : `${Math.ceil(window.limit_window_seconds / 60)}-minute`,
      remainingPercent: Math.max(0, Math.min(100, 100 - window.used_percent)),
      resetsAt: window.reset_at * 1000,
    }))
  return { status: windows.length ? "available" : "unavailable", windows }
}

export const read = Effect.fn("ProviderUsage.read")(
  function* (
    integration: { connection: Pick<Integration.Interface["connection"], "active" | "resolve"> },
    providerID: Provider.ID,
    request = fetch,
  ) {
    if (providerID !== Provider.ID.openai) return { status: "unsupported", windows: [] } satisfies Provider.Usage
    const connection = yield* integration.connection.active(Integration.ID.make("openai"))
    const credential = connection ? yield* integration.connection.resolve(connection) : undefined
    if (
      credential?.type !== "oauth" ||
      (credential.methodID !== "chatgpt-browser" && credential.methodID !== "chatgpt-headless")
    )
      return { status: "unsupported", windows: [] } satisfies Provider.Usage

    // Resolve through Integration so account selection and token refresh match model requests.
    return yield* Effect.tryPromise(async (signal) => {
      const account = credential.metadata?.accountID
      const response = await request("https://chatgpt.com/backend-api/wham/usage", {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${credential.access}`,
          ...(typeof account === "string" ? { "ChatGPT-Account-Id": account } : {}),
        },
        redirect: "error",
        signal,
      })
      if (!response.ok) return { status: "unavailable", windows: [] } satisfies Provider.Usage
      return parse(await response.json())
    })
  },
  (effect) =>
    effect.pipe(
      Effect.timeout("10 seconds"),
      Effect.orElseSucceed((): Provider.Usage => ({ status: "unavailable", windows: [] })),
    ),
)

export const readClaude = Effect.fn("ProviderUsage.readClaude")(function* () {
  const windows = yield* Effect.tryPromise(async (signal) => {
    const { readClaudeWeeklyUsage } = await import("@opencode/util/claude-usage")
    return await readClaudeWeeklyUsage(signal)
  }).pipe(Effect.orElseSucceed(() => []))
  return { status: windows.length ? "available" : "unavailable", windows } satisfies Provider.Usage
})
