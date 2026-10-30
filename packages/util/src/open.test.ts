import { describe, expect, test } from "bun:test"
import { linkTarget, openLink, openUrl } from "./open.js"
import { tmpdir } from "node:os"
import { join } from "node:path"

describe("openUrl", () => {
  test("rejects values that are not URLs", async () => {
    await expect(openUrl("not a url")).rejects.toThrow("Only http and https links")
    await expect(openUrl("")).rejects.toThrow("Only http and https links")
  })

  test("rejects non-http schemes", async () => {
    await expect(openUrl("file:///etc/hosts")).rejects.toThrow("Only http and https links")
    await expect(openUrl("javascript:alert(1)")).rejects.toThrow("Only http and https links")
    await expect(openUrl("ms-msdt:/id PCWDiagnostic")).rejects.toThrow("Only http and https links")
    await expect(openUrl("\\\\server\\share\\file.html")).rejects.toThrow("Only http and https links")
  })
})

describe("local link targets", () => {
  test("resolves relative links against the session directory", () => {
    expect(linkTarget("tmp/previews/image.png", "/project")).toEqual({
      type: "file",
      path: "/project/tmp/previews/image.png",
    })
  })

  test("decodes file URLs and ignores link fragments", () => {
    expect(linkTarget("file:///tmp/my%20image.png#preview", "/project")).toEqual({
      type: "file",
      path: "/tmp/my image.png",
    })
    expect(linkTarget("images/my%20image.png", "/project")).toEqual({
      type: "file",
      path: "/project/images/my image.png",
    })
  })

  test("preserves web links", () => {
    expect(linkTarget("https://example.com/image.png", "/project")).toEqual({
      type: "web",
      url: "https://example.com/image.png",
    })
  })

  test("rejects remote files and executable protocols", () => {
    for (const value of [
      "",
      "//server/share",
      "\\\\server\\share",
      "file://server/share",
      "javascript:alert(1)",
      "ms-msdt:/id",
    ])
      expect(() => linkTarget(value, "/project")).toThrow()
  })

  test("rejects missing files before launching a file manager", async () => {
    await expect(openLink(join(tmpdir(), crypto.randomUUID(), "missing.png"), "/project")).rejects.toThrow()
  })
})
