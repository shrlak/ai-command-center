#!/bin/bash
# Puts the engine into the app: the part that syncs chats, reads limits and lets the AIs work, and the Node that runs it.
# Xcode runs this at the end of every build.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd) root=$(dirname "$here")
app="$TARGET_BUILD_DIR/$CONTENTS_FOLDER_PATH" to="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/engine"
version=24.24.0 arch=$(uname -m); [ "$arch" = x86_64 ] && arch=x64
case "$arch" in arm64) sum=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;; x64) sum=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;; esac

# Node comes from nodejs.org once, and only if it is exactly the file its makers published.
node="$here/.node/$version-$arch/node"
if [ ! -x "$node" ]; then
  tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
  curl -fsSL --retry 3 -o "$tmp/node.tar.gz" "https://nodejs.org/dist/v$version/node-v$version-darwin-$arch.tar.gz"
  echo "$sum  $tmp/node.tar.gz" | shasum -a 256 -c - >/dev/null || { echo "error: Node's download isn't the published file."; exit 1; }
  tar -xzf "$tmp/node.tar.gz" -C "$tmp" "node-v$version-darwin-$arch/bin/node"
  mkdir -p "$(dirname "$node")" && mv "$tmp/node-v$version-darwin-$arch/bin/node" "$node"
fi

mkdir -p "$to/node_modules" "$app/Helpers"
for d in app bin server demo connector web; do rsync -a --delete "$root/$d/" "$to/$d/"; done
for m in marked dompurify htm pend temml yauzl @fontsource-variable; do [ -d "$root/node_modules/$m" ] || { echo "error: Run npm ci in $root first."; exit 1; }; rsync -a --delete "$root/node_modules/$m/" "$to/node_modules/$m/"; done
cp "$root/package.json" "$root/CHANGELOG.md" "$root/install.sh" "$to/"
cmp -s "$node" "$app/Helpers/node" || cp "$node" "$app/Helpers/node"
