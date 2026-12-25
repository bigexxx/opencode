"""Sign the two --assemble-only macOS archives for offline installation."""
import argparse
import hashlib
import json
import os
import plistlib
from pathlib import Path
import re
import subprocess


desktop = Path(__file__).resolve().parents[1]


def run(*args):
    subprocess.run(args, cwd=desktop, check=True)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def sign(path, identity, entitlements=None):
    flags = ["--entitlements", entitlements] if entitlements else []
    run("codesign", "--force", "--timestamp", "--options", "runtime", *flags, "--sign", identity, path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("identity")
    parser.add_argument("team")
    parser.add_argument("input", type=Path, help="Directory containing browser.zip and office.zip")
    parser.add_argument("output", type=Path, help="New staging directory")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Z0-9]{10}", args.team) or not args.identity.endswith(f"({args.team})"):
        raise SystemExit("Signing team mismatch")
    ids = subprocess.check_output(["security", "find-identity", "-v", "-p", "codesigning"], text=True)
    if not args.identity.startswith("Developer ID Application: ") or ids.count(f'"{args.identity}"') != 1:
        raise SystemExit("Expected exactly one matching Developer ID Application identity")
    requirement = (f'=anchor apple generic and certificate leaf[subject.OU] = "{args.team}" '
                   'and certificate leaf[field.1.2.840.113635.100.6.1.13] exists')
    root = args.output.resolve()
    root.mkdir(mode=0o700)
    manifest = {}
    for kind in ("browser", "office"):
        name = f"{kind}-engine"
        archive = args.input.resolve() / f"{kind}.zip"
        stage = root / name
        run("ditto", "-x", "-k", archive, stage)
        app = stage / f"OpenCode {kind.title()} Engine.app"
        info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
        version = info["CFBundleShortVersionString"]
        if (info["CFBundleIdentifier"] != f"co.anomaly.opencode.{name}"
                or info["CFBundleExecutable"] != f"opencode-{name}"
                or not re.fullmatch(r"\d+\.\d+\.\d+\.\d+", version)):
            raise SystemExit(f"Unexpected {name} bundle")
        entitlements = None
        if kind == "browser":
            entitlements = desktop / "apps/browser-engine/entitlements.plist"
            frameworks = app / "Contents/Frameworks"
            cef = frameworks / "Chromium Embedded Framework.framework"
            for directory, _, files in os.walk(cef):
                for file in files:
                    path = Path(directory) / file
                    if path.is_symlink() or file == "Chromium Embedded Framework":
                        continue
                    description = subprocess.check_output(["file", "-b", path], text=True)
                    if "Mach-O" in description:
                        sign(path, args.identity, entitlements if "executable" in description else None)
            sign(cef, args.identity)
            for suffix in ["Helper", "Helper (GPU)", "Helper (Renderer)", "Helper (Plugin)", "Helper (Alerts)"]:
                sign(frameworks / f"opencode-browser-engine {suffix}.app", args.identity, entitlements)
        sign(app, args.identity, entitlements)
        run("codesign", "--verify", "--deep", "--strict", "-R", requirement, app)
        signed = subprocess.check_output(["codesign", "-dvvv", app], stderr=subprocess.STDOUT, text=True)
        if "runtime" not in signed or "Timestamp=" not in signed:
            raise SystemExit(f"Missing timestamp or hardened runtime for {name}")
        (stage / "trust").write_text(f"publisher:{args.team}\n")
        output = root / f"{name}-{version}.zip"
        run("ditto", "-c", "-k", "--sequesterRsrc", stage, output)
        manifest[name] = dict(version=version, team=args.team, identifier=info["CFBundleIdentifier"],
                              sha256=digest(output), binary=digest(app / "Contents/MacOS" / f"opencode-{name}"))
        print(name, version, manifest[name]["sha256"], flush=True)
    (root / "trusted-components.json").write_text(json.dumps({"engines": manifest, "packages": {}}, indent=2) + "\n")


if __name__ == "__main__":
    main()
