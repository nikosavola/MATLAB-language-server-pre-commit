# MATLAB-language-server-pre-commit

[![Test](https://github.com/nikosavola/MATLAB-language-server-pre-commit/actions/workflows/test.yml/badge.svg)](https://github.com/nikosavola/MATLAB-language-server-pre-commit/actions/workflows/test.yml)
[![Quality gate status](https://sonarcloud.io/api/project_badges/measure?project=nikosavola_MATLAB-language-server-pre-commit&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=nikosavola_MATLAB-language-server-pre-commit)
[![GitHub release](https://img.shields.io/github/v/release/nikosavola/MATLAB-language-server-pre-commit)](https://github.com/nikosavola/MATLAB-language-server-pre-commit/releases)
[![pre-commit](https://img.shields.io/badge/pre--commit-enabled-brightgreen?logo=pre-commit&logoColor=white)](https://github.com/pre-commit/pre-commit)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

[prek](https://github.com/j178/prek) (or [pre-commit](https://pre-commit.com/)) hooks for running [MATLAB language server](https://github.com/mathworks/MATLAB-language-server) LSP diagnostics, formatting, and quick-fix checks on MATLAB files.

## Requirements

- Node.js (>= 16)
- MATLAB (>= R2021b) installed and available on `PATH`

## Hooks

| Hook ID              | Description                                              |
|----------------------|----------------------------------------------------------|
| `matlab-diagnostics` | Run LSP diagnostics (errors, warnings) on MATLAB files   |
| `matlab-format`      | Format MATLAB files using the language server formatter  |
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

**No setup needed by default.** MathWorks ships `matlab-language-server` from source only, with no compiled output on npm or in git, so the hook can't just install and run it. Instead, on first use it downloads the compiled server from the latest release of MathWorks' [VS Code extension](https://github.com/mathworks/MATLAB-extension-for-vscode) (a `.vsix` is just a zip; the server lives at `extension/server/out/` inside it) and caches it under `$XDG_CACHE_HOME/matlab-lsp-hook` (or `~/.cache/matlab-lsp-hook`) for reuse. This only happens on a cache miss - once a version is cached, later runs are fully offline.

To pin a specific extension release instead of always tracking latest, set `MATLAB_LSP_SERVER_VERSION` or pass `--server-version`:

```yaml
    hooks:
      - id: matlab-diagnostics
        args: [--server-version, v1.3.13]
```

To bypass the download entirely and use your own build, pass `--server-path`:

```yaml
    hooks:
      - id: matlab-diagnostics
        args: [--server-path, ./path/to/matlab-language-server]
```

**`matlab-language-server` is not published on the npm registry** - the name there is an unrelated squatted/security-holding stub package. `npm install matlab-language-server` or an `additional_dependencies: ['matlab-language-server@...']` entry will silently install that stub, not MathWorks' language server, and the hook will fail to find a usable binary regardless of the auto-download above (which never touches the npm registry).

Because of that name squat, GitHub's Dependabot flags this repo's `matlab-language-server` entry in `package-lock.json` against [GHSA-fg9m-g5cw-rmmg](https://github.com/advisories/GHSA-fg9m-g5cw-rmmg), a malware advisory for the npm-registry package of the same name. It's a false match: Dependabot alerts key on package name, not on where the package actually resolved from. This repo's lockfile entry resolves to `git+ssh://git@github.com/mathworks/MATLAB-language-server.git`, never the npm registry, so the advisory doesn't apply here.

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

## Running in GitHub Actions CI

The hooks in this repo work by launching the MATLAB language server, which starts its own MATLAB process outside of MATLAB's usual `-batch` invocation. MathWorks' free public-project licensing for GitHub Actions (via `matlab-actions/setup-matlab`) is scoped to a proprietary binary bundled inside the official `matlab-actions/run-command`, `run-build`, and `run-tests` actions - not to the MATLAB installation itself. So a public repo's free CI license does not extend to `prek run` / `pre-commit run` invoking these hooks, no matter how they're wired up, since that runs the language server's own separate MATLAB process outside those actions.

To enforce linting in CI on a public repo without a MATLAB Network License Manager or a batch licensing token, run MATLAB's `codeIssues` directly through `matlab-actions/run-command` instead. This repo publishes a composite action that wraps the `matlab/lintFiles.m` helper, so no separate checkout of this repo is needed:

```yaml
- uses: matlab-actions/setup-matlab@v3
- uses: nikosavola/MATLAB-language-server-pre-commit@v0.1.1
```

Notes:

- Requires MATLAB **R2022b or later** (`codeIssues`), a higher floor than the R2021b required for the local hooks.
- This covers `matlab-diagnostics` and `matlab-quickfix` (both derived from Code Analyzer issues). There's no CI equivalent for `matlab-format` - MATLAB's document formatter is only exposed through the language server, not as a batch-callable function.
- If you do have an NLM server or a batch licensing token reachable from your runner, the local hooks work in CI unchanged: `matlab-language-server` already honors `MLM_LICENSE_FILE`, and MATLAB itself resolves a license normally, the same as on a developer's machine.

## Development and Testing

This project includes a unit test suite using [vitest](https://vitest.dev/). Most tests use mocks to verify the hook logic and LSP interactions without requiring a full MATLAB installation.

```bash
npm install
npm test
```

To also generate a coverage report (text summary, HTML in `coverage/`, and a Cobertura XML for CI):

```bash
npm run coverage
```

Coverage numbers only reflect code that runs in-process during tests (the pure helper functions,
tested directly in `tests/unit.test.js`). Most of this hook's logic runs by spawning `node
src/run-lsp.mjs` as a subprocess against a mock or real language server (`tests/hook.test.js`,
`tests/integration.test.js`, `tests/real-matlab.test.js`), which V8's coverage collection can't see
into - that logic is still tested, just not reflected in the coverage percentage.

`tests/real-matlab.test.js` additionally requires a real MATLAB and a real, built
`matlab-language-server` and is skipped otherwise (which is the case in CI) - see that file's
header comment for how to set that up.

## How It Works

This hook communicates with the MATLAB language server via the Language Server Protocol (LSP) over stdio:

```mermaid
sequenceDiagram
    participant PC as prek / pre-commit
    participant Hook as run-lsp.mjs
    participant Server as matlab-language-server
    participant MATLAB

    PC->>Hook: staged .m / .mlx files
    Hook->>Server: spawn (--stdio)
    Hook->>Server: initialize
    Server->>MATLAB: start
    Server-->>Hook: initialized

    loop each staged file
        Hook->>Server: textDocument/didOpen
        Server->>MATLAB: analyze
        MATLAB-->>Server: diagnostics
        Server-->>Hook: publishDiagnostics

        alt mode: diagnostics
            Hook->>Hook: report errors/warnings
        else mode: format
            Hook->>Server: textDocument/formatting
            Server-->>Hook: edits
            Hook->>Hook: rewrite file in place
        else mode: quickfix
            Hook->>Server: textDocument/codeAction
            Server-->>Hook: quick fixes
        end
    end

    Hook->>Server: shutdown / exit
    Hook-->>PC: exit code (0 clean, 1 issues found)
```

## Environment Variables

- `DEBUG=1` - Show language server stderr output for troubleshooting

## Versioning

This project follows [ZeroVer](https://0ver.org/): versions stay below 1.0.0, and any `0.x` release
may include breaking changes. Pin to a specific tag or commit rather than `main` if you need
stability.

## License

MIT
