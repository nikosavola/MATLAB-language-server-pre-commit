import { describe, it, expect, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import AdmZip from "adm-zip";
import {
  getCacheDir,
  pickVsixAsset,
  extractServerOut,
  resolveVersion,
  ensureLanguageServer,
} from "../src/fetchLanguageServer.mjs";

describe("getCacheDir", () => {
  it("nests under XDG_CACHE_HOME when set", () => {
    const dir = getCacheDir("v1.3.13", { XDG_CACHE_HOME: "/tmp/xdg-cache" });
    expect(dir).toBe(path.join("/tmp/xdg-cache", "matlab-lsp-hook", "v1.3.13"));
  });
});

describe("pickVsixAsset", () => {
  it("finds the .vsix asset among others", () => {
    const assets = [
      { name: "checksums.txt", browser_download_url: "https://example.com/checksums.txt" },
      { name: "language-matlab-1.3.13.vsix", browser_download_url: "https://example.com/x.vsix" },
    ];
    expect(pickVsixAsset(assets)).toEqual(assets[1]);
  });

  it("throws a clear error when no .vsix asset exists", () => {
    expect(() => pickVsixAsset([{ name: "readme.md" }])).toThrow(/No \.vsix asset found/);
  });
});

describe("resolveVersion", () => {
  it("returns the explicit version without calling the network", async () => {
    const fetchJsonFn = () => {
      throw new Error("should not be called");
    };
    await expect(resolveVersion("v1.3.13", fetchJsonFn)).resolves.toBe("v1.3.13");
  });

  it("resolves the latest release tag when no version is given", async () => {
    const fetchJsonFn = async (url) => {
      expect(url).toContain("/releases/latest");
      return { tag_name: "v1.3.13" };
    };
    await expect(resolveVersion(null, fetchJsonFn)).resolves.toBe("v1.3.13");
  });
});

describe("extractServerOut", () => {
  const tempDirs = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
  });

  function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "extract-server-out-"));
    tempDirs.push(dir);
    return dir;
  }

  function makeFakeVsix() {
    const zip = new AdmZip();
    zip.addFile("extension/server/out/index.js", Buffer.from("console.log('server');"));
    zip.addFile("extension/server/out/indexing/Indexer.js", Buffer.from("module.exports = {};"));
    zip.addFile("extension/server/CHANGELOG.md", Buffer.from("# Changelog"));
    return zip.toBuffer();
  }

  it("extracts only extension/server/out/ into <destDir>/out/", () => {
    const destDir = makeTempDir();
    extractServerOut(makeFakeVsix(), destDir);

    expect(fs.readFileSync(path.join(destDir, "out", "index.js"), "utf8")).toContain("server");
    expect(
      fs.existsSync(path.join(destDir, "out", "indexing", "Indexer.js"))
    ).toBe(true);
    expect(fs.existsSync(path.join(destDir, "CHANGELOG.md"))).toBe(false);
  });

  it("throws when the .vsix has no extension/server/out/ files", () => {
    const zip = new AdmZip();
    zip.addFile("readme.txt", Buffer.from("hi"));
    expect(() => extractServerOut(zip.toBuffer(), makeTempDir())).toThrow(
      /No files found under/
    );
  });

  it("refuses a zip-slip entry that traverses outside the destination", () => {
    const zip = new AdmZip();
    zip.addFile("placeholder.js", Buffer.from("evil"));
    // adm-zip normalizes ".." out of addFile's own path argument, so the
    // traversal has to be injected via the entry's raw name directly.
    zip.getEntries()[0].entryName =
      "extension/server/out/../../../../etc/evil.js";

    expect(() => extractServerOut(zip.toBuffer(), makeTempDir())).toThrow(
      /Refusing to extract entry outside the destination directory/
    );
  });
});

describe("ensureLanguageServer", () => {
  const tempDirs = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
  });

  function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ensure-language-server-"));
    tempDirs.push(dir);
    return dir;
  }

  function makeFakeVsixBuffer() {
    const zip = new AdmZip();
    zip.addFile("extension/server/out/index.js", Buffer.from("console.log('server');"));
    return zip.toBuffer();
  }

  it("downloads, extracts, and returns the entry point on a cache miss", async () => {
    const cacheRoot = makeTempDir();
    let jsonCalls = 0;
    let bufferCalls = 0;

    const fetchJsonFn = async (url) => {
      jsonCalls++;
      if (url.includes("/releases/tags/")) {
        return {
          assets: [
            { name: "language-matlab-1.3.13.vsix", browser_download_url: "https://example.com/x.vsix" },
          ],
        };
      }
      throw new Error(`unexpected JSON fetch: ${url}`);
    };
    const fetchBufferFn = async () => {
      bufferCalls++;
      return makeFakeVsixBuffer();
    };

    const entryPoint = await ensureLanguageServer({
      version: "v1.3.13",
      env: { XDG_CACHE_HOME: cacheRoot },
      fetchJsonFn,
      fetchBufferFn,
    });

    expect(entryPoint).toBe(
      path.join(cacheRoot, "matlab-lsp-hook", "v1.3.13", "out", "index.js")
    );
    expect(fs.readFileSync(entryPoint, "utf8")).toContain("server");
    expect(jsonCalls).toBe(1);
    expect(bufferCalls).toBe(1);
  });

  it("reuses the cache without any network calls on a cache hit", async () => {
    const cacheRoot = makeTempDir();
    const entryDir = path.join(cacheRoot, "matlab-lsp-hook", "v1.3.13", "out");
    fs.mkdirSync(entryDir, { recursive: true });
    fs.writeFileSync(path.join(entryDir, "index.js"), "already here");

    const fetchJsonFn = () => {
      throw new Error("should not fetch JSON on a cache hit");
    };
    const fetchBufferFn = () => {
      throw new Error("should not download on a cache hit");
    };

    const entryPoint = await ensureLanguageServer({
      version: "v1.3.13",
      env: { XDG_CACHE_HOME: cacheRoot },
      fetchJsonFn,
      fetchBufferFn,
    });

    expect(fs.readFileSync(entryPoint, "utf8")).toBe("already here");
  });
});
