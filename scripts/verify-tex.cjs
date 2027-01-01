const { execFileSync } = require("node:child_process");
module.exports = async function verifyTeX(context) {
  if (context.electronPlatformName !== process.platform)
    throw Error(
      "Build Spark on the target platform to bundle its native TeX engine",
    );
  execFileSync(process.execPath, ["scripts/prepare-tex.js"], {
    stdio: "inherit",
  });
};
