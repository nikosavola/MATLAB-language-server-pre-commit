# MATLAB-language-server-pre-commit

[Pre-commit](https://pre-commit.com/) hooks for running [MATLAB language server](https://github.com/mathworks/MATLAB-language-server) LSP diagnostics, formatting, and quick-fix checks on MATLAB files.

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

Add the following to your `.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/nikosavola/MATLAB-language-server-pre-commit
    rev: main  # or a specific tag/commit
    hooks:
      - id: matlab-diagnostics
      - id: matlab-format
      - id: matlab-quickfix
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
