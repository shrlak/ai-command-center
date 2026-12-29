#!/bin/bash
# Puts "AI Command Center.app" in Applications. The finished app is in app.zip next to this file.
# It needs nothing but macOS itself and downloads nothing.
#
#   install.sh            puts the app in Applications and opens it (--no-open: without opening it)
#   install.sh --back     puts the version from before the last update back
#
# The app itself uses two more when it updates: --prepare <folder> unpacks and checks the new version there while the old one
# keeps running, and --swap waits until the app has quit and then exchanges the two.
set -eu
NAME="AI Command Center"
ID="local.ai-command-center"
HERE="$(cd "$(dirname "$0")" && pwd)"

say() { printf '%s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }
id_of() { plutil -extract CFBundleIdentifier raw -o - "$1/Contents/Info.plist" 2>/dev/null || true; }
version_of() { plutil -extract CFBundleShortVersionString raw -o - "$1/Contents/Info.plist" 2>/dev/null || true; }

in_use() { pgrep -f "$1/Contents/(MacOS|Helpers)/" >/dev/null; }
# Exchanges the app at $2 for the one at $1 and keeps the old one in the folder $3.
# Both wait under a hidden name right next to the app first, so what's left are two renames in the same folder.
# Sets WHY and changes nothing if macOS or the disk says no, or if the app is open again by now (then it returns 2; only the swap asks for that).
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
  # Checking the signature takes a moment, long enough to open the app again.
  if [ -n "${4:-}" ] && in_use "$app"; then mv "$fresh" "$new"; return 2; fi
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
  # Opened again in the meantime: then it's for the next time. The engine takes a moment to end, and so does Claude Code's status line, which also runs from the app.
  local how=2
  while [ "$how" = 2 ]; do
    n=0; while in_use "$ACC_TARGET"; do n=$((n + 1)); [ "$n" -lt 25 ] || { reopen; exit; }; sleep 0.2; done
    how=0; exchange "$ACC_NEW" "$ACC_TARGET" "$ACC_KEEP" unused || how=$?
  done
  if [ "$how" = 0 ]; then tell ok "$ACC_VERSION"; else tell failed "$ACC_VERSION" "$WHY"; fi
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

[ "$(uname -s)" = "Darwin" ] || stop "This installer is for a Mac."
MACOS="$(sw_vers -productVersion)"
[ "${MACOS%%.*}" -ge 15 ] || stop "AI Command Center needs macOS 15 or newer. This Mac has $MACOS."
# A Terminal running under Rosetta reports Intel on an Apple silicon Mac.
[ "$(uname -m)" = arm64 ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ] || stop "AI Command Center needs a Mac with Apple silicon."
[ -e "$HERE/app.zip" ] || stop "The finished app is missing in $HERE. Download the release again, or build it with: bash tools/build-app.sh"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
APP="$WORK/new/$NAME.app"
ditto -x -k "$HERE/app.zip" "$WORK/new" || stop "The app couldn't be unpacked. Is there enough free space?"
[ "$(id_of "$APP")" = "$ID" ] && [ "$(version_of "$APP")" = "$(plutil -extract version raw -o - "$HERE/package.json")" ] || stop "The app in the download isn't the version it says, so nothing was installed."
codesign --verify --deep --strict "$APP" 2>/dev/null || stop "The app in the download is damaged, so nothing was installed. Download it again."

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
