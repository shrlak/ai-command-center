#!/bin/bash
# Builds "AI Command Center.app" on this Mac and puts it in Applications.
# It needs nothing but macOS itself. The one download is Electron, the open-source app frame,
# from its official GitHub release. The download is checked against its published SHA-256 before use.
#
#   install.sh            builds the app, puts it in Applications and opens it (--no-open: without opening it)
#   install.sh --back     puts the version from before the last update back
#
# The app itself uses two more when it updates: --prepare <folder> builds the new version there while the old one
# keeps running, and --swap waits until the app has quit and then exchanges the two. tools/build-dmg.sh uses the first one too.
set -eu
ELECTRON="45.8.2"
NAME="AI Command Center"
ID="local.ai-command-center"
HERE="$(cd "$(dirname "$0")" && pwd)"

say() { printf '%s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }
id_of() { plutil -extract CFBundleIdentifier raw -o - "$1/Contents/Info.plist" 2>/dev/null || true; }
version_of() { plutil -extract CFBundleShortVersionString raw -o - "$1/Contents/Info.plist" 2>/dev/null || true; }

# Exchanges the app at $2 for the one at $1 and keeps the old one in the folder $3.
# Both wait under a hidden name right next to the app first, so what's left are two renames in the same folder.
# Sets WHY and changes nothing if macOS or the disk says no.
exchange() {
  local new="$1" app="$2" keep="$3" fresh="$(dirname "$2")/.$NAME.new" aside="$(dirname "$2")/.$NAME.old"
  local denied="macOS didn't let the app replace itself. Allow $NAME in System Settings, Privacy & Security, App Management, then try again."
  WHY="The new version is damaged, so the old one stays."
  [ "$(id_of "$new")" = "$ID" ] && codesign --verify --deep "$new" 2>/dev/null || return 1
  WHY="$app is a different app, so nothing was changed."
  [ "$(id_of "$app")" = "$ID" ] || return 1
  WHY="$denied"
  rm -rf "$fresh" "$aside" 2>/dev/null
  mv "$new" "$fresh" 2>/dev/null || { [ -e "$new" ] && rm -rf "$fresh"; return 1; }
  if ! mv "$app" "$aside" 2>/dev/null; then mv "$fresh" "$new"; return 1; fi
  if ! mv "$fresh" "$app" 2>/dev/null; then rm -rf "$app"; mv "$aside" "$app"; [ -e "$fresh" ] && mv "$fresh" "$new"; return 1; fi
  { mkdir -p "$keep" && rm -rf "$keep/$NAME.app" && mv "$aside" "$keep/$NAME.app"; } 2>/dev/null || rm -rf "$aside"
  WHY=""
}

# Right after quitting, macOS sometimes still thinks the app is open. With -g it opens without coming to the front.
open_app() { local n; for n in 1 2 3; do if open "${@:2}" "$1" 2>/dev/null; then return 0; fi; sleep 1; done; return 1; }

swap() {
  local n=0
  tell() { printf '%s\n' "$@" > "$ACC_RESULT"; }
  reopen() { case "${ACC_REOPEN:-}" in "") ;; quiet) open_app "$ACC_TARGET" -g ;; *) open_app "$ACC_TARGET" ;; esac; }
  while kill -0 "$ACC_PID" 2>/dev/null; do n=$((n + 1)); [ "$n" -lt 300 ] || { tell failed "$ACC_VERSION" "The app didn't quit, so the old version stays."; exit 1; }; sleep 0.2; done
  # Opened again in the meantime: then it's for the next time. Claude Code's status line also runs from the app, but only for a moment.
  n=0
  while pgrep -f "$ACC_TARGET/Contents/MacOS/" >/dev/null; do n=$((n + 1)); [ "$n" -lt 25 ] || { reopen; exit; }; sleep 0.2; done
  if exchange "$ACC_NEW" "$ACC_TARGET" "$ACC_KEEP"; then tell ok "$ACC_VERSION"; else tell failed "$ACC_VERSION" "$WHY"; fi
  reopen
}

