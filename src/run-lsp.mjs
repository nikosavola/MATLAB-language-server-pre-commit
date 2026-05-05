#!/usr/bin/env node

// Pre-commit hook wrapper for MATLAB Language Server
// Communicates with the MATLAB language server via LSP to provide
// diagnostics, formatting, and quick-fix checks on MATLAB files.

import { spawn } from "child_process";
import { createRequire } from "module";
import * as fs from "fs";
import * as path from "path";
import jsonrpc from "vscode-jsonrpc/node.js";
import protocol from "vscode-languageserver-protocol";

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

// Configuration constants
const DIAGNOSTICS_TIMEOUT_MS = 30000;
const DOCUMENT_PROCESSING_DELAY_MS = 1000;

// Parse command line arguments
function parseArgs() {
  const args = process.argv.slice(2);
  let mode = "diagnostics";
  const files = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--mode" && i + 1 < args.length) {
      mode = args[++i];
    } else if (!args[i].startsWith("-")) {
      files.push(args[i]);
    }
  }

  return { mode, files };
}

// Resolve the MATLAB language server binary path
function resolveServerBin() {
  try {
    const serverPkg = require.resolve("matlab-language-server/package.json");
    const serverDir = path.dirname(serverPkg);
    const pkg = JSON.parse(fs.readFileSync(serverPkg, "utf8"));
    const binField = pkg.bin;
    const binPath =
      typeof binField === "string"
        ? binField
        : binField["matlab-language-server"];
    if (!binPath) {
      throw new Error("Could not determine binary path from package.json bin field.");
    }
    return path.resolve(serverDir, binPath);
  } catch (e) {
    // Fallback: try to find it in node_modules/.bin
    const fallback = path.resolve(
      process.cwd(),
      "node_modules",
      ".bin",
      "matlab-language-server"
    );
    if (fs.existsSync(fallback)) return fallback;
    throw new Error(
      "Could not find matlab-language-server. Ensure it is installed."
    );
  }
}

// Start the language server process
function startServer(serverBin) {
  const serverProcess = spawn("node", [serverBin, "--stdio"], {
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

// Create LSP connection
function createConnection(serverProcess) {
  const reader = new StreamMessageReader(serverProcess.stdout);
  const writer = new StreamMessageWriter(serverProcess.stdin);
  return createProtocolConnection(reader, writer);
}

// Initialize the LSP connection
async function initializeConnection(connection) {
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

// Open a document and wait for diagnostics
function openDocumentAndGetDiagnostics(connection, filePath) {
  return new Promise((resolve, reject) => {
    const uri = `file://${path.resolve(filePath)}`;
    const content = fs.readFileSync(filePath, "utf8");
    const languageId = "matlab";
    const version = 1;

    let timeout;

    const handler = (params) => {
      if (params.uri === uri) {
        clearTimeout(timeout);
        connection.onNotification(
          PublishDiagnosticsNotification.type,
          () => {}
        );
        resolve(params.diagnostics);
      }
    };

    connection.onNotification(PublishDiagnosticsNotification.type, handler);

    connection.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: {
        uri,
        languageId,
        version,
        text: content,
      },
    });

    // Timeout after waiting for diagnostics
    timeout = setTimeout(() => {
      connection.onNotification(PublishDiagnosticsNotification.type, () => {});
      resolve([]);
    }, DIAGNOSTICS_TIMEOUT_MS);
  });
}

// Request formatting for a document
async function formatDocument(connection, filePath) {
  const uri = `file://${path.resolve(filePath)}`;
  const content = fs.readFileSync(filePath, "utf8");

  connection.sendNotification(DidOpenTextDocumentNotification.type, {
    textDocument: {
      uri,
      languageId: "matlab",
      version: 1,
      text: content,
    },
  });

  // Allow the server time to process the document before requesting formatting
  await new Promise((r) => setTimeout(r, DOCUMENT_PROCESSING_DELAY_MS));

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

// Request code actions (quick fixes) for a document
async function getQuickFixes(connection, filePath, diagnostics) {
  const uri = `file://${path.resolve(filePath)}`;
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

// Apply text edits to content
function applyTextEdits(content, edits) {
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

function getOffset(content, position) {
  const lines = content.split("\n");
  let offset = 0;
  for (let i = 0; i < position.line && i < lines.length; i++) {
    offset += lines[i].length + 1; // +1 for newline
  }
  offset += position.character;
  return offset;
}

// Format severity level
function severityToString(severity) {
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

// Main execution
async function main() {
  const { mode, files } = parseArgs();

  if (files.length === 0) {
    console.log("No files to check.");
    process.exit(0);
  }

  // Filter to only .m files
  const matlabFiles = files.filter(
    (f) => f.endsWith(".m") || f.endsWith(".mlx")
  );
  if (matlabFiles.length === 0) {
    process.exit(0);
  }

  let serverBin;
  try {
    serverBin = resolveServerBin();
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
          const diagnostics = await openDocumentAndGetDiagnostics(
            connection,
            file
          );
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
          const diagnostics = await openDocumentAndGetDiagnostics(
            connection,
            file
          );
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

  process.exit(exitCode);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
