export * as OpenAIImages from "./openai-images.js"

import { Media } from "@opencode/ai/effect"
import type { OpenAIImageOptions } from "@opencode/ai/providers/openai"
import type { ImageFile, ImageRequest } from "@opencode/schema/generate"
import { Effect, Schema } from "effect"
import { Integration } from "../../integration.js"
import type { Model } from "../../model.js"

export const codexURL = "https://chatgpt.com/backend-api/codex"
export const subscription = "gpt-image-2"

export const Options = Schema.Struct({
  quality: Schema.optionalKey(Schema.Literals(["auto", "low", "medium", "high", "xhigh", "max"])),
  complexity: Schema.optionalKey(Schema.Literals(["low", "medium", "high"])).annotate({
    description: "Planning effort before rendering. Use high for dense text or complex layouts.",
  }),
  size: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^(auto|[1-9]\d{0,3}x[1-9]\d{0,3})$/))).annotate({
    description: "Exact WIDTHxHEIGHT in multiples of 16, or auto. Replaces aspect and resolution.",
  }),
  background: Schema.optionalKey(Schema.Literals(["auto", "opaque", "transparent"])),
  outputFormat: Schema.optionalKey(Schema.Literals(["png", "jpeg", "webp", "svg", "gif"])).annotate({
    description: "PNG by default. For animated GIF describe the motion and loop in the prompt.",
  }),
  outputCompression: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))).annotate({
    description: "JPEG or WebP compression percentage.",
  }),
  frameCount: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 16 }))).annotate({
    description: "GIF only, defaults to 9 frames.",
  }),
  frameDurationMs: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 2000 }))).annotate({
    description: "GIF only, milliseconds per frame, defaults to 200.",
  }),
  svgModel: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))).annotate({
    description: "SVG author model only if explicitly requested and enabled for the API project.",
  }),
  mask: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))).annotate({
    description: "Path or URL of a PNG mask matching the first image. Transparent pixels mark the edit area.",
  }),
  markup: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))).annotate({
    description: "Path or URL of a transparent PNG with annotations over the first image, same dimensions. Omit mask.",
  }),
})

export type Input = Omit<typeof Options.Type, "mask" | "markup"> & {
  readonly mask?: ImageFile
  readonly markup?: ImageFile
}

export function request(files: ImageRequest["images"], options: Input) {
  // Nested fields need JSON edits. Data URLs keep the authorized file bytes inline.
  const json = files?.length && (options.markup || options.svgModel)
  const images = files?.map((file) =>
    json
      ? Media.url(`data:${file.mime};base64,${file.data}`, { mediaType: file.mime })
      : Media.base64(file.data, file.mime),
  )
  const native: OpenAIImageOptions = {
    size: options.size,
    quality: options.quality,
    complexity: options.complexity,
    background: options.background,
    outputFormat: options.outputFormat,
    outputCompression: options.outputCompression,
    frame_count: options.frameCount,
    frame_duration_ms: options.frameDurationMs,
    svg: options.svgModel ? { model: options.svgModel } : undefined,
    mask: options.mask && Media.base64(options.mask.data, options.mask.mime),
    markup: options.markup && { image_url: `data:image/png;base64,${options.markup.data}` },
    store: json ? false : undefined,
  }
  return { images, native }
}

export function validate(
  options: typeof Options.Type,
  request: { aspect?: string; resolution?: string; images?: readonly string[] },
) {
  const format = options.outputFormat ?? "png"
  if (options.mask && options.markup) return "Use either mask or markup."
  if ((options.mask || options.markup) && !request.images?.length) return "Mask and markup require an input image."
  if (options.background === "transparent" && format !== "png" && format !== "webp")
    return "Transparent backgrounds require PNG or WebP."
  if (options.outputCompression !== undefined && format !== "jpeg" && format !== "webp")
    return "outputCompression requires JPEG or WebP."
  if (options.svgModel && format !== "svg") return "svgModel requires SVG output."
  if ((options.frameCount !== undefined || options.frameDurationMs !== undefined) && format !== "gif")
    return "frameCount and frameDurationMs require GIF output."
  if (options.size === undefined) return
  if (request.aspect !== undefined || request.resolution !== undefined) return "Use size without aspect or resolution."
  if (options.size === "auto") return
  const [width, height] = options.size.split("x").map(Number)
  const pixels = width * height
  if (width % 16 || height % 16 || Math.max(width, height) > 3840)
    return "Each side must be a multiple of 16 up to 3840 pixels."
  if (
    pixels > 8_294_400 ||
    (format !== "gif" && (pixels < 655_360 || Math.max(width, height) > 3 * Math.min(width, height)))
  )
    return "Use 655,360–8,294,400 pixels and an aspect ratio between 1:3 and 3:1."
}

export function codex(model: Model.Info) {
  return model.providerID === "openai" && model.settings?.baseURL === codexURL
}

export function apiOnly(id: string) {
  return supportsOptions(id) || /^gpt-image-2\.5-(flare|sunburst)$/.test(id)
}

export function supportsOptions(id: string) {
  return id === "gpt-image-2.6-flare" || id === "gpt-image-2.6-sunburst"
}

export function usesSecondaryKey(model: Model.Info) {
  return codex(model) && apiOnly(model.modelID)
}

// A Codex login can coexist with a saved key. Never guess which billing account to use.
export const apiConnection = Effect.fnUntraced(function* (integrations: Integration.Interface) {
  const integration = yield* integrations.get(Integration.ID.make("openai"))
  const keys = integration?.connections.filter((item) => item.type === "credential" && item.method === "key") ?? []
  if (keys.length) return keys.length === 1 ? keys[0] : undefined
  return integration?.connections.find((item) => item.type === "env" && item.name === "OPENAI_API_KEY")
})
