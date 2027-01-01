#!/usr/bin/env bash
# Package the Electron distribution just built by npm run package.
set -euo pipefail
version=$(node -p "require('./package.json').version")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
rpmbuild -bb --define "_topdir $work" --define "_tmppath $work" \
  --define "project $PWD" --define "spark_version $version" \
  --define "_binary_payload w6.zstdio" packaging/spark-notes.spec
package="spark-notes-$version-1.x86_64.rpm"
install -m 0644 "$work/RPMS/x86_64/$package" "release/$package"
rpm -K "release/$package"
