![sharpen-me](docs/assets/sharpen-me-title.png)

# sharpen-me

Eight skills for clarifying requests, reviewing changes, and refining code and documents in Codex and Claude Code.

[![Verify](https://github.com/soom-kang/sharpen-me/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/soom-kang/sharpen-me/actions/workflows/verify.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[한국어](docs/README.ko.md) · [Usage](docs/usage.md) · [GitHub Releases](https://github.com/soom-kang/sharpen-me/releases)

The first stable release, **v1.0.0**, adds targeted rechecks to `sharpen-review` and `sharpen-cold-review`. Ask either skill to revisit specific findings and it reports which are resolved, which remain open, and which need more evidence. The focused evaluator checks the budget before a pilot starts and records which skills it observed. [Release notes](https://github.com/soom-kang/sharpen-me/releases/tag/v1.0.0)

## Install globally

Use Node.js 24.20.0 or later and Git, then run in your terminal.

```bash
npx skills add soom-kang/sharpen-me \
  --global --skill '*' --agent codex claude-code
```

This installs all eight skills from the default branch (`main`). If you installed a beta tag, save any local edits and run the same command once to switch to version-free updates.

See [Usage](docs/usage.md) for skill selection, invocation examples, updates, and removal.

## Evaluation limits

The v1.0.0 review instructions have no completed model evaluation. The beta.2 candidate passed 24 focused slots. The later beta.7 evaluation recorded 21 PASS and 11 UNCLEAR on different sources. The full 576-call evaluation gate remains unmet.

[Results and limits](docs/evaluation.md) · [Design](docs/design.md) · [Maintenance](docs/maintenance.md) · [QA report (Korean, 2026-10-12)](docs/qa-2026-10-12.md)

MIT. [License](LICENSE).
