// RecordScan. Copyright (c) 2026 Dom Moir. All rights reserved. See LICENSE.
// Written by Dom Moir. Copying, resale or redistribution is not permitted.

// Web Push without any extra packages: VAPID keys, the encryption a push service expects (RFC 8291), and the send.
// Used to tell your phone about a sale. Everything here runs on the server.
import crypto from "node:crypto";

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const fromB64u = (s) => Buffer.from(String(s || ""), "base64url");
const hkdf = (salt, ikm, info, len) => Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, len));

// Only real push services. The address comes from the phone, so it is checked before the server ever calls it.
const PUSH_HOSTS = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
export function validEndpoint(endpoint) {
  try {
    const u = new URL(String(endpoint));
    return u.protocol === "https:" && String(endpoint).length < 1000 && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

export function validSubscription(sub) {
  if (!sub || typeof sub !== "object" || !validEndpoint(sub.endpoint) || !sub.keys) return false;
  return fromB64u(sub.keys.p256dh).length === 65 && fromB64u(sub.keys.auth).length === 16;
}

// One key pair for this site, made once and kept. The public half goes to the phone, the private half stays on the server.
export function makeVapidKeys() {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const { x, y, d } = privateKey.export({ format: "jwk" });
  return { x, y, d };
}

export const vapidPublic = (keys) => b64u(Buffer.concat([Buffer.from([4]), fromB64u(keys.x), fromB64u(keys.y)]));

export function vapidHeader(keys, endpoint, subject) {
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const data = `${head}.${claims}`;
  const key = crypto.createPrivateKey({ key: { kty: "EC", crv: "P-256", x: keys.x, y: keys.y, d: keys.d }, format: "jwk" });
  const sig = crypto.sign("sha256", Buffer.from(data), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${data}.${b64u(sig)}, k=${vapidPublic(keys)}`;
}

export function encryptPayload(sub, payload) {
  const uaPub = fromB64u(sub.keys.p256dh);
  const authSecret = fromB64u(sub.keys.auth);
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPub);
  const ikm = hkdf(authSecret, secret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPub, asPub]), 32);
  const salt = crypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, body]);
}

// The contact address sent with every message must be mailto: or https://. People often type a bare email or a bare site name,
// which Apple refuses, so those are fixed up. Anything unusable falls back to the site's own address.
export function vapidSubject(raw, siteUrl) {
  const v = String(raw || "").trim();
  if (v) {
    if (/^(mailto:|https:\/\/)/i.test(v)) return v;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "mailto:" + v;
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(v)) return "https://" + v;
  }
  const u = String(siteUrl || "").trim();
  return /^https:\/\//i.test(u) ? u : "https://example.com";
}

// Returns the push service's status and, when it gave one, its reason. 404 and 410 mean the phone has gone,
// so the caller drops that subscription.
export async function sendPush(sub, message, keys, subject, opts = {}) {
  const text = JSON.stringify(message);
  if (Buffer.byteLength(text) > 2000) throw new Error("Message too long");
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidHeader(keys, sub.endpoint, subject),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(opts.ttl || 86400),
      Urgency: "high",
    },
    body: encryptPayload(sub, text),
  });
  let reason = "";
  if (res.status < 200 || res.status >= 300) {
    try { reason = (await res.text()).replace(/\s+/g, " ").trim().slice(0, 160); } catch { reason = ""; }
  }
  return { status: res.status, reason };
}
