import { createServer } from "node:http"
import electron from "electron"
import { createCdp } from "./cdp"
import { attachChildren, releaseWorker } from "./child-targets"

// The Electron main process of `electron-workers.test.ts`, bundled and run by the pinned Electron. It guards a page's
// child targets as a pane tab does and prints, as one JSON line, which of the page's workers started.

const scripts = [
  ["/worker.js", `postMessage("worker")`],
  ["/outer.js", `const inner = new Worker("/inner.js"); inner.onmessage = (event) => postMessage(event.data)`],
  ["/inner.js", `postMessage("nested")`],
] as const

const page = `<!doctype html><title>workers</title><script>
const seen = []
const report = (name) => { seen.push(name); document.title = seen.sort().join(",") }
onmessage = event => report(event.data)
new Worker("/worker.js").onmessage = (event) => report(event.data)
new Worker("/outer.js").onmessage = (event) => report(event.data)
</script><iframe src="http://localhost:PORT/frame"></iframe>`

const frame = `<!doctype html><script>
const worker = new Worker("/worker.js")
worker.onmessage = event => parent.postMessage("frame-" + event.data, "*")
</script>`

const server = createServer((request, response) => {
  const script = scripts.find(([path]) => path === request.url)?.[1]
  response.writeHead(200, {
    "content-type": script ? "text/javascript" : "text/html",
    "x-content-type-options": "nosniff",
  })
  response.end(script ?? (request.url === "/frame" ? frame : page.replace("PORT", String(request.socket.localPort))))
})

void electron.app.whenReady().then(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  const win = new electron.BrowserWindow({ show: false })
  const view = new electron.WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } })
  win.contentView.addChildView(view)
  const contents = view.webContents
  const cdp = createCdp(contents)

  let frameWorker: string | undefined
  let released = false

  cdp.on("Target.detachedFromTarget", ({ sessionId }) => {
    if (sessionId === frameWorker) released = true
  })
  cdp.on("Target.attachedToTarget", ({ sessionId, targetInfo }, parent) => {
    if (targetInfo.type === "iframe")
      void attachChildren(cdp, sessionId).then(() => cdp.send("Runtime.runIfWaitingForDebugger", {}, sessionId))

    if (targetInfo.type !== "worker") return

    if (parent) frameWorker = sessionId

    void releaseWorker(cdp, sessionId, parent)
  })
  await attachChildren(cdp)
  await contents.loadURL(`http://127.0.0.1:${address instanceof Object ? address.port : 0}/`)

  const deadline = Date.now() + 10_000

  while ((contents.getTitle() !== "frame-worker,nested,worker" || !released) && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 50))

  console.log(JSON.stringify({ started: contents.getTitle(), released }))
  server.close()
  electron.app.exit(0)
})
