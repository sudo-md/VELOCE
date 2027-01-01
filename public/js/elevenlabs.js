// Veloce ElevenLabs Conversational AI helper (zero dependencies, browser WebSocket).
// Connects to a short-lived signed URL from GET ./api/elevenlabs/session (API key stays on server).
// Supports real-time bidirectional voice + barge-in + client tool calls (log_earning, find_nearby, etc.).

const SESSION_TIMEOUT_MS = 6000;

export async function getElevenAgentStatus() {
  if (globalThis.navigator?.onLine === false) return { configured: false, reason: 'offline' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const r = await fetch('./api/config', { cache: 'no-store', signal: ctrl.signal });
    if (!r.ok) return { configured: false };
    const j = await r.json();
    return {
      configured: j?.elevenAgent === true,
      tts: j?.elevenlabs === true,
      ttsProvider: j?.ttsProvider || 'browser',
    };
  } catch {
    return { configured: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchElevenSignedUrl() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SESSION_TIMEOUT_MS);
  try {
    const r = await fetch('./api/elevenlabs/session', { cache: 'no-store', signal: ctrl.signal });
    const data = await r.json().catch(() => null);
    if (!r.ok || !data?.ok || !data?.signedUrl) {
      return { ok: false, reason: data?.reason || `http_${r.status}` };
    }
    return { ok: true, signedUrl: data.signedUrl };
  } catch (err) {
    return { ok: false, reason: err?.name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

function resampleTo16k(float32, inputRate) {
  if (!inputRate || inputRate === 16000) return float32;
  const ratio = inputRate / 16000;
  const outLen = Math.max(1, Math.round(float32.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const next = Math.min(float32.length - 1, idx + 1);
    const frac = pos - idx;
    out[i] = float32[idx] * (1 - frac) + float32[next] * frac;
  }
  return out;
}

function pcm16ToBase64(float32) {
  const buf = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

function base64ToPcm16(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const out = new Float32Array(bytes.byteLength / 2);
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 0x8000;
  return out;
}

// Opens a live ElevenLabs Conversational AI WebSocket session.
// handlers: { onTranscript, onAgentText, onState, onError, onToolCall }
// Returns { stop(), sendText(text) }.
export async function startElevenAgentSession(handlers = {}) {
  const {
    onTranscript = () => {},
    onAgentText = () => {},
    onState = () => {},
    onError = () => {},
    onToolCall = async () => ({ ok: false, error: 'not_handled' }),
  } = handlers;

  onState('connecting');
  const sess = await fetchElevenSignedUrl();
  if (!sess.ok) {
    onState('error');
    onError(sess.reason);
    throw new Error(`elevenlabs_session_${sess.reason}`);
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (err) {
    onState('error');
    onError('mic_denied');
    throw err;
  }

  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  const makeCtx = () => {
    if (!AC) return null;
    try { return new AC({ sampleRate: 16000 }); } catch { return new AC(); }
  };
  const ws = new WebSocket(sess.signedUrl);
  const playCtx = makeCtx();
  const micCtx = makeCtx();
  let nextPlayTime = 0;
  let closed = false;
  let activeSources = [];
  let micNode = null;
  let micSource = null;
  let micMute = null;
  let lastState = 'connecting';
  const emitState = (s) => {
    if (lastState === s) return;
    lastState = s;
    onState(s);
  };

  const stopPlayback = () => {
    activeSources.forEach((src) => { try { src.stop(); } catch { /* ignore */ } });
    activeSources = [];
    if (playCtx) nextPlayTime = playCtx.currentTime;
  };

  const playChunk = (b64) => {
    if (!playCtx || closed) return;
    if (playCtx.state === 'suspended') playCtx.resume().catch(() => {});
    const samples = base64ToPcm16(b64);
    const buffer = playCtx.createBuffer(1, samples.length, 16000);
    buffer.getChannelData(0).set(samples);
    const src = playCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(playCtx.destination);
    const now = playCtx.currentTime;
    const startAt = Math.max(now, nextPlayTime);
    src.start(startAt);
    nextPlayTime = startAt + buffer.duration;
    activeSources.push(src);
    src.onended = () => { activeSources = activeSources.filter((s) => s !== src); };
  };

  const stop = () => {
    if (closed) return;
    closed = true;
    stopPlayback();
    try { micNode?.disconnect(); micSource?.disconnect(); micMute?.disconnect(); } catch { /* ignore */ }
    try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
    try { micCtx?.close(); playCtx?.close(); } catch { /* ignore */ }
    try { if (ws.readyState <= WebSocket.OPEN) ws.close(); } catch { /* ignore */ }
    emitState('closed');
  };

  ws.onopen = () => {
    if (closed) return;
    emitState('listening');
    if (micCtx) {
      if (micCtx.state === 'suspended') micCtx.resume().catch(() => {});
      micSource = micCtx.createMediaStreamSource(stream);
      // 4096 buffer keeps main-thread CPU & WebSocket traffic low on mobile phones
      micNode = micCtx.createScriptProcessor(4096, 1, 1);
      // Silent sink so ScriptProcessor keeps firing without playing mic audio back through speakers
      micMute = micCtx.createGain();
      micMute.gain.value = 0;
      const inRate = micCtx.sampleRate || 16000;
      micNode.onaudioprocess = (e) => {
        if (closed || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 64000) return;
        const input = e.inputBuffer.getChannelData(0);
        const pcm16k = inRate === 16000 ? input : resampleTo16k(input, inRate);
        ws.send(JSON.stringify({ user_audio_chunk: pcm16ToBase64(pcm16k) }));
      };
      micSource.connect(micNode);
      micNode.connect(micMute);
      micMute.connect(micCtx.destination);
    }
  };

  ws.onmessage = async (event) => {
    if (closed) return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }

    if (msg.type === 'ping' && msg.ping_event?.event_id != null) {
      ws.send(JSON.stringify({ type: 'pong', event_id: msg.ping_event.event_id }));
      return;
    }
    if (msg.type === 'user_transcript' && msg.user_transcription_event?.user_transcript) {
      onTranscript(msg.user_transcription_event.user_transcript);
      return;
    }
    if (msg.type === 'agent_response' && msg.agent_response_event?.agent_response) {
      onAgentText(msg.agent_response_event.agent_response);
      return;
    }
    if (msg.type === 'audio' && msg.audio_event?.audio_base_64) {
      emitState('speaking');
      playChunk(msg.audio_event.audio_base_64);
      return;
    }
    if (msg.type === 'interruption') {
      // Natural barge-in: stop agent audio immediately when rider speaks.
      stopPlayback();
      emitState('listening');
      return;
    }
    if (msg.type === 'client_tool_call' && msg.client_tool_call) {
      const { tool_name: name, tool_call_id: id, parameters } = msg.client_tool_call;
      try {
        const result = await onToolCall(name, parameters || {});
        if (!closed && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'client_tool_result',
            tool_call_id: id,
            result: typeof result === 'string' ? result : JSON.stringify(result),
            is_error: false,
          }));
        }
      } catch (err) {
        if (!closed && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'client_tool_result',
            tool_call_id: id,
            result: String(err?.message || 'tool_error'),
            is_error: true,
          }));
        }
      }
    }
  };

  ws.onerror = () => { if (!closed) { onError('ws_error'); onState('error'); } };
  ws.onclose = () => { if (!closed) stop(); };

  return {
    stop,
    interrupt: stopPlayback,
    sendText(text) {
      if (!closed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'user_message', text: String(text || '') }));
      }
    },
    sendContext(text) {
      if (!closed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'contextual_update', text: String(text || '') }));
      }
    },
  };
}

