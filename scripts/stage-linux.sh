#!/usr/bin/env bash
# Keep the installed layout identical for DEB and RPM packages.
set -euo pipefail
project=${1:?Missing project directory}
root=${2:?Missing package root}
test -x "$project/release/linux-unpacked/spark-notes"
install -d "$root"/opt/spark-notes "$root"/usr/bin "$root"/usr/share/applications
cp -R "$project/release/linux-unpacked/." "$root"/opt/spark-notes/
chmod -R u=rwX,go=rX "$root"/opt/spark-notes
ln -s /opt/spark-notes/spark-notes "$root"/usr/bin/spark-notes
install -Dm644 "$project/resources/icon.png" "$root"/usr/share/icons/hicolor/512x512/apps/spark-notes.png
cat > "$root"/usr/share/applications/spark-notes.desktop <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=Spark
Comment=Local notebook workspace
Exec=/usr/bin/spark-notes
Icon=spark-notes
Terminal=false
Categories=Office;
StartupWMClass=Spark
DESKTOP
desktop-file-validate "$root"/usr/share/applications/spark-notes.desktop
