#!/usr/bin/env bash
# Assemble the CEF helper from the same checkout as the desktop and sign it before signing the app.
set -euo pipefail

rune=$(cd "$(dirname "$0")/../../.." && pwd)
engine_source="$rune/apps/browser-engine"

sign_engine() {
  local engine=$1
  shift
  local frameworks="$engine/Contents/Frameworks"
  local cef="$frameworks/Chromium Embedded Framework.framework"
  local binary helper
  while IFS= read -r -d '' binary; do
    if [ "$(basename "$binary")" != 'Chromium Embedded Framework' ] && file -b "$binary" | grep -q 'Mach-O'; then
      codesign --force "$@" "$binary"
    fi
  done < <(find "$cef" -type f -print0)
  codesign --force "$@" "$cef"
  for helper in "$frameworks/"*.app; do
    codesign --force "$@" --entitlements "$engine_source/entitlements.plist" "$helper"
  done
  codesign --force "$@" --entitlements "$engine_source/entitlements.plist" "$engine"
  codesign --verify --deep --strict "$engine"
}

if [ "${1:-}" = --sign ]; then
  app=${2:?specify the app bundle}
  shift 2
  sign_engine "$app/Contents/Helpers/OpenCode Browser Engine.app" "$@"
  exit 0
fi

app=${1:?specify the app bundle}
arch=${2:?specify arm64 or x64}
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

export CEF_PATH="${CEF_PATH:-$rune/target/browser-engine/cef}"
bash "$engine_source/scripts/package-release.sh" --arch "$arch" --assemble-only "$stage/engine.zip"
/usr/bin/ditto -x -k "$stage/engine.zip" "$stage"

engine="$stage/OpenCode Browser Engine.app"
version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$engine/Contents/Info.plist")
case "$arch" in
  arm64) cef_arch=aarch64 ;;
  x64) cef_arch=x86_64 ;;
esac
cef_distribution="$CEF_PATH/${version%.*}/cef_macos_$cef_arch"
# The packager also accepts an already extracted, flat CEF cache.
[ -d "$cef_distribution" ] || cef_distribution="$CEF_PATH"
cp "$cef_distribution/LICENSE.txt" "$engine/Contents/Resources/CEF-LICENSE.txt"
cp "$cef_distribution/CREDITS.html" "$engine/Contents/Resources/CEF-CREDITS.html"

mkdir -p "$app/Contents/Helpers"
bundled_engine="$app/Contents/Helpers/OpenCode Browser Engine.app"
/usr/bin/ditto "$engine" "$bundled_engine"
sign_engine "$bundled_engine" --sign -
