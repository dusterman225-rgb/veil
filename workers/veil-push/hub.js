// Remembers each person's phones (after they turn alerts on) and sends the fixed-wording alerts. Nothing about messages is stored here.
import { makeVapid, sendPush } from './webpush.js';

const SUBJECT = 'https://veil.vyqil.com';
const MAX_DEVICES = 5;
const WORDS = {
  message: { t: 'New message', b: 'Open Veil to read it.' },
  call: { t: 'Incoming video call', b: 'Open Veil now to answer.' }
};

export class VeilHub {
  constructor(state, env) {
    this.state = state; this.env = env; this.sql = state.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS devices (endpoint TEXT PRIMARY KEY, uid TEXT, sub TEXT, updated INTEGER)');
  }
  async vapid() {
    const row = this.sql.exec("SELECT v FROM kv WHERE k='vapid'").toArray()[0];
    if (row) return JSON.parse(row.v);
    const v = await makeVapid(); this.sql.exec("INSERT OR REPLACE INTO kv VALUES ('vapid', ?)", JSON.stringify(v)); return v;
  }
  out(obj, status) { return new Response(JSON.stringify(obj), { status: status || 200 }); }
  drop(endpoint) { this.sql.exec('DELETE FROM devices WHERE endpoint=?', endpoint); }
  getN(k) { const r = this.sql.exec('SELECT v FROM kv WHERE k=?', k).toArray()[0]; return r ? +r.v : 0; }
  setN(k, v) { this.sql.exec('INSERT OR REPLACE INTO kv VALUES (?, ?)', k, String(v)); }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/vapid') return this.out({ key: (await this.vapid()).pub });
    const uid = req.headers.get('x-uid'); if (!uid) return this.out({ error: 'signin' }, 401);
    let b; try { b = await req.json(); } catch (e) { return this.out({ error: 'bad-json' }, 400); }
    if (path === '/off') { this.sql.exec('DELETE FROM devices WHERE endpoint=? AND uid=?', String(b.endpoint || ''), uid); return this.out({ ok: true }); }

    if (path === '/notify') {
      const kind = b.kind === 'call' ? 'call' : 'message', now = Date.now(), chat = String(b.chatId || '').slice(0, 40);
      // Limits: one alert per person per chat every 20 seconds (calls: 30), and 120 an hour per person.
      const gk = 'n:' + uid + ':' + chat + ':' + kind;
      if (now - this.getN(gk) < (kind === 'call' ? 30000 : 20000)) return this.out({ ok: true, sent: 0, skipped: 'recent' });
      const hk = 'h:' + uid, hr = Math.floor(now / 3600000), hv = this.sql.exec('SELECT v FROM kv WHERE k=?', hk).toArray()[0];
      let hrN = 0; if (hv) { const p = String(hv.v).split(':'); if (+p[0] === hr) hrN = +p[1]; }
      if (hrN >= 120) return this.out({ ok: true, sent: 0, skipped: 'limit' });
      this.sql.exec('INSERT OR REPLACE INTO kv VALUES (?, ?)', hk, hr + ':' + (hrN + 1)); this.setN(gk, now);
      const to = (Array.isArray(b.to) ? b.to : []).filter(u => typeof u === 'string' && u.length < 130).slice(0, 11);
      let sent = 0, vapid = null;
      for (const t of to) {
        const rows = this.sql.exec('SELECT endpoint, sub FROM devices WHERE uid=? LIMIT 5', t).toArray(); if (!rows.length) continue;
        vapid = vapid || await this.vapid();
        for (const r of rows) {
          let st = 0; try { st = await sendPush(JSON.parse(r.sub), WORDS[kind], vapid, SUBJECT, { ttl: kind === 'call' ? 45 : 86400, urgency: 'high' }); } catch (e) { st = 0; }
          if (st >= 200 && st < 300) sent++; else if (st === 404 || st === 410) this.drop(r.endpoint);
        }
      }
      return this.out({ ok: true, sent: sent });
    }

    const sub = b.sub;
    if (!sub || typeof sub.endpoint !== 'string' || sub.endpoint.length > 700 || !/^https:\/\//.test(sub.endpoint) || !sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string' || sub.keys.p256dh.length > 200 || sub.keys.auth.length > 100)
      return this.out({ error: 'bad-subscription' }, 400);
    const owner = this.sql.exec('SELECT uid FROM devices WHERE endpoint=?', sub.endpoint).toArray()[0];
    if (owner && owner.uid !== uid) this.drop(sub.endpoint);
    const count = this.sql.exec('SELECT COUNT(*) c FROM devices WHERE uid=? AND endpoint<>?', uid, sub.endpoint).toArray()[0].c;
    if (count >= MAX_DEVICES) return this.out({ error: 'too-many-devices', detail: 'This account already has ' + MAX_DEVICES + ' phones with alerts on. Turn alerts off on one first.' }, 400);
    if (path === '/join') {
      this.sql.exec('INSERT OR REPLACE INTO devices (endpoint, uid, sub, updated) VALUES (?, ?, ?, ?)', sub.endpoint, uid, JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }), Date.now());
      return this.out({ ok: true });
    }
    if (path === '/test') {
      if (Date.now() - this.getN('test:' + uid) < 15000) return this.out({ error: 'wait', detail: 'Please wait a few seconds.' }, 429);
      this.setN('test:' + uid, Date.now());
      const st = await sendPush({ endpoint: sub.endpoint, keys: sub.keys }, { t: 'Veil alerts are on', b: 'You will get an alert like this for new messages and calls.' }, await this.vapid(), SUBJECT, { ttl: 300 });
      if (st === 404 || st === 410) this.drop(sub.endpoint);
      return this.out({ status: st, ok: st >= 200 && st < 300 });
    }
    return this.out({ error: 'not-found' }, 404);
  }
}
