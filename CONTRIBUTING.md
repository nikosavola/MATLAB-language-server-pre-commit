# Contributing

Inside the project directory, you may run the following commands.

## Development Setup

```bash
npm install
```

## Running tests

```bash
npm test
```

Some tests additionally require a real MATLAB installation and a built `matlab-language-server`, and are skipped
otherwise (see `tests/real-matlab.test.js` for how to set that up).

## Running tests with coverage

```bash
npm run coverage
```

## AI Usage Policy

The use of AI tools to accelerate your development workflow, whether for prototyping, writing tests, or improving
documentation, is **encouraged**.

However, as a contributor, you remain **fully responsible** for the code and content you submit. Please ensure the
following:

1. **No "AI Slop"**: Do not submit unreviewed, low-quality, or redundant AI-generated content.
1. **Verify & Test**: All AI-generated code must be reviewed, tested, and verified to work as intended.
1. **Maintainability**: The content must be clear, idiomatic, and maintainable by a human.
