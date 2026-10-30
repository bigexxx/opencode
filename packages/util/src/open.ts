import open from "open"
import { execFile } from "node:child_process"
import { stat } from "node:fs/promises"
import { dirname, resolve, sep } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"

export function openUrl(input: string) {
  const url = URL.canParse(input) ? new URL(input) : undefined
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:"))
    return Promise.reject(new Error(`Only http and https links can be opened in the browser: ${input}`))
  return open(url.href)
}

export function openPath(path: string) {
  return open(path)
}

export function linkTarget(input: string, directory: string) {
  if (!input || input.startsWith("//") || input.startsWith("\\\\")) throw new Error("Expected a local file or web link")
  const url = new URL(input, pathToFileURL(resolve(directory) + sep))
  if (url.protocol === "http:" || url.protocol === "https:") return { type: "web" as const, url: url.href }
  if (url.protocol !== "file:") throw new Error(`Unsupported link protocol: ${url.protocol}`)
  if (url.hostname && url.hostname !== "localhost") throw new Error("Only local file links can be revealed")
  return { type: "file" as const, path: fileURLToPath(url) }
}

/** Reveal local files without launching their associated application. */
export async function openLink(input: string, directory: string) {
  const target = linkTarget(input, directory)
  if (target.type === "web") return openUrl(target.url)
  const info = await stat(target.path)
  if (process.platform === "darwin") {
    await promisify(execFile)("open", ["-R", target.path])
    return
  }
  return openPath(info.isDirectory() ? target.path : dirname(target.path))
}
