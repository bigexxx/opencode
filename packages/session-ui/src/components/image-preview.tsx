import { useDialog } from "@opencode/ui/context/dialog"
import { useI18n } from "@opencode/ui/context/i18n"
import { ImagePreview } from "@opencode/ui/image-preview"
import { createMemo, createSignal } from "solid-js"

// Marks an element that opens a preview: the image itself, or a tile that holds one.
const ITEM = "data-image-preview-item"

type PreviewItem = { src: string; alt?: string; origin: HTMLElement }

/**
 * Opens the preview for `item.origin`, a previewable image or a tile holding one. The arrow keys step through the other
 * images of the same prompt or agent reply, in the order the page shows them.
 */
export function showImagePreview(dialog: ReturnType<typeof useDialog>, item: PreviewItem) {
  const items = previewItems(item.origin)
  const start = items.findIndex((candidate) => candidate.origin === item.origin)

  if (start < 0 || items.length < 2) return dialog.show(() => <ImagePreview {...item} />)
  dialog.show(() => <GalleryPreview items={items} start={start} />)
}

function GalleryPreview(props: { items: PreviewItem[]; start: number }) {
  const [index, setIndex] = createSignal(props.start)
  const item = createMemo(() => props.items[index()])

  const step = (offset: -1 | 1) => {
    const delta = document.dir === "rtl" ? -offset : offset
    setIndex((current) => Math.min(Math.max(current + delta, 0), props.items.length - 1))
  }

  return <ImagePreview src={item().src} alt={item().alt} origin={item().origin} onStep={step} />
}

function previewItems(origin: HTMLElement): PreviewItem[] {
  const prompt = origin.closest('[data-slot="user-message-attachments"]')

  if (prompt) return collect(prompt.querySelectorAll<HTMLElement>(`[${ITEM}]`))

  // An agent reply can span several rows of one turn.
  const row = origin.closest<HTMLElement>("[data-timeline-row][data-message-id]")
  const turn = row?.dataset.messageId

  if (!row || !turn || row.dataset.timelineRow === "UserMessage") return []
  const rows = `[data-timeline-row][data-message-id="${CSS.escape(turn)}"]:not([data-timeline-row="UserMessage"])`

  return collect(document.querySelectorAll<HTMLElement>(`${rows} [${ITEM}]`))
}

function collect(elements: NodeListOf<HTMLElement>): PreviewItem[] {
  return [...elements].flatMap((element) => {
    const image = element instanceof HTMLImageElement ? element : element.querySelector("img")
    const src = image?.currentSrc || image?.getAttribute("src")

    return src ? [{ src, alt: image?.alt || undefined, origin: element }] : []
  })
}

export function createImagePreview() {
  const dialog = useDialog()
  const i18n = useI18n()

  const open = (event: MouseEvent | KeyboardEvent) => {
    const image = event.currentTarget

    if (!(image instanceof HTMLImageElement)) return
    const src = image.currentSrc || image.getAttribute("src")

    if (!src) return
    const alt = image.alt || i18n.t("ui.imagePreview.alt")
    event.preventDefault()
    event.stopPropagation()
    showImagePreview(dialog, { src, alt, origin: image })
  }

  return (root: HTMLElement) => {
    root.querySelectorAll<HTMLImageElement>("img:not([data-markdown-favicon])").forEach((image) => {
      image.setAttribute("role", "button")
      image.setAttribute("aria-haspopup", "dialog")
      image.setAttribute("aria-label", image.alt || i18n.t("ui.imagePreview.alt"))
      image.setAttribute(ITEM, "")
      image.tabIndex = 0
      image.onclick = open
      image.onkeydown = (event) => {
        if (event.key !== "Enter" && event.key !== " ") return
        open(event)
      }
    })
  }
}
