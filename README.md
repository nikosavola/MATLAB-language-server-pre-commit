# MATLAB-language-server-pre-commit

[prek](https://github.com/j178/prek) (or [pre-commit](https://pre-commit.com/)) hooks for running [MATLAB language server](https://github.com/mathworks/MATLAB-language-server) LSP diagnostics, formatting, and quick-fix checks on MATLAB files.

## Requirements

- Node.js (>= 16)
- MATLAB (>= R2021b) installed and available on `PATH`

## Hooks

| Hook ID              | Description                                              |
|----------------------|----------------------------------------------------------|
| `matlab-diagnostics` | Run LSP diagnostics (errors, warnings) on MATLAB files   |
| `matlab-format`      | Format MATLAB files using the language server formatter   |
| `matlab-quickfix`    | Report available quick fixes for MATLAB files            |

## Usage

Using `prek` (recommended) or `pre-commit`, add the following to your `.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/nikosavola/MATLAB-language-server-pre-commit
    rev: main  # or a specific tag/commit
    hooks:
      - id: matlab-diagnostics
      - id: matlab-format
      - id: matlab-quickfix
```

### Selecting MATLAB LSP Version

You can select the version of the MATLAB language server in two ways:

#### 1. As a Node Dependency (Recommended)

If you have `matlab-language-server` installed in your project's `node_modules`, the hook will automatically detect and use it. This allows you to manage the LSP version directly in your `package.json`.

```bash
npm install --save-dev matlab-language-server@latest
```

#### 2. Using Hook Arguments

You can specify a custom path to the language server binary using the `--server-path` argument:

```yaml
    hooks:
      - id: matlab-diagnostics
        args: [--server-path, ./path/to/matlab-language-server]
```

#### 3. Using `additional_dependencies`

Alternatively, you can use `pre-commit`'s built-in mechanism to install a specific version in the hook's environment:

```yaml
    hooks:
      - id: matlab-diagnostics
        additional_dependencies: ['matlab-language-server@1.3.11']
```

### Hook Details

#### `matlab-diagnostics`

Runs the MATLAB language server's diagnostic analysis on staged `.m` and `.mlx` files.
Reports errors and warnings with file, line, and column information.
Fails if any diagnostics are reported.

#### `matlab-format`

Formats staged MATLAB files using the language server's document formatting.
Modifies files in-place if formatting changes are needed (the commit will then fail so you can review and re-stage the changes).

#### `matlab-quickfix`

Checks if there are available quick fixes (code actions) for any diagnostics found in the MATLAB files.
Reports available fixes without applying them. Fails if quick fixes are available (indicating code can be improved).

## Development and Testing

This project includes a unit test suite using [vitest](https://vitest.dev/). Tests use mocks to verify the hook logic and LSP interactions without requiring a full MATLAB installation.

```bash
npm install
npm test
```

## How It Works

This hook communicates with the MATLAB language server via the Language Server Protocol (LSP) over stdio. It:

1. Starts the MATLAB language server as a subprocess
2. Initializes an LSP session
3. Opens each staged MATLAB file as a text document
4. Requests diagnostics, formatting, or code actions depending on the hook
5. Reports results and exits with a non-zero code if issues are found

## Environment Variables

- `DEBUG=1` — Show language server stderr output for troubleshooting

## License

MIT
