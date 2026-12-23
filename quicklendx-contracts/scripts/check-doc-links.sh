#!/usr/bin/env bash
# check-doc-links.sh – Verify that relative Markdown links under
# quicklendx-contracts/docs/ and quicklendx-contracts/*.md resolve to real files.
#
# Usage:
#   ./scripts/check-doc-links.sh [OPTIONS]
#
# Options:
#   -h, --help           Show this help message and exit
#
# Exit codes:
#   0  All relative Markdown links resolve to existing files/directories
#   1  One or more relative link targets are missing, or invalid arguments
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONTRACTS_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

show_help() {
  cat << 'EOF'
Usage: ./scripts/check-doc-links.sh

Walks quicklendx-contracts/docs/**/*.md and quicklendx-contracts/*.md and
checks that every relative Markdown link target exists. External links
(http:, https:, mailto:, other schemes) and pure #anchor links are ignored,
and any #fragment is stripped before checking the target path.

Options:
  -h, --help     Show this help message and exit

Exit codes:
  0  All relative Markdown link targets exist
  1  Missing link targets found (listed as: file -> target), or invalid arguments
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      show_help
      exit 0
      ;;
    *)
      echo "::error::Unknown argument: $1" >&2
      show_help >&2
      exit 1
      ;;
  esac
done

PYTHON_BIN=""
if command -v python3 >/dev/null 2>&1; then
  PYTHON_BIN="python3"
elif command -v python >/dev/null 2>&1; then
  PYTHON_BIN="python"
else
  echo "::error::python3 or python is required to run the doc link check" >&2
  exit 1
fi

exec "$PYTHON_BIN" -I -c '
import pathlib
import re
import sys
from urllib.parse import unquote

contracts_dir = pathlib.Path(sys.argv[1]).resolve()
docs_dir = contracts_dir / "docs"
files = sorted(docs_dir.rglob("*.md")) + sorted(contracts_dir.glob("*.md"))
link_re = re.compile(r"\]\(([^)]+)\)")
scheme_re = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*:")

broken = []
for md in files:
    try:
        text = md.read_text(encoding="utf-8")
    except OSError as exc:
        print(f"::error::Failed to read {md}: {exc}", file=sys.stderr)
        sys.exit(1)
    for match in link_re.finditer(text):
        raw = match.group(1).strip()
        if not raw:
            continue
        if raw.startswith("<") and ">" in raw:
            target = raw[1:raw.index(">")]
        else:
            target = raw.split()[0]
        if not target or target.startswith("#") or scheme_re.match(target):
            continue
        path_part = target.split("#", 1)[0]
        if not path_part:
            continue
        resolved = (md.parent / unquote(path_part)).resolve()
        if not resolved.exists():
            broken.append((md.relative_to(contracts_dir).as_posix(), target))

if broken:
    for file, target in broken:
        print(f"{file} -> {target}")
    print(f"error: {len(broken)} broken relative doc link(s) found", file=sys.stderr)
    sys.exit(1)

print(f"ok: {len(files)} markdown files checked, all relative links resolve")
' "$CONTRACTS_DIR"
