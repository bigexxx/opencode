import { createServer } from "node:http"
import electron from "electron"
import { createCdp } from "./cdp"
import { createDeviceEmulation } from "./mobile-emulation"
import { remoteControl } from "./remote-control"
import { Browser } from "@opencode/plugin-browser/rpc"
import { Schema } from "effect"

const frame = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html" })
  response.end(`<body style="margin:0"><input id="entry" style="position:fixed;left:0;top:0;width:100%;height:100%;box-sizing:border-box">
    <input id="slider" type="range" min="0" max="100" value="0" style="position:fixed;left:10%;top:85%;width:80%;height:10%;margin:0">
    <script>slider.addEventListener("pointerup",()=>parent.postMessage({slider:Number(slider.value)},"*"));
    entry.addEventListener("input",()=>parent.postMessage(entry.value,"*"));
    entry.addEventListener("click",()=>parent.postMessage("clicked","*"));
    entry.addEventListener("keydown",e=>{if(e.key==="Enter")parent.postMessage("submitted","*")})</script>`)
})

const page = createServer((_request, response) => {
  const address = frame.address()

  if (!(address instanceof Object)) throw new Error("Frame did not bind")

  response.writeHead(200, { "content-type": "text/html" })
  response.end(`<body style="margin:0"><iframe style="position:fixed;inset:0;width:100%;height:100%;border:0"
    src="http://127.0.0.1:${address.port}/"></iframe><script>window.received="";onmessage=e=>window.received=e.data</script>`)
})

async function main() {
  await electron.app.whenReady()

  await new Promise<void>((resolve) => frame.listen(0, "127.0.0.1", resolve))

  await new Promise<void>((resolve) => page.listen(0, "127.0.0.1", resolve))

  const address = page.address()

  if (!(address instanceof Object)) throw new Error("Page did not bind")

  const win = new electron.BrowserWindow({ show: false, width: 800, height: 600 })

  const cdp = createCdp(win.webContents)

  const device = createDeviceEmulation(cdp, new Map())

  let stopped = 0

  let generation = 1

  const remote = remoteControl({
    cdp,
    generation: () => generation,
    url: () => win.webContents.getURL(),
    stopAgent: () => stopped++,
    userInput: () => undefined,
    pointer: (action) => device.mouse(action),
  })

  const signal = new AbortController().signal

  const token = "remote-test-token-with-at-least-32-characters"

  try {
    await win.loadURL(`http://127.0.0.1:${address.port}/`)
    await remote.run({ type: "start", token }, signal)
    const capture = Schema.decodeUnknownSync(Browser.RemoteFrame)((await remote.run({ type: "frame", token }, signal)).value)
    await remote.run({ type: "input", token, frame: capture.frame, input: { type: "tap", x: 0.5, y: 0.5 } }, signal)
    const next = Schema.decodeUnknownSync(Browser.RemoteFrame)((await remote.run({ type: "frame", token }, signal)).value)
    await remote.run({ type: "input", token, frame: next.frame, input: { type: "text", text: "123456" } }, signal)
    const value = await win.webContents.executeJavaScript("new Promise(resolve=>{if(window.received)resolve(window.received);else addEventListener('message',e=>resolve(e.data),{once:true})})")
    const stale = await remote.run({ type: "input", token, frame: next.frame, input: { type: "text", text: "again" } }, signal).then(() => false, () => true)
    const keyFrame = Schema.decodeUnknownSync(Browser.RemoteFrame)((await remote.run({ type: "frame", token }, signal)).value)
    await remote.run({ type: "input", token, frame: keyFrame.frame, input: { type: "key", key: "Enter" } }, signal)
    const submitted = await win.webContents.executeJavaScript("new Promise(resolve=>{if(window.received==='submitted')resolve(true);else addEventListener('message',e=>resolve(e.data==='submitted'),{once:true})})")
    const dragFrame = Schema.decodeUnknownSync(Browser.RemoteFrame)((await remote.run({ type: "frame", token }, signal)).value)
    await remote.run({ type: "input", token, frame: dragFrame.frame, input: { type: "drag", points: [
      { x: 0.11, y: 0.9, elapsed: 0 },
      { x: 0.5, y: 0.9, elapsed: 0 },
      { x: 0.85, y: 0.9, elapsed: 0 },
    ] } }, signal)
    const dragged = await win.webContents.executeJavaScript("new Promise(resolve=>{if(window.received?.slider!==undefined)resolve(window.received.slider>80);else addEventListener('message',e=>resolve(e.data.slider>80),{once:true})})")
    const beforeNavigation = Schema.decodeUnknownSync(Browser.RemoteFrame)((await remote.run({ type: "frame", token }, signal)).value)
    generation++
    const changed = await remote.run({ type: "input", token, frame: beforeNavigation.frame, input: { type: "tap", x: 0.5, y: 0.5 } }, signal).then(() => false, () => true)
    // Under a phone preset Chromium converts mouse events to touches and never acknowledges them to CDP.
    await device.apply({ viewport: { mode: "fixed", width: 402, height: 874, preset: "iphone-18-pro" }, scale: 1 })
    const phoneFrame = Schema.decodeUnknownSync(Browser.RemoteFrame)((await remote.run({ type: "frame", token }, signal)).value)
    const phoneClick = win.webContents.executeJavaScript("new Promise(resolve=>addEventListener('message',e=>{if(e.data==='clicked')resolve(true)}))")
    const phoneTap = remote.run({ type: "input", token, frame: phoneFrame.frame, input: { type: "tap", x: 0.5, y: 0.3 } }, signal).then(() => phoneClick)
    const phone = await Promise.race([phoneTap, new Promise<string>((resolve) => setTimeout(() => resolve("hung"), 10_000))])
    await remote.run({ type: "stop", token }, signal)
    console.log(JSON.stringify({ stopped, image: capture.image.length > 0, value, submitted, dragged, stale, changed, phone, released: !remote.held(), visible: win.isVisible() }))
  } finally {
    cdp.dispose()
    win.destroy()
    page.close()
    frame.close()
    electron.app.quit()
  }
}

void main()
