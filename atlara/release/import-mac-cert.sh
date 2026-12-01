#!/usr/bin/env bash
# import-mac-cert.sh: puts Atlara's "Developer ID Application" certificate into a temporary keychain for
# sign-mac.sh, and prints SIGNING_KEYCHAIN=<path> for $GITHUB_ENV.
#
# Needs: APPLE_CERTIFICATE (base64 .p12) and APPLE_CERTIFICATE_PASSWORD, repository secrets.
set -euo pipefail
umask 077
# Only the SIGNING_KEYCHAIN line may reach stdout (the workflow appends stdout to $GITHUB_ENV, and GitHub rejects
# anything else there): send every tool's own output, such as security's "1 identity imported.", to the log.
exec 3>&1 1>&2
: "${APPLE_CERTIFICATE:?APPLE_CERTIFICATE is not set}"
: "${APPLE_CERTIFICATE_PASSWORD:?APPLE_CERTIFICATE_PASSWORD is not set}"

dir=${RUNNER_TEMP:-$(mktemp -d)}
cert="$dir/atlara-code-signing.p12"
keychain="$dir/atlara-code-signing.keychain-db"
trap 'rm -f "$cert"' EXIT
password=$(openssl rand -base64 32)

printf '%s' "$APPLE_CERTIFICATE" | base64 --decode > "$cert"
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$cert" -k "$keychain" -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" > /dev/null
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')
echo "SIGNING_KEYCHAIN=$keychain" >&3
