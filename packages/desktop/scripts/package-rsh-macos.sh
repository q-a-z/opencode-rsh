#!/bin/bash
# Package the ARM64 RSH bundle produced by apps/desktop/scripts/build-app.sh.
set -euo pipefail

app=$(cd "$(dirname "${1:?usage: package-rsh-macos.sh <app> <output-directory>}")" && pwd)/$(basename "$1")
out=${2:?Set a new output directory}
version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")
bundle_id=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Contents/Info.plist")
[[ "$bundle_id" == ai.opencode-rsh && "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ -x "$app/Contents/MacOS/opencode-rsh-desktop" ]]
[[ -x "$app/Contents/Resources/opencode-rsh-cli" ]]
[[ -x "$app/Contents/Resources/opencode-rsh-memory" ]]
codesign --verify --deep --strict "$app"
private=$(find "$app" -type f \( -iname '*.sqlite*' -o -iname '*.db*' -o -iname '*.log*' -o -iname '*.wal' -o -iname '*.shm' -o -iname '*.jsonl' -o -iname '*.pem' -o -iname '*.p12' -o -iname '*.key' -o -iname '.env*' \) -print -quit)
if [[ -n "$private" ]]; then
    echo "Unexpected private file in application bundle: $private" >&2
    exit 1
fi

work=$(mktemp -d)
mount="$work/mount"
mounted=false
cleanup() {
    if $mounted; then hdiutil detach "$mount" >/dev/null || return; fi
    rm -rf "$work"
}
trap cleanup EXIT
mkdir "$out" "$work/stage" "$mount"
ditto "$app" "$work/stage/OpenCode RSH.app"
ln -s /Applications "$work/stage/Applications"
base="OpenCode-RSH-$version-macos-arm64-RSH"
zip="$out/$base.zip"
dmg="$out/$base.dmg"
ditto -c -k --norsrc --keepParent "$work/stage/OpenCode RSH.app" "$zip"
hdiutil create -quiet -fs APFS -format ULFO -volname OpenCode-RSH -srcfolder "$work/stage" "$dmg"
codesign --force --sign - "$dmg"
hdiutil verify "$dmg"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mount" "$dmg"
mounted=true
codesign --verify --deep --strict "$mount/OpenCode RSH.app"
"$mount/OpenCode RSH.app/Contents/MacOS/opencode-rsh-desktop" --version
unzip -tq "$zip"
(cd "$out" && shasum -a 256 "$base.dmg" "$base.zip" > SHA256SUMS)
