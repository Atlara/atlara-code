#!/bin/sh
# Builds the Atlara Code desktop app on this Mac, for testing (not notarised).
#
# Usage, from the repository folder:   sh atlara/build-mac.sh
# Needs: git, Bun 1.4.4 (https://bun.sh: curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.4"),
# Xcode command line tools (xcode-select --install). Takes 10-20 minutes the first time.
#
# Result: dist/desktop/Atlara Code.app, signed for this Mac only ("ad-hoc"): Apple Silicon will not run
# an unsigned app, and a notarised build needs Atlara's Apple developer account.
set -eu

repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo"
[ "$(uname -s)" = Darwin ] || { echo "This script builds the Mac app; run it on a Mac." >&2; exit 1; }
command -v bun >/dev/null 2>&1 || { echo "Bun is needed: curl -fsSL https://bun.sh/install | bash -s \"bun-v1.4.4\"" >&2; exit 1; }

version="$(tr -d ' \n' <atlara/VERSION)-beta.g$(git rev-parse --short=7 HEAD)"
baseline=""
[ "$(uname -m)" = x86_64 ] && baseline="--baseline"   # Intel Macs use the baseline build
echo "Building Atlara Code $version for $(uname -m)..."

bun install
(cd packages/cli && OPENCODE_VERSION="$version" OPENCODE_CHANNEL=atlara \
  bun run script/build.ts --single $baseline --skip-install --skip-web-ui)
(cd packages/desktop && OPENCODE_CHANNEL=prod OPENCODE_VERSION="$version" bun run build)
(cd packages/desktop && OPENCODE_CHANNEL=prod OPENCODE_VERSION="$version" bun run pack)

cd dist/desktop
tar -xf atlara-code-desktop-mac-*.app.tar
app="$(pwd)/Atlara Code.app"
[ -d "$app" ] || { echo "Build finished but $app is missing." >&2; exit 1; }
# Ad-hoc signature for this Mac: the bundled agent first, then the app around it.
codesign --force --sign - "$app/Contents/Resources/opencode-cli"
codesign --force --deep --sign - "$app"
echo
echo "Done: $app"
echo "Open it with:  open \"$app\"   (or drag it to Applications)"
