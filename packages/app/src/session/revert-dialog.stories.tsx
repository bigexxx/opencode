import { ClientError } from "@opencode/client"
import type { FileDiffInfo } from "@opencode/client/promise"
import { File } from "@opencode/session-ui/file"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { FileComponentProvider } from "@opencode/ui/context/file"
import { onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { RevertDialog } from "./revert-dialog"

type Args = { preview: "files" | "none" | "unsupported" | "failed" | "loading" }

const files: FileDiffInfo[] = [
  {
    file: "src/session/revert.ts",
    status: "modified",
    additions: 2,
    deletions: 3,
    patch: [
      "--- a/src/session/revert.ts",
      "+++ b/src/session/revert.ts",
      "@@ -1,5 +1,4 @@",
      " export function revert() {",
      "-  const wrong = 1",
      "-  const worse = 2",
      "-  return wrong + worse",
      "+  const right = 1",
      "+  return right",
      " }",
      "",
    ].join("\n"),
  },
  {
    file: "src/session/extra-helper.ts",
    status: "deleted",
    additions: 0,
    deletions: 1,
    patch: [
      "--- a/src/session/extra-helper.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-export const extra = true",
      "",
    ].join("\n"),
  },
  {
    file: "docs/removed-by-agent.md",
    status: "added",
    additions: 1,
    deletions: 0,
    patch: ["--- /dev/null", "+++ b/docs/removed-by-agent.md", "@@ -0,0 +1 @@", "+# Restored notes", ""].join("\n"),
  },
]

function RevertDialogStory(props: Args) {
  const dialog = useDialog()
  const [store, setStore] = createStore({ result: "Not confirmed" })

  const preview = (keepFiles: boolean): Promise<readonly FileDiffInfo[]> => {
    if (props.preview === "loading") return new Promise(() => {})

    if (props.preview === "failed") return Promise.reject(new Error("Snapshot failed"))

    // What the client throws for an older server's empty 404.
    if (props.preview === "unsupported") return Promise.reject(new ClientError("UnsupportedContentType"))

    return Promise.resolve(props.preview === "none" || keepFiles ? [] : files)
  }

  const open = () =>
    dialog.show(() => (
      <RevertDialog
        preview={(restore) => preview(!restore)}
        onConfirm={(restore) => setStore("result", restore ? "Reverted with files" : "Reverted conversation only")}
      />
    ))

  onMount(open)

  return (
    <div class="flex flex-col items-start gap-3">
      <Button variant="neutral" onClick={open}>
        Open revert dialog
      </Button>
      <p role="status">{store.result}</p>
    </div>
  )
}

export default {
  title: "App/Dialogs/Revert Session",
  id: "app-dialog-revert-session",
  args: { preview: "files" } satisfies Args,
  argTypes: { preview: { control: "select", options: ["files", "none", "unsupported", "failed", "loading"] } },
  // The app provides the diff viewer at its root, above the code that opens this dialog.
  render: (args: Args) => (
    <FileComponentProvider component={File}>
      <RevertDialogStory {...args} />
    </FileComponentProvider>
  ),
}

export const Default = {}

export const NoFiles = { args: { preview: "none" } }

export const OlderServer = { args: { preview: "unsupported" } }

export const Failed = { args: { preview: "failed" } }

export const Loading = { args: { preview: "loading" } }
