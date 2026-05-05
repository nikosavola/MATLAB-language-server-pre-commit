import jsonrpc from "vscode-jsonrpc/node.js";
const { StreamMessageReader, StreamMessageWriter } = jsonrpc;

const reader = new StreamMessageReader(process.stdin);
const writer = new StreamMessageWriter(process.stdout);

reader.listen((message) => {
  if (message.method === "initialize") {
    writer.write({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        capabilities: {
          textDocumentSync: 1,
          documentFormattingProvider: true,
          codeActionProvider: true,
        },
      },
    });
  } else if (message.method === "textDocument/didOpen") {
    const uri = message.params.textDocument.uri;
    const diagnostics = [];
    
    if (uri.includes("error.m")) {
      diagnostics.push({
        range: {
          start: { line: 0, character: 12 },
          end: { line: 0, character: 13 },
        },
        severity: 1,
        message: "Syntax error",
      });
    }

    writer.write({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: {
        uri,
        diagnostics,
      },
    });
  } else if (message.method === "textDocument/formatting") {
    const uri = message.params.textDocument.uri;
    const edits = [];
    if (uri.includes("format.m")) {
      edits.push({
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 6 },
        },
        newText: "    y = x + 1;",
      });
    }
    writer.write({
      jsonrpc: "2.0",
      id: message.id,
      result: edits,
    });
  } else if (message.method === "shutdown") {
    writer.write({
      jsonrpc: "2.0",
      id: message.id,
      result: null,
    });
  } else if (message.method === "exit") {
    process.exit(0);
  }
});
