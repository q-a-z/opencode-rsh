#!/bin/zsh
# Собрать DMG для OpenCode RSH.
#
# Запускать из Терминала, не из агентской песочницы: hdiutil форматирует служебный
# том через /dev/rdisk*, а записи на сырые диски в песочнице запрещены (тот же код
# ошибки, что у `dd of=/dev/rdisk9`). Готовое приложение трогать не нужно — оно
# лежит в rune/rsh2-dev/artifacts/out со всей комплектухой (CLI, worker памяти,
# ONNX-модель), signature ad-hoc ставится здесь же.
#
#   zsh rune/rsh2-dev/make-dmg.sh
#
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
app="${OPENCODE_RSH_APP:-$root/rune/rsh2-dev/artifacts/out/OpenCode RSH.app}"
stage="$root/rune/rsh2-dev/artifacts/dmg-stage"
[[ -d $app ]] || { echo "нет сборочки: $app"; exit 1; }
private_file=$(find "$app" -type f \( -iname '*.sqlite*' -o -iname '*.db' -o -iname '*.db-*' -o -iname '*.log' -o -iname '*.log.*' -o -iname '*.wal' -o -iname '*.shm' -o -iname '*.jsonl' -o -iname '*.pem' -o -iname '*.p12' -o -iname '*.key' -o -iname '.env*' \) -print -quit)
[[ -z $private_file ]] || { echo "отказ от упаковки: в приложении есть пользовательские данные или секрет: $private_file"; exit 1; }
version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")
dmg="${1:-$root/OpenCode-RSH-$version-macos-arm64-RSH.dmg}"
zip="$root/OpenCode-RSH-$version-macos-arm64-RSH.zip"
echo "упаковываем: $app"

codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app" && echo "подпись приложения: ок"

# The GitHub updater reads this exact ZIP name from the latest published release.
rm -f "$zip"
ditto -c -k --norsrc --keepParent "$app" "$zip"
echo "архив обновления: $zip ($(du -h "$zip" | cut -f1))"

rm -rf "$stage"; mkdir -p "$stage"
ditto "$app" "$stage/OpenCode RSH.app"
ln -s /Applications "$stage/Applications"

rm -f "$dmg"
if [[ ${HYBRID:-0} == 1 ]]; then
  # Песочничная цепочка: hdiutil create требует raw-disk (newfs_hfs на /dev/rdisk*), чего в песочнице
  # нет. makehybrid + convert пишут только файлы. Цена — ISO9660 не хранит биты доступа.
  iso="${dmg%.*}.iso"
  hdiutil makehybrid -quiet -o "$iso" -iso -joliet -default-volume-name OpenCode-RSH "$stage"
  hdiutil convert -quiet -format UDZO -imagekey zlib-level=9 -o "$dmg" "$iso"
  rm -f "$iso"
else
  hdiutil create -quiet -fs APFS -format ULFO -volname OpenCode-RSH -srcfolder "$stage" -ov "$dmg"
fi
codesign --remove-signature "$dmg" 2>/dev/null || true   # ad-hoc подпись образа можно снять и так
codesign --force --sign - "$dmg"
echo "образ: $dmg ($(du -h "$dmg" | cut -f1))"

# Контроль качества: смонтировать, проверить приложение внутри, отмонтировать.
mnt="$stage/mnt"; mkdir -p "$mnt"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mnt" "$dmg"
du -sh "$mnt/OpenCode RSH.app"
codesign --verify --deep --strict "$mnt/OpenCode RSH.app" && echo "подпись внутри образа: ок"
"$mnt/OpenCode RSH.app/Contents/MacOS/opencode-rsh-desktop" --version
hdiutil detach -quiet "$mnt"
rm -rf "$stage"

echo "SHA-256 (вписать в rune/rsh2-dev/RELEASE-NOTES-$version-RSH.md):"
shasum -a 256 "$dmg"
shasum -a 256 "$zip"
