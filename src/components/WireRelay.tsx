import { Check, Copy, Send, Server } from 'lucide-react';
import { useState } from 'react';
import { type DeviceProfile, formatHexPid, hexToRgb } from '../lib/razerHid';

interface WireRelayProps {
  profile: DeviceProfile;
  fpsCap: number;
  paused: boolean;
  framesRendered: number;
  droppedFrames: number;
  overrideRemainingMs: number;
  onLocalStatic: (rgb: [number, number, number], ttlMs: number, setBase: boolean) => void;
  onLocalReactive: (rgb: [number, number, number], intensity: number, ttlMs: number, rows: number[] | null) => void;
}

interface RelayLogEntry {
  id: number;
  timestamp: string;
  target: string;
  route: string;
  status: string;
  ok: boolean;
  body: string;
}

export function WireRelay({
  profile,
  fpsCap,
  paused,
  framesRendered,
  droppedFrames,
  overrideRemainingMs,
  onLocalStatic,
  onLocalReactive,
}: WireRelayProps) {
  const [targetMode, setTargetMode] = useState<'local' | 'remote'>('local');
  const [proxyUrl, setProxyUrl] = useState('http://127.0.0.1:8765');
  const [token, setToken] = useState('');
  const [colorHex, setColorHex] = useState('#00d876');
  const [ttlMs, setTtlMs] = useState(2500);
  const [intensity, setIntensity] = useState(1.0);
  const [rowMask, setRowMask] = useState('');
  const [setAsBase, setSetAsBase] = useState(false);
  const [sending, setSending] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [logs, setLogs] = useState<RelayLogEntry[]>([]);

  const appendLog = (route: string, status: string, ok: boolean, bodyObj: unknown) => {
    const entry: RelayLogEntry = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      timestamp: new Date().toLocaleTimeString([], { hour12: false }),
      target: targetMode === 'local' ? 'Local Engine' : proxyUrl,
      route,
      status,
      ok,
      body: JSON.stringify(bodyObj, null, 2),
    };
    setLogs((prev) => [entry, ...prev].slice(0, 12));
  };

  const buildHealthSnapshot = () => ({
    status: 'ok',
    pid: formatHexPid(profile.pid),
    device_name: profile.name,
    rows: profile.rows,
    cols: profile.cols,
    sink_mode: 'browser-dry-run',
    target_fps: fpsCap,
    frames_rendered: framesRendered,
    dropped_frames: droppedFrames,
    paused,
    override_ttl_remaining_ms: overrideRemainingMs,
    last_error: '',
  });

  const dispatch = async (method: 'GET' | 'POST', route: string, payload?: Record<string, unknown>) => {
    setSending(true);
    try {
      if (targetMode === 'local') {
        if (route === '/health') {
          appendLog(`GET ${route}`, '200 OK', true, buildHealthSnapshot());
        } else if (route === '/frame/static' && payload) {
          const rgb = payload.rgb as [number, number, number];
          onLocalStatic(rgb, Number(payload.ttl_ms ?? 2500), Boolean(payload.base));
          appendLog(`POST ${route}`, '200 OK', true, { status: 'accepted', route, rgb });
        } else if (route === '/layer/reactive' && payload) {
          const rgb = payload.rgb as [number, number, number];
          onLocalReactive(rgb, Number(payload.intensity ?? 1), Number(payload.ttl_ms ?? 350), (payload.rows as number[] | null) ?? null);
          appendLog(`POST ${route}`, '200 OK', true, { status: 'accepted', route, intensity: payload.intensity, ttl_ms: payload.ttl_ms });
        }
        return;
      }

      const headers: Record<string, string> = { Accept: 'application/json' };
      if (token.trim()) {
        headers.Authorization = `Bearer ${token.trim()}`;
      }
      if (method === 'POST') {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(`${proxyUrl.replace(/\/$/, '')}${route}`, {
        method,
        headers,
        body: payload ? JSON.stringify(payload) : undefined,
      });
      const text = await res.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // leave as plain text
      }
      appendLog(`${method} ${route}`, `${res.status} ${res.statusText}`, res.ok, parsed);
    } catch (err) {
      appendLog(`${method} ${route}`, 'Network Error', false, {
        error: err instanceof Error ? err.message : String(err),
        hint: 'Ensure net/wire_proxy.py is running and reachable over loopback, LAN, or Tailscale.',
      });
    } finally {
      setSending(false);
    }
  };

  const handleStatic = () => {
    const rgb = hexToRgb(colorHex);
    void dispatch('POST', '/frame/static', { rgb, ttl_ms: ttlMs, base: setAsBase });
  };

  const handleReactive = () => {
    const rgb = hexToRgb(colorHex);
    const parsedRows = rowMask
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => Number(s))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < profile.rows);
    void dispatch('POST', '/layer/reactive', {
      rgb,
      intensity,
      ttl_ms: Math.min(2000, ttlMs),
      rows: parsedRows.length > 0 ? parsedRows : null,
    });
  };

  const rgbTriplet = hexToRgb(colorHex);
  const cleanUrl = proxyUrl.replace(/\/$/, '');
  const winCmd = `set CHROMA_PROXY_TOKEN=${token.trim() || 'replace-with-strong-token'}\npython scripts\\send_chroma_frame.py --url ${cleanUrl} static ${rgbTriplet[0]} ${rgbTriplet[1]} ${rgbTriplet[2]} --ttl-ms ${ttlMs}`;
  const termuxCmd = `export CHROMA_PROXY_TOKEN="${token.trim() || 'replace-with-strong-token'}"\npython3 net/wire_proxy.py --host 0.0.0.0 --port 8765 --pid ${formatHexPid(profile.pid)} --fps ${fpsCap}`;
  const rishCmd = `rish -c "ls -la /sys/bus/hid/devices/"\npython3 scripts/chroma_diag.py --list-usb`;

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCmd(id);
      setTimeout(() => setCopiedCmd(null), 1500);
    } catch {
      setCopiedCmd(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-line">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink text-balance">
            Wire Relay
          </h1>
          <p className="mt-1 text-sm text-ink-muted max-w-2xl">
            Send JSON lighting commands to the in-browser compositor or directly to a running wire_proxy.py daemon over LAN or Tailscale.
          </p>
        </div>

        <div className="flex p-1 rounded-lg bg-surface border border-line gap-1 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setTargetMode('local')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
              targetMode === 'local' ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
            }`}
          >
            Local Engine
          </button>
          <button
            type="button"
            onClick={() => setTargetMode('remote')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
              targetMode === 'remote' ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
            }`}
          >
            Remote HTTP Proxy
          </button>
        </div>
      </div>

      {/* Request Builder & Log */}
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
        <section className="xl:col-span-2 rounded-xl bg-surface border border-line p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-ink">Endpoint Dispatcher</h2>
            <span className="text-xs text-ink-muted">
              {targetMode === 'local' ? 'In-Browser' : 'HTTP Fetch'}
            </span>
          </div>

          {targetMode === 'remote' && (
            <div className="space-y-3 pb-3 border-b border-line-subtle">
              <label className="block space-y-1 text-xs text-ink-muted">
                <span>Proxy Base URL (Tailscale or LAN IPv4)</span>
                <input
                  type="text"
                  value={proxyUrl}
                  onChange={(e) => setProxyUrl(e.target.value)}
                  className="w-full rounded-lg bg-canvas border border-line px-3 py-2 font-mono text-xs text-ink"
                />
              </label>
              <label className="block space-y-1 text-xs text-ink-muted">
                <span>Bearer Token (CHROMA_PROXY_TOKEN)</span>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Required for non-loopback binds"
                  className="w-full rounded-lg bg-canvas border border-line px-3 py-2 font-mono text-xs text-ink"
                />
              </label>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-xs text-ink-muted">
              <span>RGB Color</span>
              <div className="flex items-center gap-2 rounded-lg bg-canvas border border-line px-2.5 py-1.5">
                <input
                  type="color"
                  value={colorHex}
                  onChange={(e) => setColorHex(e.target.value)}
                  className="w-7 h-6 rounded border border-line cursor-pointer bg-canvas"
                />
                <span className="font-mono text-xs text-ink tabular-nums">{colorHex.toUpperCase()}</span>
              </div>
            </label>

            <label className="block space-y-1 text-xs text-ink-muted">
              <span>TTL (ms)</span>
              <input
                type="number"
                min={100}
                max={60000}
                value={ttlMs}
                onChange={(e) => setTtlMs(Math.max(100, Number(e.target.value) || 2500))}
                className="w-full rounded-lg bg-canvas border border-line px-3 py-2 font-mono text-xs text-ink tabular-nums"
              />
            </label>

            <label className="block space-y-1 text-xs text-ink-muted">
              <span>Reactive Intensity</span>
              <input
                type="number"
                min={0.1}
                max={1.0}
                step={0.1}
                value={intensity}
                onChange={(e) => setIntensity(Math.max(0.1, Math.min(1, Number(e.target.value) || 1)))}
                className="w-full rounded-lg bg-canvas border border-line px-3 py-2 font-mono text-xs text-ink tabular-nums"
              />
            </label>

            <label className="block space-y-1 text-xs text-ink-muted">
              <span>Row Mask (e.g. 0,1)</span>
              <input
                type="text"
                value={rowMask}
                onChange={(e) => setRowMask(e.target.value)}
                placeholder="All rows"
                className="w-full rounded-lg bg-canvas border border-line px-3 py-2 font-mono text-xs text-ink"
              />
            </label>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
            <input
              type="checkbox"
              checked={setAsBase}
              onChange={(e) => setSetAsBase(e.target.checked)}
              className="accent-[#10d876]"
            />
            Persist static frame to base layer
          </label>

          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              disabled={sending}
              onClick={handleStatic}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              POST /frame/static
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={handleReactive}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-surface-raised border border-line text-xs font-medium text-ink hover:border-ink-subtle disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              POST /layer/reactive
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={() => void dispatch('GET', '/health')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-canvas border border-line text-xs font-medium text-ink hover:border-ink-subtle disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Server className="w-3.5 h-3.5 text-ink-muted" />
              GET /health
            </button>
          </div>
        </section>

        <section className="xl:col-span-3 rounded-xl bg-surface border border-line p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-base font-semibold text-ink">Response History</h2>
            {logs.length > 0 && (
              <button
                type="button"
                onClick={() => setLogs([])}
                className="text-xs text-ink-muted hover:text-ink cursor-pointer"
              >
                Clear Log
              </button>
            )}
          </div>

          {logs.length === 0 ? (
            <div className="flex-1 min-h-[240px] rounded-lg bg-canvas border border-line-subtle flex flex-col items-center justify-center p-6 text-center">
              <p className="text-sm text-ink-muted">No relay requests sent yet.</p>
              <p className="mt-1 text-xs text-ink-subtle max-w-sm">
                Use GET /health or POST /frame/static to test the local compositor or a live Tailscale proxy endpoint.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
              {logs.map((entry) => (
                <div key={entry.id} className="rounded-lg bg-canvas border border-line-subtle p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
                    <div className="flex items-center gap-2 font-mono">
                      <span className="text-ink-subtle tabular-nums">{entry.timestamp}</span>
                      <span className="text-ink font-medium">{entry.route}</span>
                    </div>
                    <span className={`font-mono font-medium ${entry.ok ? 'text-accent' : 'text-danger'}`}>
                      {entry.status}
                    </span>
                  </div>
                  <pre className="font-mono text-[11px] text-ink-muted overflow-x-auto leading-relaxed">
                    {entry.body}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Copyable Host Setup Commands */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {[
          {
            id: 'termux',
            title: 'Android / Termux Relay Start',
            desc: 'Galaxy A16 (SM-S166V) requires a Bearer token when binding beyond loopback.',
            code: termuxCmd,
          },
          {
            id: 'win81',
            title: 'Windows 8.1 Sender (JoshyWosyPC)',
            desc: 'Uses Python stdlib urllib via scripts/send_chroma_frame.py over Tailscale or LAN.',
            code: winCmd,
          },
          {
            id: 'rish',
            title: 'Kernel usbhid Fallback (Shizuku rish)',
            desc: 'Inspect HID interface ownership when Android blocks user-space claimInterface.',
            code: rishCmd,
          },
        ].map((item) => (
          <section key={item.id} className="rounded-xl bg-surface border border-line p-5 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-ink">{item.title}</h3>
                <p className="mt-1 text-xs text-ink-muted">{item.desc}</p>
              </div>
              <button
                type="button"
                onClick={() => void copyText(item.id, item.code)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-surface-raised border border-line text-xs text-ink hover:border-ink-subtle shrink-0 cursor-pointer"
              >
                {copiedCmd === item.id ? <Check className="w-3 h-3 text-accent" /> : <Copy className="w-3 h-3" />}
                {copiedCmd === item.id ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="rounded-lg bg-canvas border border-line-subtle p-3 font-mono text-[11px] text-ink-muted overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
              {item.code}
            </pre>
          </section>
        ))}
      </div>
    </div>
  );
}
