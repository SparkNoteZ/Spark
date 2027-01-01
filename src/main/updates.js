// Linux RPM and unpacked development builds are managed outside the updater.
export function supportsUpdates(packaged, platform, appImage) {
  return (
    packaged &&
    (platform === "win32" ||
      platform === "darwin" ||
      (platform === "linux" && Boolean(appImage)))
  );
}
