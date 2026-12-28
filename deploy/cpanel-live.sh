#!/usr/bin/env bash
# Publish reconciliation UI, matching PHP handlers, and non-secret private runtime files.
# Never overwrite production config, keys, databases, or the protocol engine binary.
set -euo pipefail
umask 077
home="$(cd -- "$HOME" && pwd -P)"
doc="$home/moghayerat.bcsrp.ir"
private="$home/accounting-private"
repo="$(cd -- "$(dirname -- "$0")/.." && pwd -P)"
[[ "$repo" == "$home/repositories/moghayerat-live" ]]
[[ -d "$doc" && ! -L "$doc" && -f "$doc/index.html" && -f "$doc/account.php" ]]
[[ "$(cd -- "$doc" && pwd -P)" == "$doc" ]]
[[ -d "$private" && ! -L "$private" && -f "$private/config.php" && -f "$private/storage.php" && -f "$private/master.key" ]]
[[ "$(cd -- "$private" && pwd -P)" == "$private" ]]
public_files=(reconciliation-account.css reconciliation-account.mjs reconciliation-comparison.mjs reconciliation-design.css reconciliation-flow.css reconciliation-guide.mjs reconciliation-mobile.css reconciliation-model.mjs reconciliation-result.css reconciliation-review.css sheet-editor.mjs v6-workspace/account.mjs v6-workspace/audit.mjs bank-v11.mjs service-account-v11.mjs page-nav.css service-usage.html service-usage.mjs index.html robots.txt sitemap.xml account.html account.php api.php)
private_files=(storage.php transport.php vendor.php knowledge.php vless_transport.py proxy_engine.py)
for f in "${public_files[@]}"; do
  test -s "$repo/public/$f"
  test -d "$doc/$(dirname -- "$f")"
  test ! -L "$doc/$f"
  test ! -L "$doc/$(dirname -- "$f")"
done
for f in "${private_files[@]}"; do
  test -s "$repo/accounting-private/$f"
  test -f "$private/$f"
  test ! -L "$private/$f"
done
test ! -L "$home/moghayerat-live-backups"
mkdir -p -m 0700 -- "$home/moghayerat-live-backups"
backup="$(mktemp -d "$home/moghayerat-live-backups/release.XXXXXX")"
for f in "${public_files[@]}"; do
  if [[ -f "$doc/$f" ]]; then
    mkdir -p -- "$backup/public/$(dirname -- "$f")"
    cp -p -- "$doc/$f" "$backup/public/$f"
  else
    printf '%s\n' "$f" >> "$backup/new-public-files"
  fi
done
mkdir -p -- "$backup/private"
for f in "${private_files[@]}"; do
  cp -p -- "$private/$f" "$backup/private/$f"
done
installed_public=()
installed_private=()
rollback() {
  set +e
  for f in "${installed_public[@]}"; do
    if [[ -f "$backup/public/$f" ]]; then
      tmp="$(mktemp "$doc/$(dirname -- "$f")/.release.XXXXXX")"
      cp -p -- "$backup/public/$f" "$tmp" && mv -fT -- "$tmp" "$doc/$f"
    else
      rm -f -- "$doc/$f"
    fi
  done
  for f in "${installed_private[@]}"; do
    tmp="$(mktemp "$private/.release.XXXXXX")"
    cp -p -- "$backup/private/$f" "$tmp" && mv -fT -- "$tmp" "$private/$f"
  done
}
trap rollback ERR
for f in "${public_files[@]}"; do
  tmp="$(mktemp "$doc/$(dirname -- "$f")/.release.XXXXXX")"
  install -m 0644 -- "$repo/public/$f" "$tmp"
  mv -fT -- "$tmp" "$doc/$f"
  installed_public+=("$f")
done
for f in "${private_files[@]}"; do
  tmp="$(mktemp "$private/.release.XXXXXX")"
  install -m 0600 -- "$repo/accounting-private/$f" "$tmp"
  mv -fT -- "$tmp" "$private/$f"
  installed_private+=("$f")
done
trap - ERR
printf 'Published reconciliation UI, PHP handlers, and private runtime files. Rollback files: %s\n' "$backup"
