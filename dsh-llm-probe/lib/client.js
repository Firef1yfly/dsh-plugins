window.__ModuleLoader__.load({
  id: 'dsh-llm-probe',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const SECTION_ID = 'dsh-llm-probe';
    const SECTION_ORDER = 25;
    const STORE_KEY = 'dsh-llm-probe-results-v1';

    const CSS = `
.llmprobe_page{color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:12px;max-width:860px;padding:4px 0}
.llmprobe_title{font-size:16px;font-weight:600;margin:0}
.llmprobe_subtitle{color:var(--dsw-alias-label-caption);font-size:12px;line-height:1.6;margin:0}
.llmprobe_card{background:color-mix(in srgb,currentColor 3%,transparent);border:1px solid var(--dsw-alias-border-l3);border-radius:10px;display:flex;flex-direction:column;gap:8px;padding:12px}
.llmprobe_bar{align-items:center;display:flex;gap:10px;justify-content:space-between;flex-wrap:wrap}
.llmprobe_btn{background:var(--dsw-alias-accent-bg, color-mix(in srgb,#60a5fa 20%,transparent));border:1px solid var(--dsw-alias-border-l3);border-radius:6px;color:inherit;cursor:pointer;font-size:13px;padding:5px 14px}
.llmprobe_btn:disabled{cursor:wait;opacity:.6}
.llmprobe_btn_ghost{background:transparent}
.llmprobe_meta{color:var(--dsw-alias-label-caption);font-size:12px}
.llmprobe_err{color:#f43f5e;font-size:12px;line-height:1.5;margin:0;white-space:pre-wrap}
.llmprobe_empty{color:var(--dsw-alias-label-caption);font-size:13px;padding:8px 0}
.llmprobe_row{align-items:center;display:flex;gap:8px;padding:3px 0}
.llmprobe_model{font-family:ui-monospace,monospace;font-size:12px;word-break:break-all}
.llmprobe_dot{border-radius:50%;display:inline-block;flex:none;height:9px;width:9px}
.llmprobe_dot_ok{background:#34d399;box-shadow:0 0 0 3px color-mix(in srgb,#34d399 18%,transparent)}
.llmprobe_dot_fail{background:#f43f5e;box-shadow:0 0 0 3px color-mix(in srgb,#f43f5e 18%,transparent)}
.llmprobe_dot_test{background:#f59e0b;box-shadow:0 0 0 3px color-mix(in srgb,#f59e0b 18%,transparent);animation:llmprobePulse 1s ease-in-out infinite}
.llmprobe_dot_none{background:var(--dsw-alias-border-l3)}
@keyframes llmprobePulse{0%,100%{opacity:1}50%{opacity:.35}}
.llmprobe_detail{color:var(--dsw-alias-label-caption);font-size:11px;font-family:ui-monospace,monospace;white-space:nowrap}
.llmprobe_spacer{flex:1}
`;

    let commands = null;
    let cssInjected = false;

    function ensureCss() {
      if (cssInjected) return;
      cssInjected = true;
      const tag = document.createElement('style');
      tag.dataset.llmProbeCss = 'true';
      tag.textContent = CSS;
      document.head.appendChild(tag);
    }

    function keyOf(m) {
      return `${m.provider}|${m.model}`;
    }

    function fmtMs(v) {
      return v === null || v === undefined ? '—' : `${v}ms`;
    }

    function fmtTime(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString();
    }

    function loadResults() {
      try {
        const raw = localStorage.getItem(STORE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        // Legacy array format -> keyed object (keep last per model).
        if (Array.isArray(parsed)) {
          const obj = {};
          for (const r of parsed) {
            if (r && r.provider && r.model) obj[`${r.provider}|${r.model}`] = r;
          }
          return obj;
        }
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }

    function saveResults(obj) {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(obj));
      } catch {
        /* storage unavailable */
      }
    }

    function pickSessionId(props) {
      if (typeof props.useSessions !== 'function') return null;
      const snap = props.useSessions((s) => s);
      const list = Object.values(snap?.byId ?? {});
      if (list.length === 0) return null;
      const main = list.find((s) => (s.retainedBy?.mainView ?? 0) > 0);
      const picked = main ?? list[0];
      return picked?.id ?? picked?.sessionId ?? null;
    }

    async function exec(sessionId, line, attachments = []) {
      const outcome = await commands.execute(sessionId, line, attachments);
      if (!outcome.ok) throw new Error(`${outcome.error.message} (${outcome.error.code})`);
      if (outcome.value === undefined) throw new Error(`unknown command: ${line}`);
      if (outcome.value.result.kind === 'error') {
        throw new Error(outcome.value.result.text);
      }
      return outcome.value.result.text ?? '';
    }

    // Client-side guard: a stuck RPC resolves as a failed row instead of hanging forever.
    function execWithTimeout(sessionId, line, ms = 20000) {
      return new Promise((resolve, reject) => {
        const timer = window.setTimeout(
          () => reject(new Error(`client timeout after ${ms} ms`)),
          ms,
        );
        exec(sessionId, line)
          .then((v) => {
            window.clearTimeout(timer);
            resolve(v);
          })
          .catch((e) => {
            window.clearTimeout(timer);
            reject(e);
          });
      });
    }

    function ProbeSection(props) {
      const [results, setResults] = React.useState(() => loadResults());
      const [models, setModels] = React.useState([]);
      const [testing, setTesting] = React.useState(() => new Set());
      const [running, setRunning] = React.useState(false);
      const [error, setError] = React.useState(null);
      const sessionId = pickSessionId(props);

      React.useEffect(() => {
        ensureCss();
      }, []);

      React.useEffect(() => {
        if (sessionId === null || !commands) return;
        let alive = true;
        exec(sessionId, '/llm-probe')
          .then((text) => {
            const payload = JSON.parse(text);
            if (alive) setModels(Array.isArray(payload.models) ? payload.models : []);
          })
          .catch((e) => {
            if (alive) setError(`load models: ${e?.message ?? String(e)}`);
          });
        return () => {
          alive = false;
        };
      }, [sessionId]);

      // Probe one model; update its result immediately (used by parallel run and single Test).
      const probe = async (m) => {
        const key = keyOf(m);
        setTesting((prev) => new Set(prev).add(key));
        let row;
        try {
          const text = await execWithTimeout(
            sessionId,
            `/llm-probe one ${m.provider} ${m.model}`,
          );
          row = JSON.parse(text).row;
        } catch (e) {
          row = {
            provider: m.provider,
            model: m.model,
            testedAt: new Date().toISOString(),
            ok: false,
            firstTokenMs: null,
            totalMs: null,
            chars: 0,
            error: e?.message ?? String(e),
          };
        }
        setResults((prev) => {
          const next = { ...prev, [key]: row };
          saveResults(next);
          return next;
        });
        setTesting((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      };

      // Parallel: launch every model at once; each has its own timeout.
      const runAll = async () => {
        if (running || !commands || sessionId === null || models.length === 0) return;
        setRunning(true);
        setError(null);
        const targets = models.filter((m) => m.model);
        await Promise.allSettled(targets.map((m) => probe(m)));
        setRunning(false);
      };

      const runOne = (m) => {
        if (running || !commands || sessionId === null || !m.model) return;
        setRunning(true);
        setError(null);
        Promise.resolve(probe(m)).finally(() => setRunning(false));
      };

      const clear = () => {
        setResults({});
        saveResults({});
      };

      const okCount = Object.values(results).filter((r) => r && r.ok).length;
      const failCount = Object.values(results).filter((r) => r && !r.ok).length;

      const dotFor = (m) => {
        const key = keyOf(m);
        if (testing.has(key)) {
          return { cls: 'llmprobe_dot_test', title: 'testing…' };
        }
        const r = results[key];
        if (!r) {
          return { cls: 'llmprobe_dot_none', title: 'not tested' };
        }
        if (r.ok) {
          return {
            cls: 'llmprobe_dot_ok',
            title: `ok · first token ${fmtMs(r.firstTokenMs)} · total ${fmtMs(r.totalMs)} · ${fmtTime(r.testedAt)}`,
          };
        }
        return {
          cls: 'llmprobe_dot_fail',
          title: `fail · ${fmtMs(r.totalMs)} · ${r.error ?? ''} · ${fmtTime(r.testedAt)}`,
        };
      };

      return h(
        'div',
        { className: 'llmprobe_page' },
        h('h2', { className: 'llmprobe_title' }, 'LLM model latency & availability'),
        h(
          'p',
          { className: 'llmprobe_subtitle' },
          'All models are tested in parallel. Each has its own timeout, so a stuck model does not block the others. Green = ok, red = fail, amber = testing. Hover the dot for latency and time; results persist across reloads.'
        ),
        h(
          'div',
          { className: 'llmprobe_card' },
          h(
            'div',
            { className: 'llmprobe_bar' },
            h(
              'button',
              {
                className: 'llmprobe_btn',
                onClick: runAll,
                disabled:
                  running || !commands || sessionId === null || models.length === 0,
              },
              running ? 'Testing…' : '▶ Test all (parallel)'
            ),
            h(
              'button',
              {
                className: 'llmprobe_btn llmprobe_btn_ghost',
                onClick: clear,
                disabled: Object.keys(results).length === 0,
              },
              'Clear'
            ),
            h(
              'span',
              { className: 'llmprobe_meta' },
              sessionId === null
                ? 'Waiting for a session…'
                : `${models.length} models · ${okCount} ok · ${failCount} failed`
            )
          ),
          error && h('p', { className: 'llmprobe_err' }, error)
        ),
        models.length === 0
          ? h(
              'p',
              { className: 'llmprobe_empty' },
              'No models loaded. Open a session first.'
            )
          : h(
              'div',
              { className: 'llmprobe_card' },
              ...models.map((m, i) => {
                const d = dotFor(m);
                const r = results[keyOf(m)];
                return h(
                  'div',
                  { className: 'llmprobe_row', key: `${m.provider}/${m.model}/${i}` },
                  h('span', {
                    className: `llmprobe_dot ${d.cls}`,
                    title: d.title,
                  }),
                  h(
                    'span',
                    { className: 'llmprobe_model' },
                    `${m.provider}/${m.model || '(listModels failed)'}`
                  ),
                  h('span', { className: 'llmprobe_spacer' }),
                  r &&
                    h(
                      'span',
                      { className: 'llmprobe_detail' },
                      `${fmtTime(r.testedAt)} · ${fmtMs(r.totalMs)}`
                    ),
                  m.model &&
                    h(
                      'button',
                      {
                        className: 'llmprobe_btn llmprobe_btn_ghost',
                        onClick: () => runOne(m),
                        disabled: running || sessionId === null,
                        style: { padding: '1px 8px', fontSize: 11 },
                      },
                      'Test'
                    )
                );
              })
            )
      );
    }

    return {
      inject: ['slots', 'remote', 'remote.commands'],
      apply(ctx) {
        commands = ctx.remote?.commands ?? null;

        let disposeEntry = null;
        const register = () => {
          try {
            disposeEntry?.();
          } catch {
            /* ignore stale disposer */
          }
          disposeEntry = ctx.slots.register(
            {
              name: 'settings.section',
              id: SECTION_ID,
              order: SECTION_ORDER,
              label: () => 'LLM Probe',
            },
            ProbeSection
          );
        };

        const disposeInject = ctx.slots.inject('settings.section', register);

        return () => {
          try {
            disposeInject?.();
          } catch {
            /* ignore */
          }
          try {
            disposeEntry?.();
          } catch {
            /* ignore */
          }
        };
      },
    };
  },
});
