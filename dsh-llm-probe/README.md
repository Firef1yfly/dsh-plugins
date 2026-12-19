# DSH LLM Probe

A [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness) plugin that probes the latency and availability of every registered LLM model.

## Features

- Adds an **LLM Probe** page to the Settings sidebar.
- Tests all models **in parallel**, each with its own timeout, so a stuck model does not block the others.
- Shows a compact colored indicator next to each model name: 🟢 ok / 🔴 fail / 🟠 testing / ⚪ not tested. Hover for latency and timestamp.
- Results persist across page reloads (browser local storage); can be cleared with one click.
- Single-model **Test** buttons and a full **Test all (parallel)** run.

## Commands

- `/llm-probe` — list all provider models without probing.
- `/llm-probe one <provider> <model>` — probe a single model.
- `/llm-probe text` — full sequential text report.

## Install

Install this bundle from the DSH Plugins panel (install the repository URL), or copy it into a profile's `node_modules` and add an `insert` row in `cordis.patch.yml`.

See [docs/DETAIL.md](docs/DETAIL.md) for details.

## License

MIT
