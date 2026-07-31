import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as path from "path";
import * as fs from "fs";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const INTEGRATION_DIR = path.resolve(__dirname, "temp-prek-repo");
const TEST_SERVER = path.resolve(__dirname, "test-server.mjs");

// Pays the same diagnostics debounce as hook.test.js, plus prek/uvx's own
// environment setup on a cold cache - give it more room than the raw hook.
const TEST_TIMEOUT_MS = 30000;

describe("prek Integration", () => {
  beforeAll(() => {
    if (fs.existsSync(INTEGRATION_DIR)) {
      fs.rmSync(INTEGRATION_DIR, { recursive: true, force: true });
    }
    fs.mkdirSync(INTEGRATION_DIR);
    
    spawnSync("git", ["init"], { cwd: INTEGRATION_DIR });
    
    const config = `
repos:
  - repo: ${PROJECT_ROOT}
    rev: HEAD
    hooks:
      - id: matlab-diagnostics
        args: ["--server-path", "${TEST_SERVER}"]
      - id: matlab-format
        args: ["--server-path", "${TEST_SERVER}"]
`;
    fs.writeFileSync(path.join(INTEGRATION_DIR, ".pre-commit-config.yaml"), config);
  });

  afterAll(() => {
    if (fs.existsSync(INTEGRATION_DIR)) {
      fs.rmSync(INTEGRATION_DIR, { recursive: true, force: true });
    }
  });

  it("should run the diagnostics hook via prek", () => {
    const filePath = path.join(INTEGRATION_DIR, "error.m");
    fs.writeFileSync(filePath, "function y = err(x); y = x + ; end");
    spawnSync("git", ["add", "error.m"], { cwd: INTEGRATION_DIR });
    
    const result = spawnSync("uvx", ["prek", "run", "matlab-diagnostics", "--all-files"], {
      cwd: INTEGRATION_DIR,
      encoding: "utf8"
    });
    
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain("MATLAB Diagnostics (LSP)");
    expect(result.stdout).toContain("Syntax error");
  }, TEST_TIMEOUT_MS);

  it("should run the format hook via prek", () => {
    const filePath = path.join(INTEGRATION_DIR, "format.m");
    fs.writeFileSync(filePath, "function y=f(x); y=x+1; end");
    spawnSync("git", ["add", "format.m"], { cwd: INTEGRATION_DIR });
    
    const result = spawnSync("uvx", ["prek", "run", "matlab-format", "--all-files"], { 
      cwd: INTEGRATION_DIR,
      encoding: "utf8"
    });
    
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain("MATLAB Format (LSP)");
    expect(result.stdout).toContain("reformatted");
    
    const content = fs.readFileSync(filePath, "utf8");
    expect(content).toContain("    y = x + 1;");
  }, TEST_TIMEOUT_MS);
});
