import { expect, test } from "bun:test"
import { Message, SystemPart, ToolResultPart } from "@opencode/ai/effect"
import { contextEstimate } from "@opencode/core/session/context-estimate"
import { Token } from "@opencode/core/util/token"

test("attributes listed and loaded skills once, separately from other tool results and instruction files", () => {
  const listing = "<skill>\n<id>kit</id>\n<name>Kit</name>\n<description>Useful kit</description>\n</skill>"
  const loaded = '<skill_content name="Kit">\n# Kit\nRead this.\n</skill_content>'
  const instructions = "Instructions from: /project/AGENTS.md\nFollow the guide."
  const sources = [
    { key: "core/skill-guidance", text: `<available_skills>\n${listing}\n</available_skills>` },
    { key: "core/instructions", text: instructions },
  ]
  const rows = contextEstimate({
    system: [
      SystemPart.make("You are the agent."),
      {
        ...SystemPart.make(sources.map((s) => s.text).join("\n\n")),
        metadata: { experimental: { instructions: sources } },
      },
    ],
    tools: [],
    messages: [
      Message.make({
        role: "tool",
        content: [
          ToolResultPart.make({ name: "skill", id: "1", result: { type: "text", value: loaded } }),
          ToolResultPart.make({ name: "read", id: "2", result: { type: "text", value: "file contents" } }),
        ],
      }),
    ],
  })
  expect(rows.filter((row) => row.category === "skills")).toEqual([
    { category: "skills", name: "Kit", tokens: Token.estimate(listing) + Token.estimate(loaded) },
  ])
  expect(rows.filter((row) => row.category === "results")).toEqual([
    { category: "results", name: "read", tokens: Token.estimate("file contents") },
  ])
  expect(rows).toContainEqual({
    category: "instructions",
    name: "/project/AGENTS.md",
    tokens: Token.estimate(instructions),
  })
})
