# LLM latency probe

Adds an **LLM Probe** page to the Settings sidebar and a `/llm-probe` slash command.

Models are tested **in parallel**: all model probes are launched at once, each
with its own timeout, so a stuck model only fails itself and does not block the
others. Results are shown as a colored indicator right after each model name:

- 🟢 green — ok
- 🔴 red — fail
- 🟠 amber (pulsing) — testing
- ⚪ grey — not tested

Hover the indicator to see first-token latency, total time and timestamp.
Results persist across page reloads (browser local storage); use **Clear** to reset.

In the page:

- **Test all (parallel)** probes every model of every registered provider at once.
- Each model row also has a **Test** button for a single run.

Commands:

- `/llm-probe` — list all provider models without probing.
- `/llm-probe one <provider> <model>` — probe a single model, return one structured row.
- `/llm-probe text` — legacy full text report (all models, sequential).

Notes:

- Each model has a 15 second host timeout plus a 20 second client-side guard.
- Errors (invalid key, unreachable endpoint, rate limit) are reported per model.
- Costs a small number of tokens per model tested.
- A session must be open before running a probe.
