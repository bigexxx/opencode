"""Install reviewed, signed macOS engines from local files, leaving other revisions intact."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify(directory, name, entry):
    app = directory / f"OpenCode {name.title()} Engine.app"
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    identifier = f"co.anomaly.opencode.{name}-engine"
    executable = f"opencode-{name}-engine"
    if (info["CFBundleIdentifier"] != identifier or entry["identifier"] != identifier
            or info["CFBundleExecutable"] != executable or info["CFBundleVersion"] != entry["version"]
            or info["CFBundleShortVersionString"] != entry["version"]
            or (directory / "trust").read_text().strip() != "publisher:" + entry["team"]
            or digest(app / "Contents/MacOS" / executable) != entry["binary"]):
        raise SystemExit(f"Unexpected {name} engine, leaving it untouched")
    requirement = (f'=anchor apple generic and identifier "{identifier}" '
                   f'and certificate leaf[subject.OU] = "{entry["team"]}" '
                   'and certificate leaf[field.1.2.840.113635.100.6.1.13] exists')
    subprocess.run(["codesign", "--verify", "--deep", "--strict", "-R", requirement, app], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("registry", type=Path)
    parser.add_argument("archives", type=Path)
    parser.add_argument("--root", type=Path, default=Path.home() / "Library/Application Support/co.anomaly.opencode")
    args = parser.parse_args()
    entries = json.loads(args.registry.read_bytes())["engines"]
    for name in ("browser", "office"):
        key = name + "-engine"
        entry = entries[key]
        version = entry["version"]
        if not re.fullmatch(r"\d+\.\d+\.\d+\.\d+", version) or not re.fullmatch(r"[A-Z0-9]{10}", entry["team"]):
            raise SystemExit(f"Invalid registry entry for {key}")
        folder = args.root / key
        folder.mkdir(parents=True, exist_ok=True)
        destination = folder / version
        if folder.is_symlink() or destination.is_symlink():
            raise SystemExit(f"Refusing a linked directory for {key}")
        if not destination.exists():
            archive = args.archives / f"{key}-{version}.zip"
            if archive.is_symlink() or digest(archive) != entry["sha256"]:
                raise SystemExit(f"Unapproved {key} archive")
            with tempfile.TemporaryDirectory(dir=folder) as temp:
                stage = Path(temp) / "stage"
                subprocess.run(["ditto", "-x", "-k", archive, stage], check=True)
                verify(stage, name, entry)
                os.rename(stage, destination)
        verify(destination, name, entry)
        print(f"Verified {destination}")


if __name__ == "__main__":
    main()
