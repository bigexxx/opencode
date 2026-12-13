import { expect, test } from "bun:test"
import path from "node:path"
import { runElectronFixture } from "./electron-run"
import { remoteHeld, transitionRemote } from "./remote-control-state"
import { Browser } from "@opencode/plugin-browser/rpc"

test("remote control expires without frames and consumes each frame once", () => {
  const started = transitionRemote({ status: "idle" }, { type: "start", token: "client", now: 1000 })
  const captured = transitionRemote(started, { type: "frame", frame: { id: "frame", generation: 1, width: 800, height: 600 } })
  const consumed = transitionRemote(captured, { type: "consume" })

  expect(remoteHeld(started, 1000)).toBe(true)
  expect(remoteHeld(started, 1000 + Browser.REMOTE_LEASE_MS)).toBe(false)
  expect(consumed).toEqual(started)
  expect(transitionRemote(consumed, { type: "stop" })).toEqual({ status: "idle" })
})

test("human input reaches an embedded frame without opening a window, and stale frames cannot replay input", async () => {
  const result = JSON.parse(await runElectronFixture({ fixture: path.join(import.meta.dir, "remote-control.fixture.ts") }))

  expect(result).toEqual({
    stopped: 1,
    image: true,
    value: "123456",
    submitted: true,
    dragged: true,
    stale: true,
    changed: true,
    phone: true,
    hidden: true,
    released: true,
    visible: false,
  })
}, 60_000)
