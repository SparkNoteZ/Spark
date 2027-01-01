#!/usr/bin/env bash
# Build from the same x64 Electron tree as the AppImage and RPM.
set -euo pipefail
version=$(node -p "require('./package.json').version")
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
bash scripts/stage-linux.sh "$PWD" "$root"
chmod 755 "$root"
mkdir -p "$root/DEBIAN"
cat > "$root/DEBIAN/control" <<CONTROL
Package: spark-notes
Version: $version
Architecture: amd64
Section: editors
Priority: optional
Maintainer: Spark contributors <SparkNoteZ@users.noreply.github.com>
Homepage: https://github.com/SparkNoteZ/Spark
Depends: libgtk-3-0, libnss3, libasound2, libxss1, libgbm1, libx11-6, libxkbcommon0, libxrandr2, libatk-bridge2.0-0, xdg-utils
Description: Spark local notebook workspace
 Offline notebook with a native block editor, graph, search and export tools.
CONTROL
dpkg-deb --root-owner-group -Zxz -z3 --build "$root" "release/spark-notes_${version}_amd64.deb"
