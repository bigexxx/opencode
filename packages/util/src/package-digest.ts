import { createHash } from "node:crypto"
import { lstat, readFile, readdir, readlink, realpath } from "node:fs/promises"
import path from "node:path"

/** Covers the locked installation, including transitive dependencies and bin links. */
export async function packageDigest(directory: string) {
  const root = await realpath(directory)
  const tree = createHash("sha256")
  const visit = async (relative: string): Promise<void> => {
    const file = path.join(root, relative)
    const stat = await lstat(file)
    if (stat.isDirectory()) {
      for (const name of (await readdir(file)).sort()) await visit(path.join(relative, name))
      return
    }
    if (stat.isSymbolicLink()) {
      if (!(await realpath(file)).startsWith(root + path.sep)) throw new Error("External link in plugin")
      tree.update(JSON.stringify([relative, "link", await readlink(file)]))
      return
    }
    if (!stat.isFile()) throw new Error("Unexpected entry in plugin")
    tree.update(
      JSON.stringify([
        relative,
        "file",
        createHash("sha256")
          .update(await readFile(file))
          .digest("hex"),
      ]),
    )
  }
  await visit("package.json")
  await visit("package-lock.json")
  await visit("node_modules")
  return tree.digest("hex")
}
