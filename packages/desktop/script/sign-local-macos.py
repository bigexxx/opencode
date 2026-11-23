"""Sign the finished local arm64 desktop bundle in place with an explicit Developer ID."""

import os
import argparse
import plistlib
import subprocess
import sys
from pathlib import Path

desktop = Path(__file__).resolve().parents[1]
app = desktop / "dist/mac-arm64/OpenCode.app"
contents = app / "Contents"
root = desktop.parents[1]
entitlements = root / ".github/release/entitlements"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("identity")
parser.add_argument("team")
parser.add_argument("--verify-only", action="store_true")
args = parser.parse_args()
identity, team = args.identity, args.team
if not identity.startswith("Developer ID Application: ") or not identity.endswith(f" ({team})"):
    sys.exit("Expected the full Developer ID Application identity and its team ID")
if f'"{identity}"' not in subprocess.check_output(["security", "find-identity", "-v", "-p", "codesigning"], text=True):
    sys.exit("Requested signing identity is unavailable")
if plistlib.loads((contents / "Info.plist").read_bytes())["CFBundleIdentifier"] != "ai.opencode.desktop":
    sys.exit("Expected the production OpenCode bundle")

# Match the release signer's inside-out order, without following framework symlinks.
items = []
for parent, dirs, files in os.walk(contents):
    for name in dirs:
        path = Path(parent, name)
        if not path.is_symlink() and path.suffix in {".app", ".framework"}:
            items.append(path)
    for name in files:
        path = Path(parent, name)
        if path.is_symlink():
            continue
        with path.open("rb") as f:
            magic = f.read(4).hex()
        if magic in {"feedface", "cefaedfe", "feedfacf", "cffaedfe", "cafebabe", "bebafeca", "cafebabf", "bfbafeca"}:
            items.append(path)

if not args.verify_only:
    for path in [*sorted(items, key=lambda p: -len(p.parts)), app]:
        plist = "desktop-cli.plist" if path == contents / "Resources/opencode-cli" else "desktop.plist"
        subprocess.run(["codesign", "--force", "--timestamp", "--options", "runtime", "--entitlements",
                        entitlements / plist, "--sign", identity, path], check=True)

requirement = f'=anchor apple generic and certificate leaf[subject.OU] = "{team}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
subprocess.run(["codesign", "--verify", "--strict", "--deep", "-R", requirement, app], check=True)
for path in items:
    subprocess.run(["codesign", "--verify", "-R", requirement, path], check=True)
subprocess.run(["tar", "-cf", root / "dist/desktop/opencode-desktop-mac-arm64.app.tar", "-C", app.parent, app.name], check=True)
