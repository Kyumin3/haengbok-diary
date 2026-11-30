// 행복이 응가일기 급여 알림 서버 (Cloudflare Workers 무료 플랜 + Durable Object 하나)
// - 앱이 다음 급여 시각을 보내면 저장해 두고, 그 시각에 알림 켠 폰 모두에 Web Push를 보낸다.
// - 앱 요청은 Firebase ID 토큰으로 확인한다 (프로젝트 ID + ALLOWED_EMAILS).
// - 알림창 '10분 뒤' 버튼(서비스 워커)은 로그인이 없으므로 폰마다 발급한 deviceKey로 확인한다.
// - Web Push(VAPID ES256 + RFC 8291 aes128gcm)는 라이브러리 없이 WebCrypto로 만든다.
//
// secret: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT(mailto:...), ALLOWED_EMAILS(쉼표로 구분)
// vars(wrangler.toml): FIREBASE_PROJECT_ID, ALLOWED_ORIGINS
import { DurableObject } from 'cloudflare:workers';

const te = new TextEncoder();
const b64u = {
  enc(buf) {
    const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = '';
    for (const x of b) s += String.fromCharCode(x);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  },
};
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const SNOOZE_MAX_MIN = 180;

/* ---------- Firebase ID 토큰 확인 ---------- */
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwks = null, jwksAt = 0;
async function googleKeys(force = false) {
  if (!force && jwks && Date.now() - jwksAt < 3600e3) return jwks;
  const r = await fetch(JWKS_URL);
  jwks = (await r.json()).keys || [];
  jwksAt = Date.now();
  return jwks;
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function verifyFirebase(req, env) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '');
  if (!m) throw new HttpError(401, '로그인 정보가 없어요');
  const [h, p, s] = m[1].split('.');
  if (!s) throw new HttpError(401, '로그인 정보가 잘못됐어요');
  let header, claims;
  try { header = JSON.parse(new TextDecoder().decode(b64u.dec(h))); claims = JSON.parse(new TextDecoder().decode(b64u.dec(p))); }
  catch { throw new HttpError(401, '로그인 정보가 잘못됐어요'); }
  const pid = env.FIREBASE_PROJECT_ID;
  const now = Date.now() / 1000;
  if (header.alg !== 'RS256' || claims.aud !== pid || claims.iss !== `https://securetoken.google.com/${pid}`
    || !(claims.exp > now) || claims.iat > now + 300) throw new HttpError(401, '로그인이 만료됐어요. 앱을 다시 열어 주세요');
  let jwk = (await googleKeys()).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await googleKeys(true)).find((k) => k.kid === header.kid);
  if (!jwk) throw new HttpError(401, '로그인 정보를 확인하지 못했어요');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u.dec(s), te.encode(`${h}.${p}`));
  if (!ok) throw new HttpError(401, '로그인 정보를 확인하지 못했어요');
  const allowed = String(env.ALLOWED_EMAILS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(String(claims.email || '').toLowerCase())) throw new HttpError(403, '이 계정은 알림을 쓸 수 없어요');
  return claims.email;
}

