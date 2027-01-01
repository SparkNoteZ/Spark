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

const ciWorkflow = parse(readFileSync(".github/workflows/ci.yml", "utf8"));
const workflow = parse(readFileSync(".github/workflows/release.yml", "utf8"));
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

it("separates commit/PR CI tests from tag-only release builds", () => {
  expect(ciWorkflow.on.pull_request).toBeNull();
  expect(ciWorkflow.on.push).toEqual({ branches: ["main"] });
  expect(ciWorkflow.on.workflow_call).toBeNull();
  expect(Object.keys(ciWorkflow.jobs)).toEqual(["test"]);

  expect(workflow.on).toEqual({ push: { tags: ["v*"] } });
  expect(workflow.jobs.test.uses).toBe("./.github/workflows/ci.yml");
  expect(workflow.jobs.test.needs).toBe("verify-tag");
  expect(workflow.jobs.build.needs).toBe("test");
  expect(workflow.jobs.release.needs).toEqual(["test", "build"]);
});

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
