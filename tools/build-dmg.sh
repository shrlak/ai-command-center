#!/bin/bash
# Makes the disk image that installs the app: dist/AI-Command-Center-<version>.dmg
# It holds the finished app and a link to Applications, in a window that shows what to do.
#
#   bash tools/build-dmg.sh
#
# Runs on a Mac with macOS 14, the Xcode Command Line Tools and Python 3.11, or newer ones. An installed app isn't touched and can
# stay open. Apart from the image in dist, only the app frame stays, in the installer's usual cache.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="AI Command Center"

say() { printf '%s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || stop "A disk image can only be made on a Mac."
xcode-select -p >/dev/null 2>&1 || stop "The Xcode Command Line Tools are missing. Install them with: xcode-select --install"
PY=""
for p in python3 /opt/homebrew/bin/python3 /usr/local/bin/python3 python3.15 python3.14 python3.13 python3.12 python3.11; do
  if "$p" -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then PY="$p"; break; fi
done
[ -n "$PY" ] || stop "This needs Python 3.11 or newer, for example from python.org."
VERSION="$(plutil -extract version raw -o - "$ROOT/package.json")"
FILE="AI-Command-Center-$VERSION.dmg"

WORK="$(cd "$(mktemp -d)" && pwd -P)"
DISK="$WORK/disk"
MOUNTED=""
# The Finder or Spotlight may still be looking at a new disk, so letting go of it can take a few tries.
let_go() { local n; for n in 1 2 3 4 5; do if hdiutil detach "$DISK" -quiet 2>/dev/null; then MOUNTED=""; return 0; fi; sleep 2; done; hdiutil detach "$DISK" -quiet -force && MOUNTED=""; }
trap '[ -z "$MOUNTED" ] || let_go || true; rm -rf "$WORK"' EXIT
mkdir "$WORK/app" "$WORK/tools" "$DISK"

# The frame always comes from Electron's own checked download, never from an app that's installed here.
env -u ACC_BUNDLE bash "$ROOT/install.sh" --prepare "$WORK/app"
APP="$WORK/app/$NAME.app"

# dmgbuild writes the look of the window into the image, so nothing opens on the screen while it works.
# It and its two parts come from the Python Package Index, in exactly these versions.
part() {
  curl -fsSL --retry 3 -o "$WORK/$1" "https://files.pythonhosted.org/packages/$3/$1" || stop "The download of $1 failed. Check the internet connection and run this again."
  printf '%s  %s\n' "$2" "$WORK/$1" | shasum -a 256 -c - >/dev/null 2>&1 || stop "$1 doesn't match its published checksum, so it wasn't used."
  unzip -q "$WORK/$1" -d "$WORK/tools"
}
say "Making the disk image"
part dmgbuild-2.0.0-py3-none-any.whl 3d4f33f3a0def7ae2a43701a40aa6ae341f90445433694abd4bc67aab779d2f8 c7/e6/c05f595fd48046d85e8dd47f6ef9d0f2ce82ad2c263f8e04c2fdf8fdcae3
part ds_store-1.3.4-py3-none-any.whl 6d8ae662921846c96b03c244a92aab19a5b4fb3d9cada118fc83cace9250f049 48/9d/ced6d5b2d74d6b30e8afbb384fe7425e521ce963053a72984865aa6a326c
part mac_alias-2.2.4-py3-none-any.whl c20f95f75d7f966dd8ea2f84c317d4ff4abee0db9cc8a13b454891c15aa04226 ef/5f/27dfff0e5ae012b4ddcf9db0357f64d51213b881dcef7d9acdedbf5ba42b
PYTHONPATH="$WORK/tools" PYTHONDONTWRITEBYTECODE=1 "$PY" -sP -m dmgbuild -s "$ROOT/tools/dmg/settings.py" -D "app=$APP" -D "here=$ROOT/tools/dmg" "$NAME" "$WORK/$FILE" || stop "The disk image couldn't be made."

say "Checking it"
hdiutil verify "$WORK/$FILE" -quiet || stop "The finished disk image is damaged."
for n in 1 2 3 4 5; do
  if hdiutil attach "$WORK/$FILE" -quiet -readonly -nobrowse -noautoopen -mountpoint "$DISK"; then MOUNTED=1; break; fi
  [ "$n" -lt 5 ] || stop "The finished disk image can't be opened."
  sleep 2
done
codesign --verify --deep --strict "$DISK/$NAME.app" || stop "The app in the disk image doesn't match its signature."
[ "$(plutil -extract CFBundleShortVersionString raw -o - "$DISK/$NAME.app/Contents/Info.plist")" = "$VERSION" ] || stop "The disk image holds another version than $VERSION."
[ "$(readlink "$DISK/Applications")" = "/Applications" ] || stop "The link to Applications is missing in the disk image."
let_go || stop "The disk image can't be closed again."

mkdir -p "$ROOT/dist"
mv -f "$WORK/$FILE" "$ROOT/dist/$FILE"
say "Ready: $ROOT/dist/$FILE"
say "Size: $(($(wc -c < "$ROOT/dist/$FILE") / 1000000)) MB"
say "SHA-256: $(shasum -a 256 "$ROOT/dist/$FILE" | cut -d ' ' -f 1)"
