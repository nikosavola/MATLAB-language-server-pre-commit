import jsonrpc from "vscode-jsonrpc/node.js";
const { StreamMessageReader, StreamMessageWriter } = jsonrpc;
const reader = new StreamMessageReader(process.stdin);
const writer = new StreamMessageWriter(process.stdout);
reader.listen((message) => {
  if (message.method === "initialize") {
    writer.write({ jsonrpc: "2.0", id: message.id, result: { capabilities: { textDocumentSync: 1, documentFormattingProvider: true } } });
  } else if (message.method === "textDocument/didOpen") {
    const uri = message.params.textDocument.uri;
    const diagnostics = uri.includes("error.m") ? [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 1, message: "Mock Error" }] : [];
    writer.write({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri, diagnostics } });
  } else if (message.method === "shutdown") {
    writer.write({ jsonrpc: "2.0", id: message.id, result: null });
  } else if (message.method === "exit") {
    process.exit(0);
  }
});