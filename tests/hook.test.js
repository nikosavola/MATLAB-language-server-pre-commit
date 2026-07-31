import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as path from "path";
import * as fs from "fs";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const TEST_DIR = path.resolve(__dirname, "temp-unit-test");
const TEST_SERVER = path.resolve(__dirname, "test-server.mjs");
const HOOK_SCRIPT = path.resolve(PROJECT_ROOT, "src/run-lsp.mjs");

// Every run pays the hook's diagnostics debounce (see DIAGNOSTICS_DEBOUNCE_MS
// in run-lsp.mjs), so these consistently take ~8s even against the mock server.
const TEST_TIMEOUT_MS = 20000;

function runHook(mode, files) {
  const args = [HOOK_SCRIPT, "--mode", mode, "--server-path", TEST_SERVER, ...files];
  return spawnSync("node", args, { 
    cwd: TEST_DIR,
    encoding: "utf8" 
  });
}

describe("MATLAB LSP Hook CLI", () => {
  beforeAll(() => {
    if (fs.existsSync(TEST_DIR)) {
      fs.rmSync(TEST_DIR, { recursive: true, force: true });
    }
    fs.mkdirSync(TEST_DIR);
  });

  afterAll(() => {
    if (fs.existsSync(TEST_DIR)) {
      fs.rmSync(TEST_DIR, { recursive: true, force: true });
    }
  });

  describe("Diagnostics", () => {
    it("should report errors in files", () => {
      const filePath = path.join(TEST_DIR, "error.m");
      fs.writeFileSync(filePath, "function y = err(x); y = x + ; end");
      
      const result = runHook("diagnostics", ["error.m"]);
      
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("Syntax error");
    }, TEST_TIMEOUT_MS);

    it("should pass for clean files", () => {
      const filePath = path.join(TEST_DIR, "clean.m");
      fs.writeFileSync(filePath, "function y = clean(x); y = x + 1; end");

      const result = runHook("diagnostics", ["clean.m"]);

      expect(result.status).toBe(0);
    }, TEST_TIMEOUT_MS);
  });

  describe("Formatting", () => {
    it("should reformat files in-place", () => {
      const filePath = path.join(TEST_DIR, "format.m");
      const content = "function y=f(x); y=x+1; end";
      fs.writeFileSync(filePath, content);

      const result = runHook("format", ["format.m"]);

      expect(result.status).toBe(1);
      expect(result.stdout).toContain("reformatted");

      const newContent = fs.readFileSync(filePath, "utf8");
      expect(newContent).toContain("    y = x + 1;");
    }, TEST_TIMEOUT_MS);
  });
});
