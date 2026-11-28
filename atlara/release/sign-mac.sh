#!/usr/bin/env bash
# sign-mac.sh <out dir> <unsigned app tarball>
#
# Signs the Atlara Code Mac app with Atlara's Developer ID (hardened runtime, inside-out), notarises it
# with Apple, staples the ticket, and writes atlara-code-desktop-mac-<arch>.{dmg,zip} to <out dir>.
# Adapted from OpenCode's .github/release/sign-desktop-macos.sh.
#
# Needs, on a Mac:
#   SIGNING_KEYCHAIN   keychain holding the "Developer ID Application" identity (import-mac-cert.sh)
#   APPLE_API_KEY      App Store Connect API key ID          } notarisation
#   APPLE_API_ISSUER   App Store Connect issuer ID           }
#   APPLE_API_KEY_P8   the .p8 key's contents                }
# Without SIGNING_KEYCHAIN it signs ad hoc and skips notarisation (a local test build that only runs on
# the Mac that built it).
set -euo pipefail

out=$1
tarball=$2
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

arch=$(basename "$tarball" .app.tar)
arch=${arch#atlara-code-desktop-mac-}
[ "$arch" = arm64 ] || [ "$arch" = x64 ] || { echo "Unexpected app tarball: $tarball" >&2; exit 1; }
tar -xf "$tarball" -C "$work"
app=$(find "$work" -mindepth 1 -maxdepth 1 -name '*.app' -type d | head -n 1)
[ -n "$app" ] || { echo "No .app in $tarball" >&2; exit 1; }
name=$(basename "$app")

identity=- timestamp=--timestamp=none notarise=false
if [ -n "${SIGNING_KEYCHAIN:-}" ]; then
  identity=$(security find-identity -v -p codesigning "$SIGNING_KEYCHAIN" |
    sed -n 's/.*"\(Developer ID Application:.*\)"/\1/p' | head -n 1)
  [ -n "$identity" ] || { echo "No Developer ID Application identity in $SIGNING_KEYCHAIN" >&2; exit 1; }
  timestamp=--timestamp
  notarise=true
  for name_var in APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_P8; do
    [ -n "${!name_var:-}" ] || { echo "$name_var is missing: a signed app that is not notarised is still blocked by Gatekeeper." >&2; exit 1; }
  done
fi

sign() {
  codesign --force "$timestamp" --options runtime --entitlements "$2" --sign "$identity" "$1"
}

# Every nested Mach-O file and bundle, deepest first, then the app itself.
list=$(mktemp)
{
  find "$app/Contents" -type f -print0 | while IFS= read -r -d '' file; do
    case "$(file -b --mime-type "$file")" in application/x-mach-binary*) printf '%s\n' "$file" ;; esac
  done
  find "$app/Contents" -type d \( -name '*.app' -o -name '*.framework' \) -print
} | awk -F/ '{ print NF "\t" $0 }' | sort -t "$(printf '\t')" -k1,1nr | cut -f2- > "$list"
echo "Signing $(wc -l < "$list" | tr -d ' ') items in $app as ${identity}"
while IFS= read -r item; do
  if [ "$item" = "$app/Contents/Resources/opencode-cli" ]; then
    # The bundled Bun CLI loads bun-pty's native library; Electron and its helpers do not need this exception.
    sign "$item" "$here/entitlements/desktop-cli.plist"
  else
    sign "$item" "$here/entitlements/desktop.plist"
  fi
done < "$list"
sign "$app" "$here/entitlements/desktop.plist"
codesign --verify --deep --strict --verbose=2 "$app"

if [ "$notarise" = true ]; then
  key="$work/AuthKey_$APPLE_API_KEY.p8"
  printf '%s\n' "$APPLE_API_KEY_P8" > "$key"
  ditto -c -k --sequesterRsrc --keepParent "$app" "$work/notarise.zip"
  # Apple's queue can be slow (the Atlara app once took 2h20m); the job's own timeout is the backstop.
  xcrun notarytool submit "$work/notarise.zip" --key "$key" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER" \
    --wait --timeout 150m --output-format json > "$work/notarise.json"
  rm -f "$key"
  cat "$work/notarise.json"
  [ "$(jq -r .status "$work/notarise.json")" = Accepted ] || { echo "Notarisation was not accepted" >&2; exit 1; }
  xcrun stapler staple "$app"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=2 "$app"
fi

ditto -c -k --sequesterRsrc --keepParent "$app" "$out/atlara-code-desktop-mac-$arch.zip"
staging=$(mktemp -d)
ditto "$app" "$staging/$name"
ln -s /Applications "$staging/Applications"
hdiutil create -volname "${name%.app}" -srcfolder "$staging" -fs HFS+ -format UDZO -ov "$out/atlara-code-desktop-mac-$arch.dmg"
rm -rf "$staging"
echo "Wrote $out/atlara-code-desktop-mac-$arch.dmg and .zip (notarised: $notarise)"
