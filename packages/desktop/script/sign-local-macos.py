"""Build or verify the local stable Rune bundle without installing or restarting OpenCode.

Rune has no desktop package.json. Use the local release CLI version for both
artifacts, and stage under target/local-macos, separate from old Electron builds.
"""

import argparse
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile


desktop = Path(__file__).resolve().parents[1]
root = desktop.parents[1]
release = root / ".github/release/entitlements"
scripts = desktop / "apps/desktop/scripts"
cli = root / "packages/cli/dist/cli-darwin-arm64/bin/opencode"
version = json.loads((root / "packages/cli/package.json").read_text())["version"]
out = desktop / "target/local-macos"
app = out / "OpenCode.app"


def run(*argv, **kwargs):
    subprocess.run(argv, cwd=desktop, check=True, **kwargs)


def output(*argv):
    return subprocess.check_output(argv, cwd=desktop, text=True).strip()


def require(condition, message):
    if not condition:
        sys.exit(message)


def check_inputs():
    require(cli.is_file() and not cli.is_symlink(), f"Build the matching release CLI first: {cli}")
    require(output("lipo", "-archs", cli) == "arm64", "Expected arm64 CLI")
    require(output(cli, "--version") in {version, f"opencode v{version}"}, "CLI version mismatch")
    for name in ("desktop.plist", "desktop-cli.plist"):
        run("plutil", "-lint", release / name)
    for name in ("build-app.sh", "validate-app.sh"):
        run("bash", "-n", scripts / name)


def build(team):
    env = dict(os.environ)
    env.pop("OPENCODE_RELEASE", None)
    if not env.get("OPENCODE_FORK_BUILD"):
        env["OPENCODE_FORK_BUILD"] = "bigexxx-" + output("git", "rev-parse", "--short=12", "HEAD")
    env.update(
        OPENCODE_MANUAL_UPDATES_ONLY="1",
        OPENCODE_BROWSER_ENGINE_VERSION="158.0.7.76001", OPENCODE_OFFICE_ENGINE_VERSION="0.5.1.15",
        OPENCODE_BROWSER_ENGINE_TRUST=f"publisher:{team}", OPENCODE_OFFICE_ENGINE_TRUST=f"publisher:{team}",
        OPENCODE_BROWSER_ENGINE_SOURCE="", OPENCODE_OFFICE_ENGINE_SOURCE="", OPENCODE_BROWSER_CEF_TRUST="",
        OPENCODE_CHANNEL="latest", OPENCODE_VERSION=version, OPENCODE_TARGET="darwin-arm64",
        OPENCODE_DESKTOP_NO_UPDATER="1", OPENCODE_RUNE_VERSION=version,
        OPENCODE_RUNE_BUILD_CHANNEL="stable", OPENCODE_RUNE_TARGET="aarch64-apple-darwin",
        OPENCODE_RUNE_BUNDLE_CLI="0", OPENCODE_RUNE_SQUIRREL_BRIDGE="0",
        OPENCODE_RUNE_LAYERS="0", OPENCODE_RUNE_LOCAL_SIGNING="1",
    )
    run("bash", scripts / "build-app.sh", out, env=env)
    resources = app / "Contents/Resources"
    shutil.copy2(cli, resources / "opencode-cli")
    (resources / "opencode-cli.version").write_text(version + "\n")


def nested_code(contents):
    # Skip symlinks such as Frameworks/*/Versions/Current, and sign containers
    # after their helpers. Signing the outer bundle signs its main executable.
    for parent, dirs, files in os.walk(contents, topdown=False):
        for name in files:
            path = Path(parent) / name
            if path.is_symlink() or path == contents / "MacOS/OpenCode":
                continue
            with path.open("rb") as stream:
                magic = stream.read(4).hex()
            if magic in {"feedface", "cefaedfe", "feedfacf", "cffaedfe", "cafebabe", "bebafeca", "cafebabf", "bfbafeca"}:
                yield path
        for name in dirs:
            path = Path(parent) / name
            if not path.is_symlink() and path.suffix in {".framework", ".app", ".xpc"}:
                yield path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("identity")
    parser.add_argument("team")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Check the identity, CLI and packaging inputs without signing")
    mode.add_argument("--build", action="store_true", help="Build Rune and embed the local arm64 release CLI first")
    mode.add_argument("--verify-only", action="store_true", help="Verify without changing the app or archive")
    args = parser.parse_args()
    require(re.fullmatch(r"[A-Z0-9]{10}", args.team), "Invalid Apple team ID")
    require(args.identity.startswith("Developer ID Application: ") and args.identity.endswith(f" ({args.team})"),
            "Expected the full Developer ID Application identity and matching team")
    identities = output("security", "find-identity", "-v", "-p", "codesigning").splitlines()
    matches = [line for line in identities if line.endswith(f'"{args.identity}"')]
    require(len(matches) == 1, "Expected exactly one matching Developer ID Application identity")
    print(f"{args.identity} · {args.team} · {version}", flush=True)
    require(app.resolve() == app and out.resolve() == out, "Refusing a symlinked staging path")
    if args.check or args.build:
        check_inputs()
    if args.check:
        return
    if args.build:
        build(args.team)
    contents = app / "Contents"
    require((contents / "Info.plist").is_file(), f"Missing {app}; use --build to stage Rune")
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    require(info["CFBundleIdentifier"] == "ai.opencode.desktop" and info["CFBundleExecutable"] == "OpenCode"
            and info["CFBundleShortVersionString"] == version, "Expected the matching stable OpenCode bundle")
    require(not (contents / "Frameworks/Electron Framework.framework").exists(), "Expected a Rune bundle")
    embedded = contents / "Resources/opencode-cli"
    require(embedded.is_file() and not embedded.is_symlink(), "Missing bundled CLI")
    require((contents / "Resources/opencode-cli.version").read_text().strip() == version, "CLI version mismatch")
    items = [*nested_code(contents), app]
    require(embedded in items, "Expected a Mach-O CLI")
    if not args.verify_only:
        for path in items:
            entitlements = release / ("desktop-cli.plist" if path == embedded else "desktop.plist")
            run("codesign", "--force", "--timestamp", "--options", "runtime", "--entitlements",
                entitlements, "--sign", args.identity, path)
    requirement = (f'=anchor apple generic and certificate leaf[subject.OU] = "{args.team}" '
                   'and certificate leaf[field.1.2.840.113635.100.6.1.13] exists')
    for path in items:
        run("codesign", "--verify", "--strict", "-R", requirement, path)
        signature = subprocess.check_output(["codesign", "-dvvv", path], stderr=subprocess.STDOUT, text=True)
        require("runtime" in signature and "Timestamp=" in signature, f"Missing hardened runtime or timestamp: {path}")
    run("bash", scripts / "validate-app.sh", app, version, "stable",
        env={**os.environ, "SEER_TEAM_ID": args.team, "OPENCODE_RUNE_SQUIRREL_BRIDGE": "0"})
    require(output(embedded, "--version") in {version, f"opencode v{version}"}, "Unexpected embedded CLI build")
    if args.verify_only:
        return
    archive = root / "dist/desktop/opencode-desktop-mac-arm64.app.tar"
    archive.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=archive.parent) as tmp:
        staged = Path(tmp) / archive.name
        run("tar", "-cf", staged, "-C", out, app.name)
        staged.replace(archive)
    print(archive)


if __name__ == "__main__":
    main()