back() {
  local app="/Applications/$NAME.app" data="${ACC_HOME:-$HOME/.ai-command-center}/updates" left
  [ -e "$app" ] || app="$HOME/Applications/$NAME.app"
  [ -e "$app" ] || stop "$NAME isn't installed in Applications."
  [ -e "$data/previous/$NAME.app" ] || stop "There's no earlier version to go back to."
  left="$(version_of "$app")"
  if pkill -f "$app/Contents/MacOS/" 2>/dev/null; then sleep 2; fi
  mkdir -p "$data/back" && mv "$data/previous/$NAME.app" "$data/back/"
  if ! exchange "$data/back/$NAME.app" "$app" "$data/previous"; then mv "$data/back/$NAME.app" "$data/previous/" 2>/dev/null || true; stop "$WHY"; fi
  rmdir "$data/back" 2>/dev/null || true
  # The version that was left isn't offered again, only the one after it.
  printf '%s\n' "$left" > "$data/skip"
  say "Back to version $(version_of "$app"). Your chats and settings stay."
  open_app "$app"
}

case "${1:-}" in
  --swap) swap; exit ;;
  --back) back; exit ;;
  --prepare) OUT="${2:?}" ;;
  *) OUT="" ;;
esac

[ "$(uname -s)" = "Darwin" ] || stop "This installer is for a Mac. On other systems, run: npm install && npm start"
MACOS="$(sw_vers -productVersion)"
[ "${MACOS%%.*}" -ge 13 ] || stop "AI Command Center needs macOS 13 or newer. This Mac has $MACOS."
case "$(uname -m)" in
  arm64) ARCH=arm64; SUM=4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e ;;
  x86_64)
    # A Terminal running under Rosetta reports Intel on an Apple silicon Mac.
    if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ]; then ARCH=arm64; SUM=4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e
    else ARCH=x64; SUM=5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f; fi ;;
  *) stop "Unknown Mac type: $(uname -m)" ;;
esac
for part in app server web connector bin demo assets package.json install.sh; do [ -e "$HERE/$part" ] || stop "The folder $HERE is incomplete: $part is missing. Unzip the download again."; done
if [ ! -e "$HERE/node_modules/htm" ]; then
  command -v npm >/dev/null || stop "The node_modules folder is missing. Use the zip file, or install Node.js and run this again."
  (cd "$HERE" && npm ci --omit=dev --ignore-scripts)
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
APP="$WORK/$NAME.app"
RES="$APP/Contents/Resources"
CACHE="$HOME/Library/Caches/$NAME"
ZIP="$CACHE/electron-v$ELECTRON-darwin-$ARCH.zip"
good() { [ -f "$1" ] && printf '%s  %s\n' "$SUM" "$1" | shasum -a 256 -c - >/dev/null 2>&1; }
# The app that asks for an update mostly has the same frame already: this app, the same Electron, made for this kind of Mac
# and unchanged since it was signed. A copy of it saves the download.
borrow() {
  local app="${ACC_BUNDLE:-}"
  [ -n "$OUT" ] && [ -n "$app" ] && [ "$(id_of "$app")" = "$ID" ] || return 1
  [ "$(plutil -extract CFBundleVersion raw -o - "$app/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/Info.plist" 2>/dev/null)" = "$ELECTRON" ] || return 1
  case "$ARCH $(file -b "$app/Contents/MacOS/$NAME" 2>/dev/null)" in "arm64 "*arm64* | "x64 "*x86_64*) ;; *) return 1 ;; esac
  codesign --verify --deep "$app" 2>/dev/null || return 1
  # Where the disk can do it, -c copies without using the space a second time.
  cp -cR "$app" "$APP" 2>/dev/null || { rm -rf "$APP"; cp -R "$app" "$APP" 2>/dev/null; } || { rm -rf "$APP"; return 1; }
  rm -rf "$RES/app"
}
mkdir -p "$CACHE"
FRAME=new
if good "$ZIP"; then :
elif borrow; then FRAME=borrowed
else
  say "Downloading the app frame (about 120 MB)"
  curl -fL "$([ -n "$OUT" ] && echo --silent || echo --progress-bar)" --show-error --retry 3 -o "$WORK/electron.zip" "https://github.com/electron/electron/releases/download/v$ELECTRON/electron-v$ELECTRON-darwin-$ARCH.zip" || stop "The download failed. Check the internet connection and run this again."
  good "$WORK/electron.zip" || stop "The download doesn't match its published checksum, so nothing was installed. Run this again."
  mv "$WORK/electron.zip" "$ZIP"
  for old in "$CACHE"/electron-v*.zip; do [ "$old" = "$ZIP" ] || rm -f "$old"; done
