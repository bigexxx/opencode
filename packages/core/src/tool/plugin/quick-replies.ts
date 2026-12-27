export * as QuickRepliesTool from "./quick-replies.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { Permission } from "../../permission.js"

export const name = "quick_replies"

const description = `Call \`${name}\` directly. Never look it up with Code Mode's \`search\` or call it inside \`execute\`.
When the requested work is complete and there is a clear optional next step, call it once as the last tool before your final answer. Offer 1–3 distinct quick replies in the user's language, most useful first. Skip it when nothing naturally follows.
After a follow-up question, offer previously suggested actions again if they are still relevant, still pending, and the user hasn't declined them.
Each button sends a normal user message only if tapped. This tool never waits for a reply or grants approval. Never defer requested work to a button. Use question for decisions you need to proceed.
Keep the final answer self-contained. Don't repeat the buttons in it.`

const line = Schema.String.check(Schema.isPattern(/^\S(?:.*\S)?$/u))
const Reply = Schema.Struct({
  label: line.check(Schema.isMaxLength(32)).annotate({ description: "Short button text, also sent by default." }),
  prompt: Schema.optionalKey(line.check(Schema.isMaxLength(120))).annotate({
    description: "Only if the label needs context: the exact message to display and send, with the same intent.",
  }),
})
export const Input = Schema.Struct({
  replies: Schema.Array(Reply).check(
    Schema.isBetweenLength(1, 3),
    Schema.makeFilter((items) => new Set(items.map((item) => item.label)).size === items.length, {
      expected: "distinct button labels",
    }),
  ),
})

export const supported = Schema.is(Schema.Struct({ quickReplies: Schema.Literal(true) }))

export const Plugin = {
  id: "opencode.tool.quick-replies",
  effect: Effect.fn("QuickRepliesTool.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          execute: (input, context) =>
            Effect.gen(function* () {
              const allowed = yield* permission
                .allows({ action: name, resources: ["*"], ...Permission.invocation(context) })
                .pipe(Effect.mapError((error) => new ToolFailure({ message: "Cannot check quick replies", error })))
              if (!allowed)
                return yield* new ToolFailure({ message: "Quick replies disabled. Finish without suggestions." })
              return {
                content: "Quick replies saved. No action selected. Give your final answer now.",
                // The recorded call input precedes tool input repair and may contain a stringified array.
                metadata: { replies: input.replies },
              }
            }),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