/* ---------- Web Push ---------- */
async function vapidAuth(endpoint, env) {
  const pub = b64u.dec(env.VAPID_PUBLIC_KEY); // 65바이트: 0x04 || x || y
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE_KEY, x: b64u.enc(pub.slice(1, 33)), y: b64u.enc(pub.slice(33, 65)), ext: true,
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const h = b64u.enc(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const c = b64u.enc(te.encode(JSON.stringify({
    aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT,
  })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(`${h}.${c}`));
  return `vapid t=${h}.${c}.${b64u.enc(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

/** RFC 8291: 받는 폰의 공개키(p256dh)와 auth로 내용을 암호화한다 */
async function encryptPayload(sub, text) {
  const uaPub = b64u.dec(sub.keys.p256dh);
  const authSecret = b64u.dec(sub.keys.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(te.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(te.encode(text), new Uint8Array([2]))));
  const head = new Uint8Array(21 + asPub.length);
  head.set(salt, 0);
  new DataView(head.buffer).setUint32(16, 4096);
  head[20] = asPub.length;
  head.set(asPub, 21);
  return concat(head, ct);
}

/** 푸시 한 건을 보내고 HTTP 상태 코드를 돌려준다 (404·410 = 구독이 사라짐) */
async function sendPush(subscription, data, env) {
  const body = await encryptPayload(subscription, JSON.stringify(data));
  const r = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      authorization: await vapidAuth(subscription.endpoint, env),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: '3600',
      urgency: 'high',
    },
    body,
  });
  if (r.status >= 300) console.log('push', r.status, await r.text().catch(() => ''));
  return r.status;
}

/* ---------- 집 한 곳의 상태: 구독 목록, 다음 알림 ----------
 * storage: subs { [deviceId]: { subscription, deviceKey, label, at } }, api(이 Worker 주소),
 *          rev(마지막으로 반영한 식사 변경 시각), sched { dueAt, msg }, lastMsg
 */
export class Household extends DurableObject {
  async subs() { return (await this.ctx.storage.get('subs')) || {}; }

  async subscribe(deviceId, subscription, label, api) {
    if (!deviceId || !subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      throw new HttpError(400, '구독 정보가 없어요');
    }
    const subs = await this.subs();
    for (const [id, s] of Object.entries(subs)) if (id !== deviceId && s.subscription.endpoint === subscription.endpoint) delete subs[id];
    const deviceKey = subs[deviceId]?.deviceKey || b64u.enc(crypto.getRandomValues(new Uint8Array(24)));
    subs[deviceId] = { subscription, deviceKey, label: label || null, at: Date.now() };
    await this.ctx.storage.put({ subs, api });
    return { ok: true };
  }

  async unsubscribe(deviceId) {
    const subs = await this.subs();
    delete subs[deviceId];
    await this.ctx.storage.put('subs', subs);
    return { ok: true };
  }

  async checkDevice(deviceId, deviceKey) {
    const s = (await this.subs())[deviceId];
    return !!(s && deviceKey && s.deviceKey === deviceKey);
  }

  /** 식사가 바뀔 때마다 앱이 부른다. rev가 지금 것보다 오래됐으면 무시한다. */
  async schedule({ rev, dueAt, title, body, label }) {
    const cur = (await this.ctx.storage.get('rev')) || '';
    if (typeof rev !== 'string' || rev <= cur) return { ok: true, ignored: true };
    await this.ctx.storage.put('rev', rev);
    if (!dueAt || dueAt <= Date.now()) {
      await this.ctx.storage.delete('sched');
      await this.ctx.storage.deleteAlarm();
      return { ok: true, sched: null };
    }
    const sched = { dueAt, msg: { title, body, label, tag: 'feed' } };
    await this.ctx.storage.put('sched', sched);
    await this.ctx.storage.setAlarm(dueAt);
    return { ok: true, sched: { dueAt, label } };
  }

  async snooze(minutes, label) {
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > SNOOZE_MAX_MIN) throw new HttpError(400, '다시 알림 시간이 잘못됐어요');
    const base = (await this.ctx.storage.get('sched'))?.msg || (await this.ctx.storage.get('lastMsg'))
      || { title: '밥 시간이에요', label: label || '급여', tag: 'feed' };
    const msg = { ...base, body: `${minutes}분 전에 미룬 알림이에요 · ${base.label || '급여'} 시간이에요` };
    const dueAt = Date.now() + minutes * 60000;
    await this.ctx.storage.put('sched', { dueAt, msg });
    await this.ctx.storage.setAlarm(dueAt);
    return { ok: true, sched: { dueAt, label: msg.label } };
  }

  async status(deviceId) {
    const subs = await this.subs();
    const sched = await this.ctx.storage.get('sched');
    return { sched: sched ? { dueAt: sched.dueAt, label: sched.msg?.label } : null, subscribed: !!subs[deviceId], devices: Object.keys(subs).length };
  }

  async pushTo(deviceId, s, msg) {
    const api = await this.ctx.storage.get('api');
    return sendPush(s.subscription, { ...msg, deviceId, deviceKey: s.deviceKey, api }, this.env);
  }

  async test(deviceId) {
    const s = (await this.subs())[deviceId];
    if (!s) throw new HttpError(400, '이 폰은 아직 알림이 켜져 있지 않아요');
    const st = await this.pushTo(deviceId, s, { title: '급여 알림 테스트', body: '이렇게 알림이 와요. 알림을 누르면 다시 알림을 고를 수 있어요', label: '테스트', tag: 'test' });
    if (st >= 300) throw new HttpError(502, `푸시 서버가 거절했어요 (${st}). 스위치를 껐다 켜 주세요`);
    return { ok: true };
  }

  async alarm() {
    const sched = await this.ctx.storage.get('sched');
    if (!sched) return;
    if (sched.dueAt > Date.now() + 1000) { await this.ctx.storage.setAlarm(sched.dueAt); return; }
    await this.ctx.storage.delete('sched');
    await this.ctx.storage.put('lastMsg', sched.msg);
    const subs = await this.subs();
    let gone = false;
    for (const [id, s] of Object.entries(subs)) {
      try {
        const st = await this.pushTo(id, s, sched.msg);
        if (st === 404 || st === 410) { delete subs[id]; gone = true; }
      } catch (e) { console.log('push error', id, e?.message); }
    }
    if (gone) await this.ctx.storage.put('subs', subs);
  }
}

/* ---------- HTTP ---------- */
function corsHeaders(req, env) {
  const origin = req.headers.get('origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((x) => x.trim());
  if (!allowed.includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...cors } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return reply({ error: 'POST만 받아요' }, 405);

    const url = new URL(req.url);
    const home = env.HOUSEHOLD.get(env.HOUSEHOLD.idFromName('home'));
    try {
      const b = await req.json().catch(() => { throw new HttpError(400, '잘못된 요청이에요'); });

      // 알림창 버튼(서비스 워커): 로그인 대신 deviceKey로 확인
      if (url.pathname === '/snooze' && !req.headers.get('authorization')) {
        if (!(await home.checkDevice(b.deviceId, b.deviceKey))) throw new HttpError(401, '등록되지 않은 폰이에요');
        return reply(await home.snooze(Number(b.minutes), b.label));
      }

      await verifyFirebase(req, env);
      switch (url.pathname) {
        case '/subscribe': return reply(await home.subscribe(b.deviceId, b.subscription, b.label, url.origin));
        case '/unsubscribe': return reply(await home.unsubscribe(b.deviceId));
        case '/schedule': return reply(await home.schedule(b));
        case '/snooze': return reply(await home.snooze(Number(b.minutes), b.label));
        case '/status': return reply(await home.status(b.deviceId));
        case '/test': return reply(await home.test(b.deviceId));
        default: return reply({ error: '없는 주소예요' }, 404);
      }
    } catch (e) {
      // Durable Object에서 던진 오류는 RPC를 거치며 일반 Error가 되므로 메시지만 살린다
      const status = e instanceof HttpError ? e.status : (e?.status || 400);
      console.log('error', url.pathname, status, e?.message);
      return reply({ error: e?.message || '알림 서버 오류' }, status);
    }
  },
};
