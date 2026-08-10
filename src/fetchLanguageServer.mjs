import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as https from "node:https";
import AdmZip from "adm-zip";

const RELEASES_REPO = "mathworks/MATLAB-extension-for-vscode";
const USER_AGENT = "matlab-language-server-pre-commit";

export function getCacheDir(version, env = process.env) {
  const base = env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  return path.join(base, "matlab-lsp-hook", version);
}

export function pickVsixAsset(assets) {
  const asset = (assets || []).find((a) => a.name.endsWith(".vsix"));
  if (!asset) {
    throw new Error(
      `No .vsix asset found in the ${RELEASES_REPO} release (found: ${(assets || []).map((a) => a.name).join(", ") || "none"})`
    );
  }
  return asset;
}

// Follows redirects itself: GitHub's release asset URLs 302 to a signed CDN
// URL, and Node's https.get does not follow redirects automatically.
function httpGet(url, { json = false } = {}, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const headers = { "User-Agent": USER_AGENT };
    if (json) headers["Accept"] = "application/vnd.github+json";

    https
      .get(url, { headers }, (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error(`Too many redirects fetching ${url}`));
            return;
          }
          httpGet(res.headers.location, { json }, redirectsLeft - 1).then(
            resolve,
            reject
          );
          return;
        }

        if (res.statusCode !== 200) {
          res.resume();
          reject(
            new Error(`Request to ${url} failed with status ${res.statusCode}`)
          );
          return;
        }

        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          if (!json) {
            resolve(buffer);
            return;
          }
          try {
            resolve(JSON.parse(buffer.toString("utf8")));
          } catch (e) {
            reject(new Error(`Failed to parse JSON response from ${url}: ${e.message}`));
          }
        });
        res.on("error", reject);
      })
      .on("error", reject);
  });
}

export async function fetchJson(url) {
  return httpGet(url, { json: true });
}

export async function fetchBuffer(url) {
  return httpGet(url, { json: false });
}

export async function resolveVersion(explicitVersion, fetchJsonFn = fetchJson) {
  if (explicitVersion) return explicitVersion;
  const release = await fetchJsonFn(
    `https://api.github.com/repos/${RELEASES_REPO}/releases/latest`
  );
  return release.tag_name;
}

export function extractServerOut(zipBuffer, destDir) {
  const zip = new AdmZip(zipBuffer);
  const prefix = "extension/server/out/";
  const outRoot = path.resolve(destDir, "out");
  let extracted = 0;

  for (const entry of zip.getEntries()) {
    if (entry.isDirectory || !entry.entryName.startsWith(prefix)) continue;
    const relativePath = entry.entryName.slice(prefix.length);
    const destPath = path.resolve(outRoot, relativePath);
    // Zip-slip guard: refuse entries whose path (e.g. via "..") would land
    // outside outRoot.
    if (destPath !== outRoot && !destPath.startsWith(outRoot + path.sep)) {
      throw new Error(
        `Refusing to extract entry outside the destination directory: ${entry.entryName}`
      );
    }
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, entry.getData());
    extracted++;
  }

  if (extracted === 0) {
    throw new Error(
      `No files found under ${prefix} in the downloaded .vsix - MathWorks may have changed the extension's layout.`
    );
  }
}

// Downloads and caches the compiled matlab-language-server from MathWorks'
// VS Code extension (a .vsix is just a zip; see extension/server/out/ inside
// it). Fetches the latest release by default - pass `version` (a release tag
// like "v1.3.13") to pin a specific one instead.
export async function ensureLanguageServer({
  version,
  env = process.env,
  fetchJsonFn = fetchJson,
  fetchBufferFn = fetchBuffer,
} = {}) {
  const resolvedVersion = await resolveVersion(version, fetchJsonFn);
  const cacheDir = getCacheDir(resolvedVersion, env);
  const entryPoint = path.join(cacheDir, "out", "index.js");

  if (fs.existsSync(entryPoint)) {
    return entryPoint;
  }

  console.error(
    `matlab-lsp-hook: downloading MATLAB language server ${resolvedVersion} from ` +
      `MathWorks' VS Code extension release (one-time, cached at ${cacheDir})...`
  );

  const release = await fetchJsonFn(
    `https://api.github.com/repos/${RELEASES_REPO}/releases/tags/${resolvedVersion}`
  );
  const asset = pickVsixAsset(release.assets);
  const vsixBuffer = await fetchBufferFn(asset.browser_download_url);

  // Extract into a sibling temp dir and swap it into place only once fully
  // extracted, so a cache-hit check on cacheDir/out/index.js can never see a
  // directory left behind by an interrupted or concurrent extraction.
  const parentDir = path.dirname(cacheDir);
  fs.mkdirSync(parentDir, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(parentDir, ".tmp-"));
  try {
    extractServerOut(vsixBuffer, tempDir);
    fs.rmSync(cacheDir, { recursive: true, force: true });
    fs.renameSync(tempDir, cacheDir);
  } catch (e) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    throw e;
  }

  return entryPoint;
}
