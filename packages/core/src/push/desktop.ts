export * as PushDesktop from "./desktop.js"

import { Context, Effect, Layer } from "effect"
import { ChildProcess } from "effect/process"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { AppProcess } from "@opencode/util/process"

// Query local macOS state only when a phone would receive an alert. The app can
// remain frontmost with every window minimized, so check for a visible window too.
const script = `
ObjC.import("AppKit")
ObjC.import("CoreGraphics")
function run() {
  const app = $.NSWorkspace.sharedWorkspace.frontmostApplication
  if (ObjC.unwrap(app.bundleIdentifier) !== "ai.opencode.desktop") return false
  const session = ObjC.deepUnwrap(ObjC.castRefToObject($.CGSessionCopyCurrentDictionary()))
  if (!session.kCGSSessionOnConsoleKey || !session.kCGSessionLoginDoneKey || session.CGSSessionScreenIsLocked) return false
  // Combined session state, any input event.
  if (!($.CGEventSourceSecondsSinceLastEventType(0, 0xffffffff) < 120)) return false
  const windows = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0)
  return ObjC.deepUnwrap(ObjC.castRefToObject(windows)).some(w =>
    w.kCGWindowOwnerPID === app.processIdentifier && w.kCGWindowLayer === 0 && w.kCGWindowAlpha > 0
  )
}
`

export class Service extends Context.Service<Service, { readonly active: Effect.Effect<boolean> }>()(
  "@opencode/PushDesktop",
) {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const processes = yield* AppProcess.Service
    if (process.platform !== "darwin") return Service.of({ active: Effect.succeed(false) })
    return Service.of({
      active: processes
        .run(ChildProcess.make("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { stdin: "ignore" }), {
          timeout: "1 second",
        })
        .pipe(
          Effect.flatMap(AppProcess.requireSuccess),
          Effect.map((result) => result.stdout.toString().trim() === "true"),
          Effect.orElseSucceed(() => false),
        ),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [AppProcess.node] })
