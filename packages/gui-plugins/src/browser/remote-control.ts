import { Browser } from "@opencode/plugin-browser/rpc"
import { uuid } from "@opencode/util/uuid"
import { abortError, type createCdp } from "./cdp"
import { remoteHeld, transitionRemote, type RemoteState } from "./remote-control-state"

/** A direct human-input channel. It never resolves element refs or evaluates page code. */
export function remoteControl(options: {
  cdp: ReturnType<typeof createCdp>
  generation: () => number
  stopAgent: () => void
  userInput: () => void
  url: () => string
  /**
   * Runs mouse dispatch. Under a phone or tablet preset, Chromium turns synthetic mouse events into touches and never
   * acknowledges them to CDP, so the page's device emulation must lift that conversion for the dispatch.
   */
  pointer: <T>(action: () => Promise<T>) => Promise<T>
  /**
   * Runs a capture so it gets a fresh frame even while the window draws nothing (the display asleep, the screen
   * locked), and rejects at the capture deadline instead of waiting forever. Relay sends no input until the capture
   * answers.
   */
  capture: <T>(signal: AbortSignal, redraw: (stop: AbortSignal) => Promise<T>) => Promise<T>
}) {
  let state: RemoteState = { status: "idle" }
  const held = () => remoteHeld(state, Date.now())

  return {
    held,
    async run(command: Browser.RemoteCommand, signal: AbortSignal): Promise<Browser.Result> {
      abortError(signal)

      if (command.type === "start") {
        if (held()) throw new Error("Remote control is already active.")

        state = transitionRemote(state, { type: "start", token: command.token, now: Date.now() })
        options.stopAgent()

        return { value: { remote: true }, files: [] }
      }

      if (!remoteHeld(state, Date.now()) || state.token !== command.token) throw new Error("Remote control expired.")
      state = transitionRemote(state, { type: "touch", now: Date.now() })

      if (command.type === "stop") {
        state = transitionRemote(state, { type: "stop" })

        return { value: {}, files: [] }
      }

      const generation = options.generation()
      const metrics = (await options.cdp.send("Page.getLayoutMetrics")).cssVisualViewport

      abortError(signal)

      if (command.type === "frame") {
        const capture = await options.capture(signal, () => options.cdp.send("Page.captureScreenshot", {
          format: "jpeg", quality: 65, captureBeyondViewport: false,
        }))

        abortError(signal)

        if (capture.data.length > 6_900_000) throw new Error("Browser image is too large.")

        if (generation !== options.generation()) throw new Error("The page changed. Refresh the browser image.")

        if (!remoteHeld(state, Date.now()) || state.token !== command.token) throw new Error("Remote control expired.")

        const frame = { id: uuid(), generation, width: metrics.clientWidth, height: metrics.clientHeight }
        state = transitionRemote(state, { type: "frame", frame })

        return {
          value: { frame: frame.id, width: frame.width, height: frame.height, image: capture.data, url: options.url() },
          files: [],
        }
      }

      const frame = state.status === "active" ? state.frame : undefined

      if (!remoteHeld(state, Date.now()) || state.token !== command.token || !frame || command.frame !== frame.id ||
          frame.generation !== options.generation() || frame.width !== metrics.clientWidth || frame.height !== metrics.clientHeight)
        throw new Error("The page or viewport changed. Refresh before interacting.")

      const input = command.input
      const current = frame

      // A second press must use a new image, not blindly replay a stale submission.
      state = transitionRemote(state, { type: "consume" })

      options.userInput()

      if (input.type === "text") {
        await options.cdp.send("Input.insertText", { text: input.text })
      } else if (input.type === "key") {
        const key = { key: input.key, code: input.key, windowsVirtualKeyCode: { Enter: 13, Backspace: 8, Tab: 9, Escape: 27 }[input.key] }

        await options.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...key })
        await options.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key })
      } else if (input.type === "drag") {
        const first = input.points[0]!
        const last = input.points[input.points.length - 1]!

        if (input.points.some((point, index) => point.elapsed < (input.points[index - 1]?.elapsed ?? 0)))
          throw new Error("Drag points must be in time order.")

        await options.pointer(async () => {
          await options.cdp.send("Input.dispatchMouseEvent", {
            type: "mousePressed", x: first.x * current.width, y: first.y * current.height, button: "left", buttons: 1, clickCount: 1,
          })

          try {
            const started = performance.now()

            for (const point of input.points.slice(1)) {
              const delay = point.elapsed - first.elapsed - (performance.now() - started)

              if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))

              abortError(signal)

              if (!held() || generation !== options.generation()) throw new Error("The page changed during the drag.")

              await options.cdp.send("Input.dispatchMouseEvent", {
                type: "mouseMoved", x: point.x * current.width, y: point.y * current.height, button: "left", buttons: 1,
              })
            }
          } finally {
            await options.cdp.send("Input.dispatchMouseEvent", {
              type: "mouseReleased", x: last.x * current.width, y: last.y * current.height, button: "left", buttons: 0, clickCount: 1,
            })
          }
        })
      } else {
        const point = { x: input.x * current.width, y: input.y * current.height }

        await options.pointer(async () => {
          if (input.type === "scroll")
            return options.cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...point, deltaX: 0, deltaY: input.deltaY })

          await options.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", buttons: 1, clickCount: 1 })
          await options.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", buttons: 0, clickCount: 1 })
        })
      }

      return { value: {}, files: [] }
    },
  }
}
