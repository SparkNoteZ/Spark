import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { supportsUpdates } from "../../src/main/updates.js";

it("ships only the SparkNoteZ/Spark GitHub feed without embedded credentials", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  expect(manifest.build.publish).toEqual([
    {
      provider: "github",
      owner: "SparkNoteZ",
      repo: "Spark",
      private: true,
      releaseType: "release",
    },
  ]);
  expect(lock.version).toBe(manifest.version);
  expect(lock.packages[""].version).toBe(manifest.version);
});
it("uses the installed platform updater and leaves RPM and development builds alone", () => {
  for (const platform of ["darwin", "win32", "linux"]) {
    expect(supportsUpdates(false, platform, "example.AppImage")).toBe(false);
    expect(supportsUpdates(true, platform, undefined)).toBe(
      platform !== "linux",
    );
  }
  expect(supportsUpdates(true, "linux", "example.AppImage")).toBe(true);
});
