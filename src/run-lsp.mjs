#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import jsonrpc from "vscode-jsonrpc/node";
import protocol from "vscode-languageserver-protocol";
import { ensureLanguageServer } from "./fetchLanguageServer.mjs";

const {
  StreamMessageReader,
  StreamMessageWriter,
} = jsonrpc;

const {
  createProtocolConnection,
  InitializeRequest,
  InitializedNotification,
  DidOpenTextDocumentNotification,
  DidCloseTextDocumentNotification,
  DocumentFormattingRequest,
  CodeActionRequest,
  ShutdownRequest,
  ExitNotification,
  PublishDiagnosticsNotification,
} = protocol;

const require = createRequire(import.meta.url);

// Compares realpaths: process.argv[1] may be a symlink (e.g. npm's bin shim).
function isMainModule() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

export const DIAGNOSTICS_TIMEOUT_MS = 60000;
// Real MATLAB can publish empty diagnostics ~5s before the real result.
export const DIAGNOSTICS_DEBOUNCE_MS = 8000;

export function parseArgs(argv = process.argv) {
  const args = argv.slice(2);
  let mode = "diagnostics";
  let serverPath = null;
  let serverVersion = null;
  const files = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--mode" && i + 1 < args.length) {
      mode = args[++i];
    } else if (args[i] === "--server-path" && i + 1 < args.length) {
      serverPath = args[++i];
    } else if (args[i] === "--server-version" && i + 1 < args.length) {
      serverVersion = args[++i];
    } else if (!args[i].startsWith("-")) {
      files.push(args[i]);
    }
  }

  return { mode, files, serverPath, serverVersion };
}

export async function resolveServerBin(
  customPath,
  cwd = process.cwd(),
  serverVersion = process.env.MATLAB_LSP_SERVER_VERSION || null
) {
  if (customPath) {
    const resolvedPath = path.resolve(customPath);
    if (fs.existsSync(resolvedPath)) {
      return resolvedPath;
    }
    throw new Error(`Provided server path does not exist: ${resolvedPath}`);
  }

  // Priority 1: the consuming project's own node_modules
  const projectLocalBin = path.resolve(
    cwd,
    "node_modules",
    ".bin",
    "matlab-language-server"
  );
  if (fs.existsSync(projectLocalBin)) {
    return projectLocalBin;
  }

  // Priority 2: this hook's own matlab-language-server dependency
  try {
    const serverPkg = require.resolve("matlab-language-server/package.json");
    const serverDir = path.dirname(serverPkg);
    const pkg = JSON.parse(fs.readFileSync(serverPkg, "utf8"));
    const binField = pkg.bin;
    const binPath =
      typeof binField === "string"
        ? binField
        : binField["matlab-language-server"];
    if (binPath) {
      const resolvedBinPath = path.resolve(serverDir, binPath);
      // Only resolves once something has actually built this from source.
      if (fs.existsSync(resolvedBinPath)) {
        return resolvedBinPath;
      }
    }
  } catch (e) {
    // Falls through to the next priority; only surfaced in debug mode.
    if (process.env.DEBUG) console.error("require.resolve fallback:", e);
  }

  // Priority 3: node_modules/matlab-language-server/bin directly
  const fallback = path.resolve(
    cwd,
    "node_modules",
    "matlab-language-server",
    "bin",
    "matlab-language-server"
  );
  if (fs.existsSync(fallback)) return fallback;

  // Priority 4: download the compiled server from MathWorks' VS Code
  // extension release and cache it. Its dependency ships raw TypeScript (no
  // compiled output on npm or in git), so this is the only way to get a
  // working server without building from source.
  try {
    return await ensureLanguageServer({ version: serverVersion });
  } catch (e) {
    throw new Error(
      `Could not find or download a built matlab-language-server: ${e?.message ?? String(e)}\n` +
        "Pass an already-built server path via --server-path if you'd rather not rely on the download."
    );
  }
}

export function startServer(serverBin) {
  const isJs = serverBin.endsWith(".js") || serverBin.endsWith(".mjs");
  const spawnCmd = isJs ? "node" : serverBin;
  const spawnArgs = isJs ? [serverBin, "--stdio"] : ["--stdio"];

  const serverProcess = spawn(spawnCmd, spawnArgs, {
    stdio: ["pipe", "pipe", "pipe"],
  });

  serverProcess.stderr.on("data", (data) => {
    // Suppress server stderr unless in debug mode
    if (process.env.DEBUG) {
      process.stderr.write(`[server stderr] ${data}`);
    }
  });

  return serverProcess;
}

