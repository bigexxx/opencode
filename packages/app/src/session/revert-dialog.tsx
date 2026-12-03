import { ClientError } from "@opencode/client"
import type { FileDiffInfo } from "@opencode/client/promise"
import { resolveFileDiff } from "@opencode/session-ui/session-diff"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { useFileComponent } from "@opencode/ui/context/file"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { DiffChanges } from "@opencode/ui/diff-changes"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { SegmentedControl, SegmentedControlItem } from "@opencode/ui/segmented-control"
import { createSignal, For, Match, onCleanup, onMount, Show, Switch, untrack } from "solid-js"
import { Dynamic } from "solid-js/web"
import { useLanguage } from "@/runtime/i18n/language"
import {
  openRevertDialog,
  REVERT_PREVIEW_TIMEOUT_MS,
  transitionRevertDialog,
  viewRevertDialog,
  type RevertDialogEffect,
  type RevertDialogEvent,
} from "./revert-dialog-machine"

/**
 * Confirms a revert to an earlier prompt: whether to put files back, and exactly which files that changes. The list
 * comes from the server's dry run of the same staging, so it includes later edits the revert would overwrite.
 */
export function RevertDialog(props: {
  preview: (files: boolean, signal: AbortSignal) => Promise<readonly FileDiffInfo[]>
  onConfirm: (files: boolean) => void
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const opened = openRevertDialog()
  const [state, setState] = createSignal(opened.state)
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set())
  const view = () => viewRevertDialog(state())
  let preview: { controller: AbortController; timer: ReturnType<typeof setTimeout> } | undefined

  const dispatch = (event: RevertDialogEvent) => {
    const next = transitionRevertDialog(untrack(state), event)

    if (next.state !== untrack(state)) setState(next.state)
    next.effects.forEach(run)
  }

  function run(effect: RevertDialogEffect) {
    if (effect.type === "preview.abort") return stop()

    if (effect.type === "revert.run") return props.onConfirm(effect.files)

    if (effect.type === "dialog.close") return dialog.close()

    stop()

    const attempt = effect.attempt

    const active = {
      controller: new AbortController(),
      timer: setTimeout(() => dispatch({ type: "preview.timed-out", attempt }), REVERT_PREVIEW_TIMEOUT_MS),
    }

    preview = active
    void Promise.try(() => props.preview(effect.files, active.controller.signal))
      .then(
        (files) => dispatch({ type: "preview.loaded", attempt, files }),
        (cause: unknown) =>
          dispatch(
            // A server without the route answers 404 with no JSON body; a known error carries one.
            cause instanceof ClientError && cause.reason === "UnsupportedContentType"
              ? { type: "preview.unsupported", attempt }
              : { type: "preview.failed", attempt, error: cause instanceof Error ? cause.message : String(cause) },
          ),
      )
      .finally(() => {
        if (preview === active) stop()
      })
  }

  function stop() {
    if (!preview) return
    clearTimeout(preview.timer)
    preview.controller.abort()
    preview = undefined
  }

  onMount(() => opened.effects.forEach(run))
  onCleanup(() => dispatch({ type: "disposed" }))

  const toggle = (file: string) =>
    setExpanded((open) => {
      const next = new Set(open)

      if (!next.delete(file)) next.add(file)

      return next
    })

  return (
    <Dialog size="large" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("session.revert.dialog.title")}
          description={language.t("session.revert.dialog.description")}
        />
      </DialogHeader>
      <DialogBody class="flex min-h-0 flex-1 flex-col gap-3 px-5 pb-2">
        <div class="flex flex-col gap-1.5">
          <SegmentedControl
            value={view().files ? "files" : "conversation"}
            onChange={(value) => value && dispatch({ type: "files.changed", files: value === "files" })}
            aria-label={language.t("session.revert.dialog.files.label")}
            class="segmented-control-v2--full-width"
          >
            <SegmentedControlItem value="files">{language.t("session.revert.dialog.files.revert")}</SegmentedControlItem>
            <SegmentedControlItem value="conversation">
              {language.t("session.revert.dialog.files.keep")}
            </SegmentedControlItem>
          </SegmentedControl>
          <p class="text-12-regular text-text-weak">
            {language.t(
              view().files ? "session.revert.dialog.files.revertHint" : "session.revert.dialog.files.keepHint",
            )}
          </p>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto" data-scrollable>
          <Switch>
            <Match when={view().preview?.status === "loading"}>
              <div class="flex items-center gap-2 py-2 text-13-regular text-text-weak">
                <Loader class="size-3 shrink-0" />
                {language.t("session.revert.dialog.preview.loading")}
              </div>
            </Match>
            <Match when={view().preview?.status === "unsupported"}>
              <p class="py-2 text-13-regular text-text-weak">{language.t("session.revert.dialog.preview.unsupported")}</p>
            </Match>
            <Match when={view().preview?.status === "failed"}>
              <div class="flex items-center gap-3 py-2 text-13-regular text-text-weak">
                <span>{language.t("session.revert.dialog.preview.failed")}</span>
                <Button variant="ghost" size="small" onClick={() => dispatch({ type: "retry.requested" })}>
                  {language.t("common.retry")}
                </Button>
              </div>
            </Match>
            <Match when={readyFiles(view().preview)}>
              {(files) => (
                <Show
                  when={files().length > 0}
                  fallback={
                    <p class="py-2 text-13-regular text-text-weak">{language.t("session.revert.dialog.preview.none")}</p>
                  }
                >
                  <p class="pb-1 text-12-medium text-text-weak">
                    {language.plural("session.revert.dialog.preview.count", files().length)}
                  </p>
                  <ul class="flex flex-col">
                    <For each={files()}>
                      {(file) => (
                        <RevertFile
                          file={file}
                          open={expanded().has(file.file)}
                          onToggle={() => toggle(file.file)}
                          outcome={language.t(outcomes[file.status])}
                        />
                      )}
                    </For>
                  </ul>
                </Show>
              )}
            </Match>
          </Switch>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button
          variant="contrast"
          disabled={!view().canConfirm}
          autofocus
          onClick={() => dispatch({ type: "confirm.requested" })}
        >
          {language.t("session.revert.dialog.confirm")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

function RevertFile(props: { file: FileDiffInfo; open: boolean; outcome: string; onToggle: () => void }) {
  const fileComponent = useFileComponent()
  const diff = () => resolveFileDiff({ file: props.file.file, patch: props.file.patch })

  return (
    <li class="border-b border-v2-border-border-muted last:border-b-0">
      <button
        type="button"
        class="flex w-full min-w-0 items-center gap-2 py-2 text-start"
        aria-expanded={props.open}
        onClick={() => props.onToggle()}
      >
        <Icon name={props.open ? "chevron-down" : "chevron-right"} class="shrink-0 text-v2-icon-icon-muted" />
        <span class="min-w-0 flex-1 truncate font-mono text-13-regular text-text-strong" dir="auto">
          {props.file.file}
        </span>
        <span class="shrink-0 text-12-regular text-text-weak">{props.outcome}</span>
        <DiffChanges class="shrink-0" changes={props.file} />
      </button>
      <Show when={props.open}>
        <div class="pb-2">
          <Dynamic
            component={fileComponent}
            mode="diff"
            fileDiff={diff()}
            hunkSeparators={diff().isPartial ? "simple" : "line-info-basic"}
            lineHoverHighlight="disabled"
          />
        </div>
      </Show>
    </li>
  )
}

// The diff runs from the working copy to the reverted files, so its status says what the revert does to each file.
const outcomes = {
  added: "session.revert.dialog.outcome.restored",
  deleted: "session.revert.dialog.outcome.deleted",
  modified: "session.revert.dialog.outcome.changed",
} as const satisfies Record<FileDiffInfo["status"], string>

function readyFiles(preview: ReturnType<typeof viewRevertDialog>["preview"]) {
  return preview?.status === "ready" ? preview.files : undefined
}
