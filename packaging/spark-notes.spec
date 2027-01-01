%global debug_package %{nil}
%global __os_install_post %{nil}
%global __provides_exclude_from ^/opt/spark-notes/.*$
%global __requires_exclude ^lib(ffmpeg|vulkan|vk_swiftshader)\\.so.*
Name: spark-notes
Version: %{spark_version}
Release: 1
Summary: Spark local notebook workspace
License: Apache-2.0
ExclusiveArch: x86_64
Requires: gtk3
Requires: nss
Requires: alsa-lib
Requires: libXScrnSaver
Requires: xdg-utils

%description
Spark is an offline notebook workspace with a native block editor, graph,
search and export tools.

%install
bash "%{project}/scripts/stage-linux.sh" "%{project}" "%{buildroot}"

%files
%defattr(-,root,root,-)
/opt/spark-notes
/usr/bin/spark-notes
/usr/share/applications/spark-notes.desktop
/usr/share/icons/hicolor/512x512/apps/spark-notes.png
