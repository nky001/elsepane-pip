"""Build a Chrome Web Store upload and unpacked-install ZIP.

The archive is assembled from an explicit allowlist, checked against the
manifest, and written reproducibly: the same source always produces the same
bytes, so a published archive can be verified by anyone who rebuilds it.
"""

import hashlib
import json
import re
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
RUNTIME_DIRECTORIES = ("src", "assets")
RUNTIME_SUFFIXES = {".css", ".html", ".js", ".json", ".png", ".svg"}
FIXED_TIME = (1980, 1, 1, 0, 0, 0)
FORBIDDEN_SOURCE = (
    (re.compile(r"\beval\s*\("), "eval()"),
    (re.compile(r"new\s+Function\s*\("), "new Function()"),
    (re.compile(r"\.innerHTML\s*="), "innerHTML assignment"),
    (re.compile(r"https?://(?!niti\.life|www\.w3\.org)[\w.-]+/[\w./-]*\.js"), "remote script URL"),
)


def runtime_files():
    files = [ROOT / "manifest.json", ROOT / "LICENSE"]
    for directory in RUNTIME_DIRECTORIES:
        for path in (ROOT / directory).rglob("*"):
            relative = path.relative_to(ROOT).parts
            hidden = any(part.startswith(".") or "graphify" in part for part in relative)
            if path.is_file() and path.suffix in RUNTIME_SUFFIXES and not hidden:
                files.append(path)
    return sorted(set(files))


def required_paths(manifest):
    paths = {
        manifest["background"]["service_worker"],
        manifest["action"]["default_popup"],
        manifest["options_ui"]["page"],
        *manifest["icons"].values(),
        *manifest["action"]["default_icon"].values(),
        *(path for script in manifest["content_scripts"] for path in script["js"]),
    }
    return paths


def audit(manifest, files):
    included = {path.relative_to(ROOT).as_posix() for path in files}
    missing = required_paths(manifest) - included
    if missing:
        raise SystemExit("Missing extension resources: " + ", ".join(sorted(missing)))

    # Files the code injects by path must ship too.
    sources = "\n".join(path.read_text(encoding="utf-8") for path in files if path.suffix == ".js")
    for referenced in re.findall(r'"(src/[\w./-]+\.js)"', sources):
        if referenced not in included:
            raise SystemExit("Referenced but not packaged: " + referenced)

    problems = []
    for path in files:
        if path.suffix != ".js":
            continue
        text = path.read_text(encoding="utf-8")
        for pattern, label in FORBIDDEN_SOURCE:
            if pattern.search(text):
                problems.append(f"{path.relative_to(ROOT).as_posix()}: {label}")
    if problems:
        raise SystemExit("Disallowed patterns:\n  " + "\n  ".join(problems))

    policy = manifest.get("content_security_policy", {}).get("extension_pages", "")
    if "unsafe-" in policy or "script-src 'self'" not in policy:
        raise SystemExit("The extension page CSP must stay strict.")
    # The Chrome Web Store rejects uploads with longer text in these fields.
    for field, limit in (("name", 75), ("short_name", 12), ("description", 132)):
        if len(manifest.get(field, "")) > limit:
            raise SystemExit(f"manifest {field} is {len(manifest[field])} characters; the Web Store allows {limit}.")
    if not re.fullmatch(r"\d+\.\d+\.\d+", manifest["version"]):
        raise SystemExit("The manifest version must be three numeric parts.")


def package():
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    files = runtime_files()
    audit(manifest, files)

    archive_path = ROOT / "dist" / f"elsepane-pip-{manifest['version']}.zip"
    archive_path.parent.mkdir(exist_ok=True)
    with ZipFile(archive_path, mode="w") as archive:
        for path in files:
            entry = ZipInfo(path.relative_to(ROOT).as_posix(), date_time=FIXED_TIME)
            entry.external_attr = 0o644 << 16
            archive.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)

    digest = hashlib.sha256(archive_path.read_bytes()).hexdigest()
    print(archive_path.relative_to(ROOT).as_posix())
    print(f"{len(files)} files, {archive_path.stat().st_size:,} bytes, sha256 {digest}")


if __name__ == "__main__":
    try:
        package()
    except SystemExit as error:
        print(error, file=sys.stderr)
        raise