export function createConnection(serverProcess) {
  const reader = new StreamMessageReader(serverProcess.stdout);
  const writer = new StreamMessageWriter(serverProcess.stdin);
  return createProtocolConnection(reader, writer);
}

export async function initializeConnection(connection) {
  const initResult = await connection.sendRequest(InitializeRequest.type, {
    processId: process.pid,
    capabilities: {
      textDocument: {
        publishDiagnostics: {
          relatedInformation: true,
        },
        formatting: {
          dynamicRegistration: false,
        },
        codeAction: {
          dynamicRegistration: false,
          codeActionLiteralSupport: {
            codeActionKind: {
              valueSet: ["quickfix"],
            },
          },
        },
      },
    },
    rootUri: `file://${process.cwd()}`,
    workspaceFolders: [
      {
        uri: `file://${process.cwd()}`,
        name: path.basename(process.cwd()),
      },
    ],
  });

  connection.sendNotification(InitializedNotification.type, {});
  return initResult;
}

// Sends didOpen and resolves once diagnostics stop changing, since real
// MATLAB publishes empty diagnostics before the real ones. Also doubles as
// the "document ready" signal formatting/code actions need.
function openDocumentAndWaitUntilReady(connection, uri, content) {
  return new Promise((resolve, reject) => {
    let debounceTimer;
    let hardTimeout;
    let latestDiagnostics = [];
    let settled = false;

    const stopListening = () => {
      connection.onNotification(PublishDiagnosticsNotification.type, () => {});
    };

    const finish = (diagnostics) => {
      if (settled) return;
      settled = true;
      clearTimeout(debounceTimer);
      clearTimeout(hardTimeout);
      stopListening();
      resolve(diagnostics);
    };

    const fail = () => {
      if (settled) return;
      settled = true;
      clearTimeout(debounceTimer);
      clearTimeout(hardTimeout);
      stopListening();
      reject(
        new Error(
          `Timed out after ${DIAGNOSTICS_TIMEOUT_MS}ms waiting for ${uri} to be ready`
        )
      );
    };

    const handler = (params) => {
      if (params.uri === uri) {
        latestDiagnostics = params.diagnostics;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(
          () => finish(latestDiagnostics),
          DIAGNOSTICS_DEBOUNCE_MS
        );
      }
    };

    connection.onNotification(PublishDiagnosticsNotification.type, handler);

    connection.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: {
        uri,
        languageId: "matlab",
        version: 1,
        text: content,
      },
    });

    // Fail loudly rather than silently reporting "no issues" on timeout.
    hardTimeout = setTimeout(fail, DIAGNOSTICS_TIMEOUT_MS);
  });
}

export function openDocumentAndGetDiagnostics(connection, filePath) {
  const uri = pathToFileURL(path.resolve(filePath)).href;
  const content = fs.readFileSync(filePath, "utf8");
  return openDocumentAndWaitUntilReady(connection, uri, content);
}

export async function formatDocument(connection, filePath) {
  const uri = pathToFileURL(path.resolve(filePath)).href;
  const content = fs.readFileSync(filePath, "utf8");

  await openDocumentAndWaitUntilReady(connection, uri, content);

  const edits = await connection.sendRequest(DocumentFormattingRequest.type, {
    textDocument: { uri },
    options: {
      tabSize: 4,
      insertSpaces: true,
    },
  });

  connection.sendNotification(DidCloseTextDocumentNotification.type, {
    textDocument: { uri },
  });

  return edits || [];
}

export async function getQuickFixes(connection, filePath, diagnostics) {
  const uri = pathToFileURL(path.resolve(filePath)).href;
  const content = fs.readFileSync(filePath, "utf8");
  const lines = content.split("\n");

  if (!diagnostics || diagnostics.length === 0) {
    return [];
  }

  const codeActions = await connection.sendRequest(CodeActionRequest.type, {
    textDocument: { uri },
    range: {
      start: { line: 0, character: 0 },
      end: { line: lines.length - 1, character: lines[lines.length - 1].length },
    },
    context: {
      diagnostics,
    },
  });

  return codeActions || [];
}

