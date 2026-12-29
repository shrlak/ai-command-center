#!/bin/bash
# Builds the finished app with Xcode: app.zip, next to install.sh. That one puts it in Applications, and a release carries it.
#
#   bash tools/build-app.sh
#
# Runs on a Mac with Apple silicon and Xcode 26 or newer. An installed app isn't touched and can stay open.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="AI Command Center"
stop() { printf '\n%s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || stop "The app can only be built on a Mac."
xcodebuild -version >/dev/null 2>&1 || stop "Xcode is missing. Install it from the App Store, open it once, then run this again."
[ -e "$ROOT/node_modules/temml" ] || (cd "$ROOT" && npm ci --omit=dev --ignore-scripts)
VERSION="$(plutil -extract version raw -o - "$ROOT/package.json")"

WORK="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$WORK"' EXIT
printf 'Building version %s with %s\n' "$VERSION" "$(xcodebuild -version | sed -n 1p)"
if ! xcodebuild -project "$ROOT/mac/$NAME.xcodeproj" -scheme "$NAME" -configuration Release -derivedDataPath "$WORK/build" -destination 'generic/platform=macOS' ARCHS=arm64 MARKETING_VERSION="$VERSION" CURRENT_PROJECT_VERSION="$(date +%Y%m%d%H%M)" build > "$WORK/log" 2>&1; then
  # Not every tool says "error:", so the end of the log and the steps that failed come along.
  { grep -E "error:" "$WORK/log" | sort -u | head -40; tail -60 "$WORK/log"; } | cut -c1-600 >&2
  stop "Xcode couldn't build the app."
fi
APP="$WORK/build/Build/Products/Release/$NAME.app"
codesign --verify --deep --strict "$APP" || stop "The signature check failed."
[ "$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist")" = "$VERSION" ] || stop "Xcode built another version than $VERSION."
ditto -c -k --keepParent --norsrc "$APP" "$WORK/app.zip"
mv -f "$WORK/app.zip" "$ROOT/app.zip"
printf 'Ready: %s (%s MB)\n' "$ROOT/app.zip" "$(($(wc -c < "$ROOT/app.zip") / 1000000))"
