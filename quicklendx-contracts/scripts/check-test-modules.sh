#!/usr/bin/env bash
# Fails if a top-level `src/test_*.rs` unit-test file has no `mod` declaration,
# or if a module name is declared more than once across the declaration files.
#
# Unit tests live in `src/test_*.rs` and are declared in `src/tests/mod.rs`
# (plus `pub mod test_utils;` in `src/lib.rs`). A test file that is never
# declared is silently skipped by `cargo test`, so this script reports such
# orphans by name instead of leaving them hidden. Duplicate declarations are
# also rejected because they either fail to compile (E0428) or compile the
# same test file twice.
#
# Usage: bash scripts/check-test-modules.sh
set -euo pipefail

cd "$(dirname "$0")/.."

declaration_files=("src/lib.rs")
if [[ -f src/tests/mod.rs ]]; then
    declaration_files+=("src/tests/mod.rs")
fi

mod_declaration_pattern='^[[:space:]]*(pub[[:space:]]+)?mod[[:space:]]+[A-Za-z_][A-Za-z0-9_]*[[:space:]]*;'

# Every module declaration as `file:line:module`, in file order.
declarations="$(
    for file in "${declaration_files[@]}"; do
        grep -nE "$mod_declaration_pattern" "$file" \
            | sed -E 's/^([0-9]+):.*mod[[:space:]]+([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*;.*/\1:\2/' \
            | sed -E "s|^|$file:|"
    done
)"

# Module names declared more than once across the declaration files. This
# catches duplicates within lib.rs as well as declarations repeated in both
# lib.rs and src/tests/mod.rs.
duplicate_names="$(
    printf '%s\n' "$declarations" \
        | awk -F: '{ print $NF }' \
        | LC_ALL=C sort \
        | uniq -d
)"

if [[ -n "$duplicate_names" ]]; then
    echo "error: duplicate module declarations found:" >&2
    while IFS= read -r duplicate; do
        if [[ -z "$duplicate" ]]; then
            continue
        fi
        echo "  - $duplicate" >&2
        while IFS=: read -r file line module; do
            if [[ "$module" == "$duplicate" ]]; then
                echo "      $file:$line" >&2
            fi
        done <<<"$declarations"
    done <<<"$duplicate_names"
    echo "" >&2
    echo "Declare each test module once (in src/tests/mod.rs for src/test_*.rs files)." >&2
    exit 1
fi

# Module names declared in the crate root or in the tests module.
declared="$(
    printf '%s\n' "$declarations" \
        | sed -E 's/^.*:([A-Za-z_][A-Za-z0-9_]*)$/\1/' \
        | LC_ALL=C sort -u
)"

shopt -s nullglob
orphans=()
for file in src/test_*.rs; do
    name="$(basename "$file" .rs)"
    if ! grep -qxF "$name" <<<"$declared"; then
        orphans+=("$file")
    fi
done

if (( ${#orphans[@]} > 0 )); then
    echo "error: ${#orphans[@]} test file(s) are not declared in src/tests/mod.rs:" >&2
    for file in "${orphans[@]}"; do
        echo "  - $file (missing \`mod $(basename "$file" .rs);\`)" >&2
    done
    echo "" >&2
    echo "Add a \`#[path = \"../<name>.rs\"] mod <name>;\` declaration to src/tests/mod.rs." >&2
    exit 1
fi

echo "ok: every src/test_*.rs file is declared exactly once"