export function applyTextEdits(content, edits) {
  if (!edits || edits.length === 0) return content;

  // Sort edits in reverse order to apply from bottom to top
  const sortedEdits = [...edits].sort((a, b) => {
    if (b.range.start.line !== a.range.start.line) {
      return b.range.start.line - a.range.start.line;
    }
    return b.range.start.character - a.range.start.character;
  });

  let result = content;
  for (const edit of sortedEdits) {
    const startOffset = getOffset(result, edit.range.start);
    const endOffset = getOffset(result, edit.range.end);
    result = result.substring(0, startOffset) + edit.newText + result.substring(endOffset);
  }

  return result;
}

export function getOffset(content, position) {
  const lines = content.split("\n");
  let offset = 0;
  for (let i = 0; i < position.line && i < lines.length; i++) {
    offset += lines[i].length + 1; // +1 for newline
  }
  offset += position.character;
  return offset;
}

export function severityToString(severity) {
  switch (severity) {
    case 1:
      return "Error";
    case 2:
      return "Warning";
    case 3:
      return "Information";
    case 4:
      return "Hint";
    default:
      return "Unknown";
  }
}

export async function main() {
  const { mode, files, serverPath, serverVersion } = parseArgs();

  if (files.length === 0) {
    console.log("No files to check.");
    process.exit(0);
  }

  const matlabFiles = files.filter(
    (f) => f.endsWith(".m") || f.endsWith(".mlx")
  );
  if (matlabFiles.length === 0) {
    process.exit(0);
  }

  let serverBin;
  try {
    serverBin = await resolveServerBin(
      serverPath,
      process.cwd(),
      serverVersion || process.env.MATLAB_LSP_SERVER_VERSION || null
    );
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }

  const serverProcess = startServer(serverBin);
  const connection = createConnection(serverProcess);

  connection.listen();

  let exitCode = 0;

  try {
    await initializeConnection(connection);

    switch (mode) {
      case "diagnostics": {
        for (const file of matlabFiles) {
          let diagnostics;
          try {
            diagnostics = await openDocumentAndGetDiagnostics(connection, file);
          } catch (e) {
            exitCode = 1;
            console.error(`${file}: ${e.message}`);
            continue;
          }
          if (diagnostics.length > 0) {
            exitCode = 1;
            for (const diag of diagnostics) {
              const severity = severityToString(diag.severity);
              const line = diag.range.start.line + 1;
              const col = diag.range.start.character + 1;
              console.log(
                `${file}:${line}:${col}: ${severity}: ${diag.message}`
              );
            }
          }
        }
        break;
      }

      case "format": {
        for (const file of matlabFiles) {
          const edits = await formatDocument(connection, file);
          if (edits.length > 0) {
            const content = fs.readFileSync(file, "utf8");
            const formatted = applyTextEdits(content, edits);
            if (formatted !== content) {
              fs.writeFileSync(file, formatted, "utf8");
              console.log(`${file}: reformatted`);
              exitCode = 1;
            }
          }
        }
        break;
      }

      case "quickfix": {
        for (const file of matlabFiles) {
          let diagnostics;
          try {
            diagnostics = await openDocumentAndGetDiagnostics(connection, file);
          } catch (e) {
            exitCode = 1;
            console.error(`${file}: ${e.message}`);
            continue;
          }
          if (diagnostics.length > 0) {
            const actions = await getQuickFixes(connection, file, diagnostics);
            if (actions.length > 0) {
              exitCode = 1;
              console.log(
                `${file}: ${actions.length} quick fix(es) available:`
              );
              for (const action of actions) {
                console.log(`  - ${action.title}`);
              }
            }
          }
        }
        break;
      }

      default:
        console.error(`Unknown mode: ${mode}`);
        exitCode = 1;
    }
  } catch (e) {
    console.error(`Error communicating with MATLAB language server: ${e.message}`);
    exitCode = 1;
  } finally {
    try {
      await connection.sendRequest(ShutdownRequest.type);
      connection.sendNotification(ExitNotification.type);
    } catch {
      // Server may have already exited
    }
    serverProcess.kill();
  }

  if (isMainModule()) {
    process.exit(exitCode);
  }
  return exitCode;
}

if (isMainModule()) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
