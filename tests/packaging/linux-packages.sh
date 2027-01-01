#!/usr/bin/env bash
# Inspect actual release packages without installing anything on the runner.
set -euo pipefail
version=$(node -p "require('./package.json').version")
deb="release/spark-notes_${version}_amd64.deb"
rpm_file="release/spark-notes-$version-1.x86_64.rpm"
test "$(dpkg-deb -f "$deb" Package)" = spark-notes
test "$(dpkg-deb -f "$deb" Version)" = "$version"
test "$(dpkg-deb -f "$deb" Architecture)" = amd64
test "$(rpm -qp --qf '%{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}' "$rpm_file")" = "spark-notes-$version-1.x86_64"
test "$(rpm -qp --qf '%{LICENSE}' "$rpm_file")" = Apache-2.0

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
dpkg-deb -x "$deb" "$work/deb"
mkdir "$work/rpm"
rpm2cpio "$rpm_file" | (cd "$work/rpm" && cpio -idm --quiet)
for root in "$work/deb" "$work/rpm"; do
  test "$(readlink "$root/usr/bin/spark-notes")" = /opt/spark-notes/spark-notes
  test -x "$root/opt/spark-notes/spark-notes"
  desktop-file-validate "$root/usr/share/applications/spark-notes.desktop"
  cmp resources/icon.png "$root/usr/share/icons/hicolor/512x512/apps/spark-notes.png"
  cmp LICENSE "$root/opt/spark-notes/resources/LICENSE"
  cmp NOTICE "$root/opt/spark-notes/resources/NOTICE"
  diff -qr --no-dereference release/linux-unpacked "$root/opt/spark-notes"
done
echo "Verified DEB and RPM packages for Spark $version"
