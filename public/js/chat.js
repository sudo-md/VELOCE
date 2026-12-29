import { callAsk } from './ask.js';

const DB_NAME = 'veloce-chat';
const STORE = 'messages';
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function messages() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result || []).sort((a, b) => a.id - b.id));
    req.onerror = () => reject(req.error);
  });
}

async function add(role, text) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).add({ role, text, ts: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function clear() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

let ctx = null;

export function openChat(chatCtx) {
  ctx = chatCtx;
  const screen = document.getElementById('chat');
  if (screen) screen.classList.add('active');
  render();
}

export function closeChat() {
  document.getElementById('chat')?.classList.remove('active');
}

function bubble(role, text) {
  const row = document.createElement('div');
  row.className = `chat-bubble ${role}`;
  row.textContent = text;
  document.getElementById('chat-list')?.appendChild(row);
  row.scrollIntoView({ block: 'end' });
}

async function render() {
  const list = document.getElementById('chat-list');
  if (!list) return;
  list.innerHTML = '';
  let saved = [];
  try { saved = await messages(); } catch { /* storage unavailable */ }
  saved.forEach((m) => bubble(m.role === 'assistant' ? 'assistant' : 'user', m.text));
}

export async function sendChat(text) {
  const clean = String(text || '').trim();
  if (!clean || !ctx) return;
  bubble('user', clean);
  try { await add('user', clean); } catch {}
  if (ctx.onCommand && await ctx.onCommand(clean)) return;

  let saved = [];
  try { saved = await messages(); } catch {}
  const history = saved.slice(-10).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text }));
  const res = await callAsk(clean, ctx.lang || 'en-IN', ctx.context || {}, history);
  const reply = res?.ok ? String(res.reply || '').trim() : '';
  if (!reply) return;
  bubble('assistant', reply);
  try { await add('assistant', reply); } catch {}
  ctx.talk?.(reply, ctx.lang || 'en-IN');
}

export async function micChat() {
  if (!ctx?.listen) return;
  try { await sendChat(await ctx.listen({ lang: ctx.lang || 'en-IN' })); } catch {}
}

export async function newChat() {
  try { await clear(); } catch {}
  const list = document.getElementById('chat-list');
  if (list) list.innerHTML = '';
}
