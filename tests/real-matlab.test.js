import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as path from "path";
import * as fs from "fs";
import { fileURLToPath } from "url";
import { DIAGNOSTICS_TIMEOUT_MS, DIAGNOSTICS_DEBOUNCE_MS } from "../src/run-lsp.mjs";

// Exercises the hooks against a real MATLAB + real matlab-language-server,
// unlike the mocks used elsewhere in this suite. Skipped unless both a real
// `matlab` binary is on PATH and MATLAB_LSP_REAL_SERVER points to a built
// server - neither is true in CI. matlab-language-server ships raw
// TypeScript with no compiled output on npm or in git; the simplest way to
// get a built copy without building from source is to extract one from a
// release of MathWorks' VS Code extension (a .vsix is just a zip; the server
// is at extension/server/out/index.js).

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const HOOK_SCRIPT = path.resolve(PROJECT_ROOT, "src/run-lsp.mjs");
const FIXTURES_DIR = path.resolve(__dirname, "fixtures");
const TEMP_DIR = path.resolve(__dirname, "temp-real-matlab-test");

const REAL_SERVER_PATH = process.env.MATLAB_LSP_REAL_SERVER;

// A run can take up to DIAGNOSTICS_TIMEOUT_MS + DIAGNOSTICS_DEBOUNCE_MS plus
// MATLAB's own startup - leave real margin above that.
const RUN_TIMEOUT_MS = DIAGNOSTICS_TIMEOUT_MS + DIAGNOSTICS_DEBOUNCE_MS + 30000;
const TEST_TIMEOUT_MS = RUN_TIMEOUT_MS + 10000;

function isMatlabOnPath() {
  // `-help` is fast (no full engine startup) and exits 1 even on success, so
  // the check is spawnability, not exit code.
  const result = spawnSync("matlab", ["-help"], {
    timeout: 15000,
    stdio: "ignore",
  });
  return !result.error;
}

const canRunRealMatlab = Boolean(REAL_SERVER_PATH) && isMatlabOnPath();

if (!canRunRealMatlab) {
  console.log(
    "Skipping real-MATLAB tests: requires both a `matlab` binary on PATH and " +
      "MATLAB_LSP_REAL_SERVER set to a built matlab-language-server (see the " +
      "header comment in this file for how to get one)."
  );
}

function runHook(cwd, mode, files) {
  return spawnSync(
    "node",
    [HOOK_SCRIPT, "--mode", mode, "--server-path", REAL_SERVER_PATH, ...files],
    { cwd, encoding: "utf8", timeout: RUN_TIMEOUT_MS }
  );
}

describe.skipIf(!canRunRealMatlab)("Real MATLAB language server", () => {
  describe("Diagnostics", () => {
    it(
      "reports the real diagnostics for a file with a syntax error",
      () => {
        const result = runHook(FIXTURES_DIR, "diagnostics", ["error.m"]);

        expect(result.status).toBe(1);
        // Real MATLAB's actual wording, confirmed by hand against a real
        // server - deliberately not the mock's "Syntax error" text.
        expect(result.stdout).toContain(
          "Parse error at ';': usage might be invalid MATLAB syntax."
        );
      },
      TEST_TIMEOUT_MS
    );

    it(
      "reports no diagnostics for a genuinely clean file",
      () => {
        const result = runHook(FIXTURES_DIR, "diagnostics", ["clean.m"]);

        expect(result.status).toBe(0);
        expect(result.stdout.trim()).toBe("");
      },
      TEST_TIMEOUT_MS
    );
  });

  describe("Formatting", () => {
    beforeAll(() => {
      if (fs.existsSync(TEMP_DIR)) {
        fs.rmSync(TEMP_DIR, { recursive: true, force: true });
      }
      fs.mkdirSync(TEMP_DIR);
    });

    afterAll(() => {
      if (fs.existsSync(TEMP_DIR)) {
        fs.rmSync(TEMP_DIR, { recursive: true, force: true });
      }
    });

    it(
      "actually reformats a file with broken block indentation",
      () => {
        // A copy, not the checked-in fixture directly: this test mutates the
        // file in place. Real MATLAB's formatter does not touch a simple
        // single-line statement (confirmed by hand), only nested blocks -
        // hence a dedicated fixture rather than the shared format.m, which
        // exists only to exercise the mock.
        const filePath = path.join(TEMP_DIR, "reindent.m");
        fs.copyFileSync(path.join(FIXTURES_DIR, "reindent.m"), filePath);

        const result = runHook(TEMP_DIR, "format", ["reindent.m"]);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain("reformatted");

        const content = fs.readFileSync(filePath, "utf8");
        expect(content).toContain("    y = 1;");
        expect(content).toContain("    y = -1;");
      },
      TEST_TIMEOUT_MS
    );
  });

  describe("Quick fixes", () => {
    it(
      "lists real quick fixes for a file with issues",
      () => {
        const result = runHook(FIXTURES_DIR, "quickfix", ["error.m"]);

        expect(result.status).toBe(1);
        expect(result.stdout).toMatch(/\d+ quick fix\(es\) available:/);
        // One of the real fixes confirmed by hand against a real server.
        expect(result.stdout).toContain("Replace function name by file name.");
      },
      TEST_TIMEOUT_MS
    );
  });
});
