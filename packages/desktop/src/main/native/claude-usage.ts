import { execFile } from "node:child_process"
import { homedir } from "node:os"
import { Option, Schema } from "effect"
import type { Provider } from "@opencode/schema/provider"

const reply = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.Literal("control_response"),
    response: Schema.Struct({
      request_id: Schema.Literal("weekly-usage"),
      subtype: Schema.Literal("success"),
      response: Schema.Struct({
        rate_limits_available: Schema.Literal(true),
        rate_limits: Schema.Struct({
          limits: Schema.Array(
            Schema.Struct({
              kind: Schema.String,
              percent: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
              resets_at: Schema.NullOr(Schema.String),
              scope: Schema.optional(
                Schema.NullOr(
                  Schema.Struct({
                    model: Schema.optional(Schema.NullOr(Schema.Struct({ display_name: Schema.String }))),
                  }),
                ),
              ),
            }),
          ),
        }),
      }),
    }),
  }),
)

export function claudeWeeklyWindows(output: string): Provider.UsageWindow[] {
  for (const line of output.split("\n")) {
    const data = Schema.decodeUnknownOption(reply)(line)

    if (Option.isNone(data)) continue

    return data.value.response.response.rate_limits.limits.flatMap((row) => {
      const name = row.kind === "weekly_all" ? "Weekly" : row.kind === "weekly_scoped" && row.scope?.model?.display_name
      const resetsAt = Date.parse(row.resets_at ?? "")

      if (!name || !Number.isFinite(resetsAt)) return []

      return [{ name, remainingPercent: 100 - row.percent, resetsAt }]
    })
  }

  return []
}

/** Ask the local CLI for its plan counters without sending a prompt or reading login tokens or transcripts. */
export function readClaudeWeeklyUsage() {
  return new Promise<Provider.UsageWindow[]>((resolve) => {
    const child = execFile(
      process.env.OPENCODE_CLAUDE_PATH || "claude",
      [
        "--safe-mode",
        "-p",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--verbose",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
      ],
      { cwd: homedir(), timeout: 12_000, maxBuffer: 1024 * 1024 },
      (error, stdout) => resolve(error ? [] : claudeWeeklyWindows(stdout)),
    )

    child.stdin?.on("error", () => resolve([]))
    child.stdin?.end(
      JSON.stringify({
        type: "control_request",
        request_id: "weekly-usage",
        request: { subtype: "get_usage", skip_behaviors: true },
      }) + "\n",
    )
  })
}