// Persistent singleton session shared across Sign-in -> Profile -> Home -> Ride Mode -> Chat
let sharedSession = null;
let sharedState = 'closed';
let sharedHandlers = {};
let connectingPromise = null;

export function isVeloceAgentActive() {
  return Boolean(sharedSession) && sharedState !== 'closed' && sharedState !== 'error';
}

export function getVeloceAgentState() {
  return sharedState;
}

export function setVeloceAgentHandlers(handlers = {}) {
  sharedHandlers = { ...sharedHandlers, ...handlers };
}

export function stopVeloceAgent() {
  const s = sharedSession;
  sharedSession = null;
  sharedState = 'closed';
  try { s?.stop(); } catch { /* ignore */ }
}

export function interruptVeloceAgent() {
  try { sharedSession?.interrupt?.(); } catch { /* ignore */ }
}

export function sendVeloceAgentText(text) {
  if (!sharedSession) return false;
  sharedSession.sendText(text);
  return true;
}

export function sendVeloceAgentContext(text) {
  if (!sharedSession) return false;
  sharedSession.sendContext(text);
  return true;
}

export async function ensureVeloceAgent(handlers = {}) {
  sharedHandlers = { ...sharedHandlers, ...handlers };
  if (isVeloceAgentActive()) return sharedSession;
  if (connectingPromise) return connectingPromise;

  connectingPromise = (async () => {
    const status = await getElevenAgentStatus();
    if (!status.configured) return null;
    try {
      const sess = await startElevenAgentSession({
        onTranscript: (t) => sharedHandlers.onTranscript?.(t),
        onAgentText: (t) => sharedHandlers.onAgentText?.(t),
        onState: (s) => {
          sharedState = s;
          if (s === 'closed' || s === 'error') sharedSession = null;
          sharedHandlers.onState?.(s);
        },
        onError: (e) => {
          sharedState = 'error';
          sharedSession = null;
          sharedHandlers.onError?.(e);
        },
        onToolCall: async (name, params) => {
          if (sharedHandlers.onToolCall) return sharedHandlers.onToolCall(name, params);
          return { ok: false, error: 'no_handler' };
        },
      });
      sharedSession = sess;
      return sess;
    } catch {
      sharedSession = null;
      sharedState = 'error';
      return null;
    } finally {
      connectingPromise = null;
    }
  })();

  return connectingPromise;
}