fi

say "Building the app"
if [ "$FRAME" = new ]; then
  ditto -x -k "$ZIP" "$WORK/frame"
  mv "$WORK/frame/Electron.app" "$APP"
  rm -f "$RES/default_app.asar" "$RES/electron.icns"
  cp "$WORK/frame/LICENSE" "$RES/Electron LICENSE.txt" 2>/dev/null || true
  mv "$APP/Contents/MacOS/Electron" "$APP/Contents/MacOS/$NAME"
fi
cp "$HERE/assets/icon.icns" "$RES/icon.icns"
mkdir "$RES/app"
for part in app server web connector bin demo assets node_modules package.json install.sh; do cp -R "$HERE/$part" "$RES/app/"; done

PLIST="$APP/Contents/Info.plist"
put() { plutil -replace "$1" -string "$2" "$PLIST"; }
put CFBundleName "$NAME"
put CFBundleDisplayName "$NAME"
put CFBundleExecutable "$NAME"
put CFBundleIdentifier "$ID"
put CFBundleIconFile "icon.icns"
put CFBundleShortVersionString "$(plutil -extract version raw -o - "$HERE/package.json")"
put CFBundleVersion "$(date +%Y%m%d%H%M)"
put LSApplicationCategoryType "public.app-category.productivity"
for f in Desktop Documents; do put "NS${f}FolderUsageDescription" "Lets you use project folders you keep in $f."; done
put NSDownloadsFolderUsageDescription "Finds the exports of your Claude, ChatGPT and Gemini chats, and lets you use project folders you keep there. Nothing is moved or deleted."
for k in ElectronAsarIntegrity NSAudioCaptureUsageDescription NSBluetoothAlwaysUsageDescription NSBluetoothPeripheralUsageDescription NSCameraUsageDescription NSMicrophoneUsageDescription; do plutil -remove "$k" "$PLIST" >/dev/null 2>&1 || true; done
plutil -lint "$PLIST" >/dev/null

# Signed for this Mac only. Apple silicon refuses to start apps without a signature.
xattr -cr "$APP"
codesign --force --deep --sign - "$APP" 2>/dev/null || stop "macOS couldn't sign the app."
codesign --verify --deep "$APP" || stop "The signature check failed, so nothing was installed."

if [ -n "$OUT" ]; then rm -rf "$OUT/$NAME.app"; mv "$APP" "$OUT/$NAME.app"; exit; fi

DEST="/Applications"
[ -w "$DEST" ] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }
TARGET="$DEST/$NAME.app"
if [ -e "$TARGET" ]; then
  [ "$(id_of "$TARGET")" = "$ID" ] || stop "$TARGET is a different app. Move or rename it, then run this again."
  if pkill -f "$TARGET/Contents/MacOS/" 2>/dev/null; then sleep 2; fi
  # The old version steps aside first, so there is always a whole app in place.
  mv "$TARGET" "$WORK/old.app" || stop "macOS didn't let Terminal replace the old version. Drag \"$NAME\" from $DEST to the Trash, then run this again. Your chats and settings stay."
fi
if ! mv "$APP" "$TARGET"; then
  if [ -e "$WORK/old.app" ]; then rm -rf "$TARGET"; mv "$WORK/old.app" "$TARGET"; fi
  stop "The app couldn't be put in $DEST. If you had an older version, it's still there."
fi
say "Installed: $TARGET (version $(version_of "$TARGET"))"
[ "${1:-}" = "--no-open" ] || open "$TARGET"
