#!/usr/bin/env bash
# Preview-only cPanel action. Never touches the production docroot or configuration.
set -euo pipefail
umask 022
repo="$(cd -- "$(dirname -- "$0")/.." && pwd -P)"
base="$HOME/moghayerat-preview"
[ -f "$repo/public/index.html" ] && [ -f "$repo/public/reconciliation-review.css" ]
[ -d "$base" ] && [ ! -L "$base" ] && [ ! -L "$base/public" ]
[ "$(cd -- "$base" && pwd -P)" = "$(cd -- "$HOME" && pwd -P)/moghayerat-preview" ]
[ -f "$base/.moghayerat-preview-only" ]
stage="$(mktemp -d "$base/.candidate.XXXXXX")"
source="$repo/public"
(cd "$source" && find . -type f \( -name '*.html' -o -name '*.mjs' -o -name '*.js' -o -name '*.css' -o -name '*.woff' -o -name 'FONT-LICENSE.txt' \) -print0) |
while IFS= read -r -d '' item; do
  mkdir -p "$stage/$(dirname "$item")"
  cp -- "$source/$item" "$stage/$item"
done
test -s "$stage/index.html" && test -s "$stage/bank-v11.mjs"
cp -- "$repo/deploy/preview-account.html" "$stage/account.html"
private="$base/accounting-private"
[ ! -L "$private" ]
mkdir -p -m 0700 "$private"
[ "$(cd -- "$private" && pwd -P)" = "$base/accounting-private" ]
[ ! -L "$private/sessions" ]
mkdir -p -m 0700 "$private/sessions"
for f in config.php storage.php account-origin.php preview.sqlite; do [ ! -L "$private/$f" ]; done
(umask 077; cp -- "$repo/deploy/preview-private-config.php" "$private/config.php";
  cp -- "$repo/accounting-private/storage.php" "$private/storage.php";
  cp -- "$repo/public/account.php" "$private/account-origin.php")
cp -- "$repo/deploy/preview-account-entry.php" "$stage/account.php"

sed -i -e 's|<html |<html data-preview-shell="true" |' -e 's|</head>|<meta name="robots" content="noindex,nofollow"></head>|' "$stage/index.html"
printf 'User-agent: *\nDisallow: /\n' > "$stage/robots.txt"
printf '%s\n' 'Header set X-Robots-Tag "noindex, nofollow"' > "$stage/.htaccess"
chmod 0755 "$stage"
save="$(mktemp -d "$base/.previous.XXXXXX")"
if [ -d "$base/public" ]; then mv -- "$base/public" "$save/public"; fi
if ! mv -- "$stage" "$base/public"; then
  if [ -d "$save/public" ]; then mv -- "$save/public" "$base/public"; fi
  exit 1
fi
printf 'Installed preview under %s\n' "$base/public"
