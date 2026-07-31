import { describe, it, expect, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import {
  parseArgs,
  resolveServerBin,
  applyTextEdits,
  getOffset,
  severityToString,
} from "../src/run-lsp.mjs";

describe("parseArgs", () => {
  it("defaults to diagnostics mode with no server path", () => {
    expect(parseArgs(["node", "run-lsp.mjs"])).toEqual({
      mode: "diagnostics",
      files: [],
      serverPath: null,
      serverVersion: null,
    });
  });

  it("parses --mode, --server-path, --server-version, and trailing files", () => {
    expect(
      parseArgs([
        "node",
        "run-lsp.mjs",
        "--mode",
        "format",
        "--server-path",
        "/path/to/server.js",
        "--server-version",
        "v1.3.13",
        "a.m",
        "b.m",
      ])
    ).toEqual({
      mode: "format",
      files: ["a.m", "b.m"],
      serverPath: "/path/to/server.js",
      serverVersion: "v1.3.13",
    });
  });

  it("treats an unrecognized flag as neither a file nor consuming a value", () => {
    // Documents current behavior: unrecognized flags are silently dropped.
    expect(
      parseArgs(["node", "run-lsp.mjs", "--unknown", "a.m"])
    ).toEqual({
      mode: "diagnostics",
      files: ["a.m"],
      serverPath: null,
      serverVersion: null,
    });
  });

  it("ignores a trailing flag with no value", () => {
    expect(parseArgs(["node", "run-lsp.mjs", "--mode"])).toEqual({
      mode: "diagnostics",
      files: [],
      serverPath: null,
      serverVersion: null,
    });
  });
});

describe("severityToString", () => {
  it.each([
    [1, "Error"],
    [2, "Warning"],
    [3, "Information"],
    [4, "Hint"],
    [0, "Unknown"],
    [99, "Unknown"],
    [undefined, "Unknown"],
  ])("maps severity %s to %s", (severity, expected) => {
    expect(severityToString(severity)).toBe(expected);
  });
});

describe("getOffset", () => {
  it("computes the offset on the first line", () => {
    const content = "abc\ndef\nghi";
    expect(getOffset(content, { line: 0, character: 2 })).toBe(2);
  });

  it("accounts for newlines when computing offsets on later lines", () => {
    const content = "abc\ndef\nghi";
    expect(getOffset(content, { line: 1, character: 2 })).toBe(6);
    expect(getOffset(content, { line: 2, character: 2 })).toBe(10);
  });
});

describe("applyTextEdits", () => {
  it("returns the content unchanged when there are no edits", () => {
    expect(applyTextEdits("abc", [])).toBe("abc");
    expect(applyTextEdits("abc", null)).toBe("abc");
  });

  it("applies a single edit", () => {
    const content = "y=x+1;";
    const edits = [
      {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } },
        newText: "y = x + 1;",
      },
    ];
    expect(applyTextEdits(content, edits)).toBe("y = x + 1;");
  });

  it("applies multiple edits on different lines regardless of input order", () => {
    const content = "line1\nline2\nline3";
    const edits = [
      // Deliberately out of document order.
      {
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 5 } },
        newText: "LINE3",
      },
      {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
        newText: "LINE1",
      },
    ];
    expect(applyTextEdits(content, edits)).toBe("LINE1\nline2\nLINE3");
  });

  it("applies multiple edits on the same line in the correct order", () => {
    const content = "aaa bbb ccc";
    const edits = [
      { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } }, newText: "111" },
      { range: { start: { line: 0, character: 8 }, end: { line: 0, character: 11 } }, newText: "333" },
      { range: { start: { line: 0, character: 4 }, end: { line: 0, character: 7 } }, newText: "222" },
    ];
    expect(applyTextEdits(content, edits)).toBe("111 222 333");
  });

  it("applies an edit that inserts at the end of the file", () => {
    const content = "function y = f(x)\ny = x;\nend";
    const edits = [
      {
        range: { start: { line: 2, character: 3 }, end: { line: 2, character: 3 } },
        newText: "\n",
      },
    ];
    expect(applyTextEdits(content, edits)).toBe(
      "function y = f(x)\ny = x;\nend\n"
    );
  });
});

describe("resolveServerBin", () => {
  const tempDirs = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
  });

  function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resolve-server-bin-"));
    tempDirs.push(dir);
    return dir;
  }

  it("returns the resolved custom path when it exists", async () => {
    const dir = makeTempDir();
    const serverPath = path.join(dir, "server.js");
    fs.writeFileSync(serverPath, "");

    await expect(resolveServerBin(serverPath)).resolves.toBe(
      path.resolve(serverPath)
    );
  });

  it("throws a clear error when the custom path does not exist", async () => {
    const missingPath = path.join(makeTempDir(), "does-not-exist.js");

    await expect(resolveServerBin(missingPath)).rejects.toThrow(
      /Provided server path does not exist/
    );
  });

  it("finds a project-local node_modules/.bin/matlab-language-server", async () => {
    const dir = makeTempDir();
    const binDir = path.join(dir, "node_modules", ".bin");
    fs.mkdirSync(binDir, { recursive: true });
    const binPath = path.join(binDir, "matlab-language-server");
    fs.writeFileSync(binPath, "");

    await expect(resolveServerBin(null, dir)).resolves.toBe(binPath);
  });

  // Priorities 2 and 3 aren't unit-tested: priority 2 resolves against this
  // project's real node_modules, so its outcome depends on mutable ambient
  // state, not something a deterministic unit test should depend on.
});
