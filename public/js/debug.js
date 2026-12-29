const debugEnabled = typeof URLSearchParams !== 'undefined' &&
  new URLSearchParams(globalThis.location?.search || '').get('debug') === '1';

const timings = [];
let riderStoppedAt = null;

function panel() {
  if (!debugEnabled || typeof document === 'undefined') return null;
  let el = document.getElementById('veloce-timing-debug');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'veloce-timing-debug';
  Object.assign(el.style, {
    position: 'fixed', left: '8px', right: '8px', bottom: '8px', zIndex: '10000',
    maxHeight: '180px', overflow: 'auto', background: 'rgba(0,0,0,.85)',
    color: '#fff', font: '12px monospace', padding: '6px', pointerEvents: 'none',
  });
  (document.body || document.documentElement).appendChild(el);
  return el;
}

export function voiceTiming(command, durationMs, detail = '') {
  if (!debugEnabled) return;
  const line = `[Veloce timing] ${command}: ${Math.round(durationMs)} ms${detail ? ` (${detail})` : ''}`;
  console.log(line);
  timings.push(line);
  if (timings.length > 10) timings.shift();
  const el = panel();
  if (el) el.textContent = timings.join('\n');
}

export function markRiderStopped() {
  if (debugEnabled) riderStoppedAt = performance.now();
}

export function logVoiceTotal() {
  if (!debugEnabled || riderStoppedAt == null) return;
  voiceTiming('Total', performance.now() - riderStoppedAt);
  riderStoppedAt = null;
}

export function isVoiceDebug() { return debugEnabled; }
