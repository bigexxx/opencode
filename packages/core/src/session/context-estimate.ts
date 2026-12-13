import type { LLMRequest } from "@opencode/ai/effect"
import type { SessionMessage } from "@opencode/schema/session-message"
import { Option, Predicate, Schema } from "effect"
import { Token } from "../util/token.js"
import { estimatePart, estimateTool } from "./compaction.js"

type Category = SessionMessage.ContextEstimate[number]["category"]
const Sources = Schema.Struct({
  experimental: Schema.Struct({
    instructions: Schema.Array(Schema.Struct({ key: Schema.String, text: Schema.String })),
  }),
})

/** Count the prepared input, not UI messages (which include pruned history and local metadata). */
export function contextEstimate(
  request: Pick<LLMRequest, "system" | "messages" | "tools">,
): SessionMessage.ContextEstimate {
  const groups = new Map<Category, Map<string, number>>()
  function add(category: Category, tokens: number, name = "") {
    if (!tokens) return
    const rows = groups.get(category) ?? new Map<string, number>()
    rows.set(name, tokens + (rows.get(name) ?? 0))
    groups.set(category, rows)
  }

  function instructions(text: string) {
    for (const block of text.split(/\n\n(?=Instructions from: )/)) {
      add("instructions", Token.estimate(block), /^Instructions from: ([^\n]+)/.exec(block)?.[1])
    }
  }
  function listing(text: string, re: RegExp, category: Category, fallback: string) {
    let offset = 0
    for (const match of text.matchAll(re)) {
      add("system", Token.estimate(text.slice(offset, match.index)), fallback)
      add(category, Token.estimate(match[0]), match[1])
      offset = match.index + match[0].length
    }
    add("system", Token.estimate(text.slice(offset)), fallback)
  }
  for (const [index, part] of request.system.entries()) {
    const source = Option.getOrUndefined(Schema.decodeUnknownOption(Sources)(part.metadata))?.experimental.instructions
    if (!source || source.map((s) => s.text).join("\n\n") !== part.text) {
      add(index === 0 ? "agent" : "system", Token.estimate(part.text))
      continue
    }
    for (const item of source) {
      if (item.key === "core/instructions") instructions(item.text)
      else if (item.key === "core/skill-guidance")
        listing(item.text, /<skill>\s*<id>[^<]+<\/id>\s*<name>([^<]+)<\/name>[\s\S]*?<\/skill>/g, "skills", item.key)
      else if (item.key === "core/mcp-guidance")
        listing(item.text, /<server name="([^"]+)">[\s\S]*?<\/server>/g, "tools", item.key)
      else if (item.key === "core/codemode")
        listing(
          item.text,
          /^- ([\w.-]+) \(\d+ tools?\b[^\n]*(?:\n(?!- [\w.-]+ \(\d+ tools?\b)[^\n]*)*/gm,
          "tools",
          item.key,
        )
      else add("system", Token.estimate(item.text), item.key)
    }
  }
  for (const tool of request.tools) add("tools", estimateTool(tool), tool.name)
  for (const msg of request.messages) {
    for (const part of msg.content) {
      if (part.type === "media") {
        add("media", estimatePart(part))
        continue
      }
      if (part.type === "tool-result") {
        const text = part.result.type === "text" ? part.result.value : undefined
        const skill =
          part.name === "skill" && Predicate.isString(text) && /^<skill_content name="([^"\n]+)">/.exec(text)?.[1]
        if (skill) add("skills", estimatePart(part), skill)
        else add("results", estimatePart(part), part.name)
        continue
      }
      if (part.type === "text") {
        const skill = msg.role === "user" && /^<skill_content name="([^"\n]+)">/.exec(part.text)?.[1]
        if (skill) {
          add("skills", estimatePart(part), skill)
          continue
        }
        if (part.text.startsWith("Instructions from: ")) {
          instructions(part.text)
          continue
        }
      }
      add(msg.role === "assistant" ? "assistant" : msg.role === "user" ? "user" : "system", estimatePart(part))
    }
  }
  return Array.from(groups).flatMap(([category, rows]) =>
    Array.from(rows, ([name, tokens]) => (name ? { category, name, tokens } : { category, tokens })),
  )
}
