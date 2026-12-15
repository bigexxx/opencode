import type { PromptAttachment } from "@opencode/client/promise"
import { useDialog } from "@opencode/ui/context/dialog"
import { useI18n } from "@opencode/ui/context/i18n"
import { Icon } from "@opencode/ui/icon"
import { getFilename } from "@opencode/util/path"
import { createMemo, Match, onCleanup, Switch } from "solid-js"
import type { SessionUserAttachmentReference } from "../actions"
import { showImagePreview } from "../components/image-preview"
import { useData } from "../context"
import { useMarkdown } from "../context/markdown"
import { createAttachmentMedia } from "./attachment-media"
import { resolveAttachmentMediaTarget, UNREADABLE_ATTACHMENT_MEDIA_TARGET } from "./attachment-media-machine"

export function UserImage(props: { file: PromptAttachment | SessionUserAttachmentReference }) {
  const data = useData()
  const markdown = useMarkdown()
  const dialog = useDialog()
  const i18n = useI18n()
  const name = () => getFilename(props.file.name ?? "") || i18n.t("ui.message.attachment.alt")

  const size = () => {
    const file = props.file

    return "uri" in file ? file : undefined
  }

  const media = createMemo(() => {
    const file = props.file

    if (!("path" in file)) {
      return createAttachmentMedia(
        createMemo(() =>
          resolveAttachmentMediaTarget(file, { peekMedia: data.peekMedia, hasReader: !!data.readMedia }),
        ),
      )
    }

    // Path-only attachments have no stored snapshot. Read exactly the file the user sent.
    const read = markdown?.readImage

    if (!read) return createAttachmentMedia(() => UNREADABLE_ATTACHMENT_MEDIA_TARGET)
    const path = file.path
    let url: string | undefined
    onCleanup(() => {
      if (url) URL.revokeObjectURL(url)
    })

    return createAttachmentMedia(
      () => ({ kind: "remote", key: path, uri: path, mime: file.mime }),
      async (path, _, signal) => {
        const blob = await read(path, signal, { exact: true })

        if (!blob || signal.aborted) return
        url = URL.createObjectURL(blob)

        return url
      },
    )
  })

  const view = () => media().view()

  return (
    <button
      type="button"
      data-slot="user-message-attachment"
      data-type="image"
      data-image-preview-item
      data-clickable={view().clickable ? "true" : undefined}
      data-placeholder={view().placeholder ? "true" : undefined}
      data-width={size()?.width}
      data-height={size()?.height}
      disabled={!view().clickable}
      aria-haspopup={view().src ? "dialog" : undefined}
      title={"path" in props.file ? props.file.path : props.file.name}
      onClick={(event) => {
        const src = view().src

        if (src) return showImagePreview(dialog, { src, alt: name(), origin: event.currentTarget })

        if (view().canRetry) media().retry()
      }}
    >
      <Switch>
        <Match when={view().src}>
          {(src) => (
            <img
              data-slot="user-message-attachment-image"
              src={src()}
              width={size()?.width}
              height={size()?.height}
              alt={name()}
            />
          )}
        </Match>
        <Match when={view().status === "failed"}>
          <span
            data-slot="user-message-attachment-icon"
            role="img"
            aria-label={i18n.t("ui.fileMedia.state.error", { kind: i18n.t("ui.fileMedia.kind.image") })}
          >
            <Icon name="outline-photo" size="small" />
          </span>
        </Match>
      </Switch>
    </button>
  )
}
