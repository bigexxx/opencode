import { PushDesktop } from "@opencode/core/push/desktop"
import { Effect, Layer } from "effect"

export const desktopAway = PushDesktop.node.replace(Layer.succeed(PushDesktop.Service, { active: Effect.succeed(false) }))
