import { dlopen, toArrayBuffer } from "bun:ffi"

// OpenTUI 0.9.18 reads a Finder selection as filenames, losing the original paths.
// Read just public.file-url from the same pasteboard before falling back to OpenTUI.
const { symbols: api } = dlopen("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices", {
  CFStringCreateWithCString: { args: ["ptr", "ptr", "u32"], returns: "ptr" },
  CFRelease: { args: ["u64"], returns: "void" },
  CFDataGetLength: { args: ["u64"], returns: "i64" },
  CFDataGetBytePtr: { args: ["u64"], returns: "ptr" },
  PasteboardCreate: { args: ["ptr", "ptr"], returns: "i32" },
  PasteboardSynchronize: { args: ["u64"], returns: "u32" },
  PasteboardGetItemCount: { args: ["u64", "ptr"], returns: "i32" },
  PasteboardGetItemIdentifier: { args: ["u64", "i64", "ptr"], returns: "i32" },
  PasteboardCopyItemFlavorData: { args: ["u64", "u64", "ptr", "ptr"], returns: "i32" },
})

const name = api.CFStringCreateWithCString(null, Buffer.from("com.apple.pasteboard.clipboard\0"), 0x08000100)
const flavor = api.CFStringCreateWithCString(null, Buffer.from("public.file-url\0"), 0x08000100)

export function finderFiles() {
  const board = new BigUint64Array(1)
  if (!name || !flavor || api.PasteboardCreate(name, board) !== 0) return
  try {
    api.PasteboardSynchronize(board[0])
    const count = new Uint32Array(1)
    if (api.PasteboardGetItemCount(board[0], count) !== 0 || count[0] > 256) return
    const item = new BigUint64Array(1)
    const data = new BigUint64Array(1)
    const urls: string[] = []
    for (let i = 1; i <= count[0]; i++) {
      if (api.PasteboardGetItemIdentifier(board[0], BigInt(i), item) !== 0) return
      if (api.PasteboardCopyItemFlavorData(board[0], item[0], flavor, data) !== 0) return
      try {
        const length = Number(api.CFDataGetLength(data[0]))
        const bytes = api.CFDataGetBytePtr(data[0])
        if (!bytes || length < 1 || length > 16384) return
        const url = new TextDecoder().decode(toArrayBuffer(bytes, 0, length))
        if (!url.startsWith("file:///") || /[\r\n\0]/.test(url)) return
        urls.push(url)
      } finally {
        api.CFRelease(data[0])
      }
    }
    return urls.join("\r\n")
  } finally {
    api.CFRelease(board[0])
  }
}
