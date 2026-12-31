// Veil phone alerts. Signed-in Veil people can (1) turn alerts on or off for a phone and (2) ask for an alert to the OTHER members of a chat they belong to.
// The wording is fixed. No message text, names or counts are ever put in an alert.
import { whoIs, lastFail } from './auth.js';
import { VeilHub } from './hub.js';
export { VeilHub };

function cors(req, env) {
  const o = req.headers.get('Origin') || '', ok = String(env.ALLOWED_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
  return { 'Access-Control-Allow-Origin': ok.indexOf(o) >= 0 ? o : (ok[0] || 'null'), 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Vary': 'Origin' };
}
function out(obj, status, h) { return new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, h) }); }
const CHAT_RE = /^[A-Za-z0-9]{10,40}$/;

// Who is in this chat? Asked of the database AS the caller, so the database's own rules decide whether they may know.
export async function chatMembers(env, token, chatId, fetchFn) {
  const r = await fetchFn('https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(env.FIREBASE_PROJECT_ID) + '/databases/(default)/documents/chats/' + chatId, { headers: { 'Authorization': 'Bearer ' + token } });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null), v = j && j.fields && j.fields.members && j.fields.members.arrayValue && j.fields.members.arrayValue.values;
  return Array.isArray(v) ? v.map(x => x.stringValue).filter(Boolean) : null;
}

export default {
  async fetch(req, env, ctx, fetchFn) {
    fetchFn = fetchFn || fetch;
    const h = cors(req, env), url = new URL(req.url), hub = env.HUB.get(env.HUB.idFromName('hub'));
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const origin = req.headers.get('Origin');
    if (origin && h['Access-Control-Allow-Origin'] !== origin) return out({ error: 'origin-not-allowed' }, 403, h);
    if (url.pathname === '/health') return out({ ok: true, project: !!env.FIREBASE_PROJECT_ID && env.FIREBASE_PROJECT_ID.indexOf('PASTE') !== 0 }, 200, h);
    if (url.pathname === '/vapid' && req.method === 'GET') { const r = await hub.fetch('https://hub/vapid'); return new Response(r.body, { status: r.status, headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, h) }); }
    if (req.method !== 'POST') return out({ error: 'not-found' }, 404, h);
    const me = await whoIs(req, env, fetchFn);
    if (!me) return out({ error: 'sign-in', why: lastFail }, 401, h);
    let b; try { b = await req.json(); } catch (e) { return out({ error: 'bad-json' }, 400, h); }
    const op = url.pathname;
    if (op === '/join' || op === '/off' || op === '/test') {
      const r = await hub.fetch('https://hub' + op, { method: 'POST', headers: { 'x-uid': me.uid }, body: JSON.stringify(b) });
      return new Response(r.body, { status: r.status, headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, h) });
    }
    if (op === '/notify') {
      const chatId = String(b.chatId || ''), kind = b.kind === 'call' ? 'call' : 'message';
      if (!CHAT_RE.test(chatId)) return out({ error: 'bad-chat' }, 400, h);
      const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      const members = await chatMembers(env, token, chatId, fetchFn);
      if (!members || members.indexOf(me.uid) < 0) return out({ error: 'not-a-member' }, 403, h);
      const to = members.filter(u => u !== me.uid); if (!to.length) return out({ ok: true, sent: 0 }, 200, h);
      const r = await hub.fetch('https://hub/notify', { method: 'POST', headers: { 'x-uid': me.uid }, body: JSON.stringify({ chatId: chatId, kind: kind, to: to.slice(0, 11) }) });
      return new Response(r.body, { status: r.status, headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, h) });
    }
    return out({ error: 'not-found' }, 404, h);
  }
};
