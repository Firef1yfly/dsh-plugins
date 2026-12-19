/**
 * Host half of the LLM probe bundle.
 *
 * The settings page probes models ONE BY ONE so a slow/stuck model only
 * affects its own result. Commands:
 *   /llm-probe            -> list all provider models (no network calls)
 *   /llm-probe one <p> <m> -> probe a single model, return one structured row
 *   /llm-probe text       -> legacy full text report (all models)
 */
const inject = ['commands', 'llm'];

const TIMEOUT_MS = 15000;
const PING = 'ping';

function apply(ctx) {
  ctx.commands.register({
    name: 'llm-probe',
    description:
      'Probe LLM model latency one by one. No args: list models; "one <provider> <model>": probe a single model; "text": full text report.',
    async handler(invocation) {
      const raw =
        typeof invocation?.rawInput === 'string' ? invocation.rawInput.trim() : '';
      const args = raw.length > 0 ? raw.split(/\s+/) : [];
      const action = args[0] ?? 'list';

      if (action === 'one') {
        const provider = args[1];
        const model = args.slice(2).join(' ');
        if (!provider || !model) {
          return {
            kind: 'error',
            text: 'usage: /llm-probe one <provider> <model>',
          };
        }
        const row = await probeOne(ctx.llm, provider, model);
        return { kind: 'success', text: JSON.stringify({ row }) };
      }

      if (action === 'text') {
        const models = await listModels(ctx.llm);
        const lines = [];
        for (const m of models) {
          if (!m.model) {
            lines.push(`${m.provider}: listModels failed — ${m.listError}`);
            continue;
          }
          lines.push(formatRow(await probeOne(ctx.llm, m.provider, m.model)));
        }
        return {
          kind: 'success',
          text: lines.join('\n') || 'no providers/models registered',
        };
      }

      // default: list models without probing
      const models = await listModels(ctx.llm);
      return {
        kind: 'success',
        text: JSON.stringify({ models, timeoutMs: TIMEOUT_MS }),
      };
    },
  });
}

async function listModels(llm) {
  const providers = llm.listProviders();
  const out = [];
  for (const p of providers) {
    try {
      const models = await llm.listModels(p.id);
      for (const m of models) {
        out.push({
          provider: p.id,
          providerName: p.name ?? p.id,
          model: m.id,
        });
      }
    } catch (e) {
      out.push({
        provider: p.id,
        providerName: p.name ?? p.id,
        model: '',
        listError: e?.message ?? String(e),
      });
    }
  }
  return out;
}

async function probeOne(llm, provider, model) {
  const controller = new AbortController();
  const deadline = setTimeout(
    () => controller.abort(new Error(`timeout after ${TIMEOUT_MS} ms`)),
    TIMEOUT_MS,
  );
  const t0 = Date.now();
  const testedAt = new Date().toISOString();
  let firstTokenMs = null;
  let outputChars = 0;
  try {
    const call = await llm.prepareCall(
      { provider, model, maxTokens: 16 },
      controller.signal,
    );
    const messages = [{ role: 'user', content: [{ type: 'text', text: PING }] }];
    const options = Object.freeze({
      ...call.config,
      messages,
      signal: controller.signal,
    });
    for await (const chunk of call.stream(options)) {
      if (controller.signal.aborted) break;
      if (
        (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') &&
        firstTokenMs === null
      ) {
        firstTokenMs = Date.now() - t0;
      }
      if (chunk.type === 'text-delta') outputChars += chunk.text.length;
      if (chunk.type === 'finish') {
        if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
          throw new Error(chunk.reason.failure?.message ?? chunk.reason.kind);
        }
        break;
      }
    }
    return {
      provider,
      model,
      testedAt,
      ok: true,
      firstTokenMs,
      totalMs: Date.now() - t0,
      chars: outputChars,
      error: null,
    };
  } catch (e) {
    const timeout = controller.signal.aborted && !(e instanceof Error && e.message);
    return {
      provider,
      model,
      testedAt,
      ok: false,
      firstTokenMs: null,
      totalMs: Date.now() - t0,
      chars: 0,
      error: timeout ? `timeout after ${TIMEOUT_MS} ms` : e?.message ?? String(e),
    };
  } finally {
    clearTimeout(deadline);
    controller.abort();
  }
}

function formatRow(r) {
  if (!r.ok) {
    return `${r.provider}/${r.model}: FAIL after ${r.totalMs} ms — ${r.error}`;
  }
  const ttft = r.firstTokenMs === null ? '—' : String(r.firstTokenMs);
  return `${r.provider}/${r.model}: ok · first token ${ttft} ms · total ${r.totalMs} ms · ${r.chars} chars`;
}

export default {
  name: 'dsh-llm-probe',
  inject,
  apply,
};
