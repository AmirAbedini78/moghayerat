#!/usr/bin/env bash
# Publish only the reconciliation UI. Keep the existing PHP backend and data.
set -euo pipefail
umask 077
home="$(cd -- "$HOME" && pwd -P)"
doc="$home/moghayerat.bcsrp.ir"
repo="$(cd -- "$(dirname -- "$0")/.." && pwd -P)"
[[ "$repo" == "$home/repositories/moghayerat-live" ]]
[[ -d "$doc" && ! -L "$doc" && -f "$doc/index.html" && -f "$doc/account.php" ]]
[[ "$(cd -- "$doc" && pwd -P)" == "$doc" ]]
files=(reconciliation-account.css reconciliation-account.mjs reconciliation-comparison.mjs reconciliation-design.css reconciliation-flow.css reconciliation-guide.mjs reconciliation-result.css reconciliation-review.css sheet-editor.mjs v6-workspace/account.mjs bank-v11.mjs index.html)
for f in "${files[@]}"; do
  test -s "$repo/public/$f"
  test -d "$doc/$(dirname -- "$f")"
  test ! -L "$doc/$f"
  test ! -L "$doc/$(dirname -- "$f")"
done
test ! -L "$home/moghayerat-live-backups"
mkdir -p -m 0700 -- "$home/moghayerat-live-backups"
backup="$(mktemp -d "$home/moghayerat-live-backups/release.XXXXXX")"
for f in "${files[@]}"; do
  if [[ -f "$doc/$f" ]]; then
    mkdir -p -- "$backup/$(dirname -- "$f")"
    cp -p -- "$doc/$f" "$backup/$f"
  else
    printf '%s\n' "$f" >> "$backup/new-files"
  fi
done
installed=()
rollback() {
  set +e
  for f in "${installed[@]}"; do
    if [[ -f "$backup/$f" ]]; then
      tmp="$(mktemp "$doc/$(dirname -- "$f")/.release.XXXXXX")"
      cp -p -- "$backup/$f" "$tmp" && mv -fT -- "$tmp" "$doc/$f"
    else
      rm -f -- "$doc/$f"
    fi
  done
}
trap rollback ERR
for f in "${files[@]}"; do
  tmp="$(mktemp "$doc/$(dirname -- "$f")/.release.XXXXXX")"
  install -m 0644 -- "$repo/public/$f" "$tmp"
  mv -fT -- "$tmp" "$doc/$f"
  installed+=("$f")
done
trap - ERR
printf 'Published reconciliation UI. Rollback files: %s\n' "$backup"
