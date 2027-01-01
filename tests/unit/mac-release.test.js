import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { expect, it } from "vitest";

const workflow = parse(readFileSync(".github/workflows/ci-cd.yml", "utf8"));
const steps = workflow.jobs.build.steps;

// Run the actual shell steps with stand-ins for packaging and Apple tools.
function runStep(name, mocks, cwd) {
  const step = steps.find((candidate) => candidate.name === name);
  return execFileSync(
    "bash",
    ["-eo", "pipefail", "-c", mocks + "\n" + step.run],
    {
      cwd,
      encoding: "utf8",
      env: { PATH: process.env.PATH, CSC_LINK: "", CSC_KEY_PASSWORD: "" },
      stdio: "pipe",
    },
  );
}

it.skipIf(process.platform === "win32")(
  "removes empty credentials before ad-hoc signing",
  () => {
    const output = runStep(
      "Build macOS package (Apple Silicon arm64 only)",
      'npx() { test -z "${CSC_LINK+x}"; test -z "${CSC_KEY_PASSWORD+x}"; echo "$@"; }',
    );
    expect(output).toContain("--config.mac.identity=-");
    expect(output).toContain("--publish never");
  },
);

it.skipIf(process.platform === "win32")(
  "checks the nested Spark executable and rejects universal builds",
  () => {
    const root = mkdtempSync(join(tmpdir(), "spark-mac-"));
    const directory = join(root, "release/mac-arm64/Spark.app/Contents/MacOS");
    const name = "Verify macOS binary architecture is arm64 only";
    try {
      mkdirSync(directory, { recursive: true });
      const binary = join(directory, "Spark");
      const mock = 'lipo() { test "$1" = -archs; cat "$2"; }';
      writeFileSync(binary, "arm64");
      expect(runStep(name, mock, root)).toContain(
        "Spark.app/Contents/MacOS/Spark",
      );
      writeFileSync(binary, "x86_64 arm64");
      expect(() => runStep(name, mock, root)).toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
