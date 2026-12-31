// RecordScan. Copyright (c) 2026 Dom Moir. All rights reserved. See LICENSE.
// Written by Dom Moir. Copying, resale or redistribution is not permitted.

// RecordScan API - one Netlify Function that handles every /api/* route.
// Keys come from Netlify environment variables and never reach the phone.
// The record log lives in Netlify Blobs under the key "log".

import { getStore } from "@netlify/blobs";
import { makeVapidKeys, sendPush, validSubscription, vapidPublic, vapidSubject } from "./lib/webpush.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature } from "node:crypto";

export const config = { path: "/api/*" };

const UA = "RecordScan/1.0";

const CSV_FIELDS = [
  "logged_at", "location", "artist", "title", "label", "catno", "year",
  "country", "format", "condition", "notes", "discogs_id", "discogs_url",
  "lowest_price", "num_for_sale", "suggested_vgplus", "have", "want",
  "currency", "in_discogs_collection", "status", "sold_at", "priced_at", "genres", "styles", "ask_price", "sleeve_condition",
  "sold_order", "sold_date", "sold_price", "sold_currency", "sold_buyer", "sold_fee", "sold_track", "sold_edited", "sold_from", "sold_folder", "sold_history", "returned_at", "thumb",
];

class ApiError extends Error {
  constructor(message, code = 502) {
    super(message);
    this.code = code;
  }
}

const env = (k, d = "") => process.env[k] || d;
// The passphrase, without spaces or line breaks picked up at either end when it was pasted into Netlify
const pinEnv = () => env("ACCESS_PIN").trim();

const reply = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extra },
  });

// ---------------------------------------------------------------- http helper

// The model that reads photos. Haiku is fast and cheap. Set CLAUDE_MODEL to claude-sonnet-5-5 in Netlify for a more careful read of hard labels.
const DEFAULT_MODEL = "claude-haiku-5-5";

// Is there a newer version? The original lives on GitHub; its public/version.json says which build is newest. Asked at most every thirty minutes.
const UPDATE_REPO = "dommoir/recordscan";
let updateCache = { at: 0, data: null };
const buildNo = (t) => { const m = /build\s+(\d+)/i.exec(String(t || "")); return m ? Number(m[1]) : 0; };
async function updateInfo() {
  const repo = env("UPDATE_REPO") || UPDATE_REPO;
  const out = { current: buildNo(SERVER_BUILD), latest: 0, notes: "", date: "", url: "https://github.com/" + repo, checked: false };
  if (Date.now() - updateCache.at < 30 * 60 * 1000 && updateCache.data) return { ...out, ...updateCache.data, current: out.current };
  try {
    const res = await httpJson("https://raw.githubusercontent.com/" + repo + "/main/public/version.json", { timeoutMs: 6000 });
    if (res.status === 200 && res.data && Number(res.data.build) > 0) {
      const data = { latest: Number(res.data.build), notes: str(res.data.notes).slice(0, 300), date: str(res.data.date).slice(0, 40), checked: true };
      updateCache = { at: Date.now(), data };
      return { ...out, ...data };
    }
  } catch { /* GitHub unreachable, or the file is not there yet: say nothing is known */ }
  return out;
}

async function httpJson(url, { method = "GET", headers = {}, body, timeoutMs = 9000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { message: text.slice(0, 300) };
    }
    return { status: res.status, data };
  } catch (e) {
    if (e.name === "AbortError") throw new ApiError("That took too long. Try again.");
    throw new ApiError("Network error: " + e.message);
  } finally {
    clearTimeout(timer);
  }
}

const discogsHeaders = (jsonBody = false) => {
  const h = { "User-Agent": UA, Authorization: "Discogs token=" + env("DISCOGS_TOKEN") };
  if (jsonBody) h["Content-Type"] = "application/json";
  return h;
};

const cleanName = (n) => (n || "").replace(/\s\(\d+\)$/, "").trim();
const str = (v) => (v === null || v === undefined ? "" : String(v).trim());

// ---------------------------------------------------------------- label reading

const READ_PROMPT =
  "You are reading photos of a vinyl record (label and/or sleeve). " +
  "Extract what is printed. Reply with JSON only, no prose, no code fences:\n" +
  '{"kind": "", "barcode": "", "artist": "", "title": "", "label": "", "catno": "", "year": "", "country": "", "format": "", "notes": ""}\n' +
  "Rules:\n" +
  '- kind is what the photos mostly show: "label" (a record label), "barcode" (a barcode), "sleeve" (a cover or back cover) or "mixed" (more than one of these).\n' +
  "- barcode is the number printed under the bars of a barcode, digits only with no spaces. Read every digit. If any digit is unclear, leave it as an empty string. Never guess a digit.\n" +
  "- catno is the catalogue number printed on the label, exactly as written (keep letters, dashes and spaces).\n" +
  "- title is the release title if shown, otherwise the A-side title.\n" +
  "- Leave a field as an empty string if you cannot read it. Never guess.\n" +
  "- notes: anything that helps identify the pressing (white label, promo, remix names, matrix or runout text).";

// Reads Claude's reply. Copes with code fences, extra words around the JSON, and a reply that was cut off part way
// (the fields that were finished are kept).
function parseLabelJson(text) {
  const a = text.indexOf("{");
  const z = text.lastIndexOf("}");
  if (a !== -1 && z > a) {
    try {
      const o = JSON.parse(text.slice(a, z + 1));
      if (o && typeof o === "object") return o;
    } catch {}
  }
  const out = {};
  const re = /"(kind|barcode|artist|title|label|catno|year|country|format|notes)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(text))) {
    try { out[m[1]] = JSON.parse('"' + m[2] + '"'); } catch { out[m[1]] = m[2]; }
  }
  return out.artist || out.title || out.catno || out.barcode ? out : null;
}

// A web answer code in plain words, for messages people read. Nobody should have to know what a 401 is.
export function why(status) {
  const n = Number(status);
  if (n === 400 || n === 422) return "the request was not accepted";
  if (n === 401) return "the key was not accepted";
  if (n === 403) return "permission was refused";
  if (n === 404) return "it could not be found";
  if (n === 408 || n === 504) return "it took too long";
  if (n === 409) return "it clashed with another change";
  if (n === 429) return "too many requests too quickly";
  if (n >= 500) return "the service is having trouble right now";
  return "an unexpected answer came back";
}
const theirWords = (data) => (data && typeof data.message === "string" && data.message && data.message.length < 200 ? ` Discogs says: ${data.message}` : "");

// Turns Claude's refusals into something a person can act on. Empty when there is nothing better to say than Claude's own words.
export function claudeProblem(status, data) {
  const m = str(data && data.error && data.error.message || data && data.message);
  if (/credit balance|billing/i.test(m)) return "Your Claude balance is empty. Add credit at platform.claude.com/settings/billing, then try again.";
  if (status === 401) return "Claude did not accept your key. Check ANTHROPIC_API_KEY in Netlify, or make a new key at platform.claude.com/settings/keys.";
  if (status === 403) return "Claude refused this key. Check it at platform.claude.com/settings/keys.";
  if (status === 404) return `Claude does not know the model "${env("CLAUDE_MODEL", DEFAULT_MODEL)}". Remove CLAUDE_MODEL in Netlify, or set it to claude-haiku-5-5.`;
  if (status === 429) return "Claude is rate limiting you. Wait a minute and try again.";
  if (status === 529 || status >= 500) return "Claude is busy at the moment. Try again in a minute.";
  return "";
}

// "Check my setup" in Settings: is each thing the app depends on working? Each check says what is wrong and where to fix it.
export async function setupCheck() {
  const claudeUrl = "https://platform.claude.com/settings/keys";
  const pin = async () => {
    const n = pinEnv().length;
    return n >= 12 ? { ok: true, msg: "Your passphrase is long enough." }
      : { ok: false, msg: n ? "Your passphrase is short. Use 12 or more characters." : "ACCESS_PIN is not set.", fix: { text: "Change ACCESS_PIN in Netlify", url: "https://app.netlify.com" } };
  };
  const discogs = async () => {
    const fix = { text: "Make a Discogs token", url: "https://www.discogs.com/settings/developers" };
    if (!env("DISCOGS_TOKEN")) return { ok: false, msg: "DISCOGS_TOKEN is not set in Netlify.", fix };
    try {
      const { status, data } = await httpJson("https://api.discogs.com/oauth/identity", { headers: discogsHeaders(), timeoutMs: 8000 });
      if (status === 200 && data.username) return { ok: true, msg: "Connected to Discogs as " + data.username + "." };
      if (status === 401) return { ok: false, msg: "Discogs did not accept DISCOGS_TOKEN. Make a new one and paste it into Netlify.", fix };
      return { ok: false, msg: `Discogs did not answer properly: ${why(status)}. Try again in a minute.` };
    } catch (e) { return { ok: false, msg: "Could not reach Discogs. Try again in a minute." }; }
  };
  const claude = async () => {
    if (!env("ANTHROPIC_API_KEY")) return { ok: false, msg: "ANTHROPIC_API_KEY is not set in Netlify.", fix: { text: "Make a Claude key", url: claudeUrl } };
    const model = env("CLAUDE_MODEL", DEFAULT_MODEL);
    try {
      const { status, data } = await httpJson("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": env("ANTHROPIC_API_KEY"), "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: { model, max_tokens: 1, messages: [{ role: "user", content: "Hi" }] },
        timeoutMs: 12000,
      });
      if (status === 200) return { ok: true, msg: "Your Claude key works and has credit. Photos are read with " + model + "." };
      const m = claudeProblem(status, data) || `Claude did not answer properly: ${why(status)}.`;
      const fix = /balance/i.test(m) ? { text: "Add Claude credit", url: "https://platform.claude.com/settings/billing" } : { text: "Check your Claude key", url: claudeUrl };
      return { ok: false, msg: m, fix };
    } catch (e) { return { ok: false, msg: "Could not reach Claude. Try again in a minute." }; }
  };
  const saving = async () => {
    await guardNote();
    return { ok: true, msg: "Your records are saving normally." };
  };
  const [a, b, c, d] = await Promise.all([pin(), discogs(), claude(), saving()]);
  const checks = [{ id: "claude", label: "Claude (reads the photos)", ...c }, { id: "discogs", label: "Discogs", ...b }, { id: "pin", label: "Passphrase", ...a }, { id: "saving", label: "Saving", ...d }];
  // Not a test: a pointer for sellers, shown only until a Click & Drop key is set
  if (!env("CLICKDROP_API_KEY")) checks.push({ id: "posting", label: "Selling and posting (optional)", ok: true, msg: "Sell on Discogs? Connect Click & Drop to send orders in one tap.", fix: { text: "Show me how", url: "https://github.com/dommoir/recordscan/blob/main/docs/MANUAL.md#click--drop-direct-optional" } });
  return { checks };
}

async function readLabel(images) {
  if (!images || !images.length) throw new ApiError("No photo received.", 400);
  const content = images.slice(0, 4).map((b64) => ({
    type: "image",
    source: { type: "base64", media_type: "image/jpeg", data: b64 },
  }));
  content.push({ type: "text", text: READ_PROMPT });

  const { status, data } = await httpJson("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": env("ANTHROPIC_API_KEY"),
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: {
      model: env("CLAUDE_MODEL", DEFAULT_MODEL),
      max_tokens: 2000,
      messages: [{ role: "user", content }],
    },
  });
  if (status !== 200) {
    const msg = (data.error && data.error.message) || data.message || "Unknown error";
    throw new ApiError(claudeProblem(status, data) || `Claude could not read the photo: ${why(status)}.`);
  }
  const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  const parsed = parseLabelJson(text);
  if (parsed) await countScan();
  if (!parsed) {
    // Say why, so a repeat is easy to diagnose: no text at all usually means the reply ran out of room
    const why = `${data.stop_reason || "no stop reason"}, ${text.length} characters`;
    throw new ApiError(`Claude returned something unreadable (${why}). Try again, or try another photo.`);
  }
  const out = {};
  for (const k of ["artist", "title", "label", "catno", "year", "country", "format", "notes"]) out[k] = str(parsed[k]);
  const kind = str(parsed.kind).toLowerCase();
  out.kind = ["label", "barcode", "sleeve", "mixed"].includes(kind) ? kind : "";
  // The digits are checked, so a misread one is caught instead of searched for
  out.barcode = cleanBarcode(parsed.barcode);
  const seen = str(parsed.barcode).replace(/\D/g, "");
  out.barcode_note = !out.barcode && seen.length >= 6 ? "A barcode was seen, but its digits did not check out, so it was not used. Retake it closer, or type the number." : "";
  return out;
}

// ---------------------------------------------------------------- barcodes

// The last digit of a barcode is a check digit: weighting the digits 3, 1, 3, 1 from the right makes the total a multiple of ten.
// That catches a digit read wrongly from a photo (UPC-A is 12 digits, EAN-13 is 13, EAN-8 is 8).
export function barcodeOk(d) {
  if (!/^\d+$/.test(d) || ![8, 12, 13].includes(d.length)) return false;
  const digits = d.split("").map(Number), check = digits.pop();
  let sum = 0;
  digits.reverse().forEach((n, i) => { sum += n * (i % 2 === 0 ? 3 : 1); });
  return (10 - (sum % 10)) % 10 === check;
}
export function cleanBarcode(v) {
  const d = str(v).replace(/\D/g, "");
  return barcodeOk(d) ? d : "";
}
// A 12-digit UPC is the same as a 13-digit EAN with a 0 in front, and Discogs may hold either
export function barcodeVariants(code) {
  if (code.length === 12) return [code, "0" + code];
  if (code.length === 13 && code[0] === "0") return [code, code.slice(1)];
  return [code];
}

// ---------------------------------------------------------------- discogs

const slim = (r) => ({
  id: r.id,
  title: r.title,
  year: r.year,
  country: r.country,
  format: (r.format || []).slice(0, 3).join(", "),
  label: (r.label || []).slice(0, 2).join(", "),
  catno: r.catno,
  thumb: r.thumb || r.cover_image || "",
  cover: r.cover_image || "",
});

// The pictures of a release (front, back, label shots), for zooming. Only Discogs' own image hosts are passed on.
const cleanImages = (list) => {
  const out = [];
  for (const i of Array.isArray(list) ? list : []) {
    const u = str(i && (i.uri || i.uri150));
    if (/^https:\/\/[a-z0-9.-]*\.discogs\.com\//i.test(u)) out.push({ u, t: str(i.type).slice(0, 12) });
    if (out.length >= 8) break;
  }
  return out;
};

async function searchRaw(params) {
  const q = new URLSearchParams({ ...params, type: "release", per_page: "8" });
  const { status, data } = await httpJson("https://api.discogs.com/database/search?" + q, {
    headers: discogsHeaders(),
  });
  if (status !== 200) throw new ApiError(`Discogs search failed: ${why(status)}.${theirWords(data)}`);
  return data.results || [];
}

async function discogsSearch(f) {
  const artist = str(f.artist);
  const title = str(f.title);
  const catno = str(f.catno);

  // A barcode is the most exact way in. Try the barcode search, then the general search as a fallback. A failure here never stops the rest.
  const typed = str(f.barcode).replace(/\D/g, "");
  const code = cleanBarcode(f.barcode);
  let bcRows = [];
  if (code) {
    const variants = barcodeVariants(code);
    const quiet = (p) => searchRaw(p).catch(() => []);
    bcRows = (await Promise.all(variants.map((v) => quiet({ barcode: v })))).flat();
    if (!bcRows.length) bcRows = (await Promise.all(variants.map((v) => quiet({ q: v })))).flat();
  }

  const jobs = [];
  if (catno) jobs.push(searchRaw({ catno }));
  if (artist || title) {
    const p = {};
    if (artist) p.artist = artist;
    if (title) p.release_title = title;
    jobs.push(searchRaw(p));
  }
  const groups = await Promise.all(jobs);

  const seen = new Set();
  const results = [];
  const add = (rows, bc) => {
    for (const r of rows) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        results.push(bc ? { ...slim(r), bc: true } : slim(r));
      }
    }
  };
  add(bcRows, true);
  groups.forEach((g) => add(g, false));
  if (!results.length && (artist || title)) add(await searchRaw({ q: `${artist} ${title}`.trim() }), false);
  const hits = results.filter((r) => r.bc).length;
  const barcode = code ? { code, hits } : null;
  const note = !code && typed.length >= 6 ? "That barcode does not check out (a digit may be wrong), so it was not used." : "";
  return { results: results.slice(0, 12), barcode, note };
}

async function discogsDetail(rid) {
  const cur = env("CURRENCY", "GBP");
  const [relRes, psRes] = await Promise.all([
    httpJson(`https://api.discogs.com/releases/${rid}?curr_abbr=${cur}`, { headers: discogsHeaders() }),
    // Price suggestions need seller settings on the Discogs account. Fail quietly.
    httpJson(`https://api.discogs.com/marketplace/price_suggestions/${rid}`, { headers: discogsHeaders() }).catch(
      () => ({ status: 0, data: {} })
    ),
  ]);
  if (relRes.status !== 200)
    throw new ApiError(`Discogs release lookup failed (${relRes.status}): ${relRes.data.message || ""}`);
  const rel = relRes.data;

  const formats = [];
  for (const f of rel.formats || []) {
    formats.push(f.name || "");
    for (const d of f.descriptions || []) formats.push(d);
  }
  const labels = rel.labels || [];
  const community = rel.community || {};

  const out = {
    id: rid,
    master_id: rel.master_id ? String(rel.master_id) : "",
    url: rel.uri || "",
    artist: (rel.artists || []).map((a) => cleanName(a.name)).join(", "),
    title: rel.title || "",
    year: rel.year || "",
    country: rel.country || "",
    label: labels.slice(0, 2).map((l) => cleanName(l.name)).join(", "),
    catno: labels.slice(0, 2).map((l) => l.catno).filter(Boolean).join(", "),
    format: formats.filter(Boolean).join(", "),
    lowest_price: rel.lowest_price ?? null,
    num_for_sale: rel.num_for_sale ?? null,
    have: community.have ?? null,
    want: community.want ?? null,
    currency: cur,
    suggested_vgplus: null,
    thumb: rel.thumb || "",
    images: cleanImages(rel.images),
    genres: Array.isArray(rel.genres) ? rel.genres : [],
    styles: Array.isArray(rel.styles) ? rel.styles : [],
    videos: (Array.isArray(rel.videos) ? rel.videos : [])
      .filter((v) => v && /^https?:\/\//i.test(String(v.uri || "")))
      .slice(0, 8)
      .map((v) => ({ uri: String(v.uri), title: String(v.title || "").slice(0, 120), duration: Number(v.duration) || 0 })),
  };

  if (psRes.status === 200 && psRes.data && typeof psRes.data === "object") {
    // Every grade Discogs suggests a price for, best first, for the prices pop-up
    const order = ["(M)", "(NM", "(VG+)", "(VG)", "(G+)", "(G)", "(F)", "(P)"];
    out.grades = Object.entries(psRes.data)
      .filter(([, v]) => v && typeof v.value === "number")
      .map(([g, v]) => ({ g, v: Math.round(v.value * 100) / 100, c: v.currency || cur }))
      .sort((a, b) => order.findIndex((k) => a.g.includes(k)) - order.findIndex((k) => b.g.includes(k)));
    for (const [key, val] of Object.entries(psRes.data)) {
      if (key.includes("(VG+)") && val && typeof val.value === "number") {
        out.suggested_vgplus = Math.round(val.value * 100) / 100;
        out.suggested_currency = val.currency || cur;
      }
    }
  }
  return out;
}

let usernameCache = null;
async function discogsUsername() {
  if (!usernameCache) {
    const { status, data } = await httpJson("https://api.discogs.com/oauth/identity", { headers: discogsHeaders() });
    if (status !== 200) throw new ApiError(`Could not confirm your Discogs username: ${why(status)}.`);
    usernameCache = data.username;
  }
  return usernameCache;
}

// Discogs keeps a condition and a notes field on each copy in your collection. These write to them.
let fieldsCache = null;
async function collectionFields() {
  if (fieldsCache && Date.now() - fieldsCache.at < 3600000) return fieldsCache.list;
  const user = await discogsUsername();
  const { status, data } = await httpJson(`https://api.discogs.com/users/${user}/collection/fields`, { headers: discogsHeaders() });
  if (status !== 200) throw new ApiError(`Could not read your Discogs collection fields: ${why(status)}.`);
  fieldsCache = { at: Date.now(), list: data.fields || [] };
  return fieldsCache.list;
}

// Our grades are shorter than Discogs's. Find the exact option Discogs offers for the same grade.
function conditionOption(field, condition) {
  if (!field || !Array.isArray(field.options)) return "";
  if (condition === "Generic" || condition === "No cover") {
    return field.options.find((o) => o.toLowerCase() === condition.toLowerCase()) || "";
  }
  const mapped = DISCOGS_CONDITION[condition];
  if (!mapped) return "";
  if (field.options.includes(mapped)) return mapped;
  const abbr = (mapped.match(/\(([^)]*)\)/) || [])[1];
  return abbr ? field.options.find((o) => o.includes("(" + abbr + ")")) || "" : "";
}

async function setInstanceFields(rid, iid, condition, sleeve, notes) {
  const user = await discogsUsername();
  const fields = await collectionFields();
  const media = fields.find((f) => f.name === "Media Condition");
  const sleeveField = fields.find((f) => f.name === "Sleeve Condition");
  const notesField = fields.find((f) => f.name === "Notes");
  const jobs = [];
  const opt = conditionOption(media, condition);
  const sopt = conditionOption(sleeveField, sleeve);
  if (media && opt) jobs.push([media.id, opt]);
  if (sleeveField && sopt) jobs.push([sleeveField.id, sopt]);
  if (notesField && notes) jobs.push([notesField.id, notes]);
  if (!jobs.length) return "none";
  const done = await Promise.all(
    jobs.map(([id, value]) =>
      httpJson(`https://api.discogs.com/users/${user}/collection/folders/1/releases/${rid}/instances/${iid}/fields/${id}`, {
        method: "POST", headers: discogsHeaders(true), body: { value },
      }).then((r) => r.status === 200 || r.status === 204).catch(() => false)
    )
  );
  const ok = done.filter(Boolean).length;
  return ok === jobs.length ? "saved" : ok ? "partial" : "failed";
}

async function addToCollection(rid, extra = {}) {
  const user = await discogsUsername();
  const { status, data } = await httpJson(
    `https://api.discogs.com/users/${user}/collection/folders/1/releases/${rid}`,
    { method: "POST", headers: discogsHeaders(true), body: {} }
  );
  if (status !== 200 && status !== 201) return { status: `failed (${status})`, fields: "none" };
  let fields = "none";
  if ((extra.condition || extra.sleeve || extra.notes) && data && data.instance_id) {
    try {
      fields = await setInstanceFields(rid, data.instance_id, extra.condition, extra.sleeve, extra.notes);
    } catch {
      fields = "failed";
    }
  }
  return { status: "added", fields };
}

// How many copies of a release are already in the Discogs collection (null if Discogs would not say)
async function collectionCopies(rid) {
  const user = await discogsUsername();
  const { status, data } = await httpJson(`https://api.discogs.com/users/${user}/collection/releases/${rid}`, {
    headers: discogsHeaders(),
  });
  if (status === 200) {
    const n = data.pagination && typeof data.pagination.items === "number" ? data.pagination.items : (data.releases || []).length;
    return n;
  }
  if (status === 404) return 0;
  return null;
}

// Remove one copy from the Discogs collection. The folder is looked up from Discogs itself.
async function removeCopy(rid, iid) {
  if (!rid) throw new ApiError("Refresh the collection first, then try again.", 400);
  const user = await discogsUsername();
  const found = await httpJson(`https://api.discogs.com/users/${user}/collection/releases/${rid}`, {
    headers: discogsHeaders(),
  });
  if (found.status !== 200) throw new ApiError(`Discogs could not find that release in your collection (${found.status}).`, 404);
  const list = found.data.releases || [];
  let inst;
  if (iid) inst = list.find((x) => String(x.instance_id) === String(iid));
  else if (list.length === 1) inst = list[0];
  else throw new ApiError("Refresh the collection first, then try again.", 400);
  if (!inst) throw new ApiError("That copy is no longer in your collection. Refresh the collection and try again.", 404);
  const del = await httpJson(
    `https://api.discogs.com/users/${user}/collection/folders/${inst.folder_id}/releases/${rid}/instances/${inst.instance_id}`,
    { method: "DELETE", headers: discogsHeaders() }
  );
  if (del.status !== 204 && del.status !== 200) {
    throw new ApiError(`Discogs would not remove it (${del.status}): ${del.data.message || ""}`);
  }
  return { removed: true };
}

// ---------------------------------------------------------------- the Sold folder on Discogs
// A copy that sells is moved to a Sold folder instead of being removed, so it stays a record in your collection. A return moves it back.

const readSoldFolder = async () => (await store().get("soldfolder", { type: "json" })) || null;
const saveSoldFolder = (id) => store().setJSON("soldfolder", { id });

// The Sold folder's number. Looked up from Discogs by name, made if it is not there, and remembered.
async function soldFolderId(create, fresh) {
  if (!fresh) { const c = await readSoldFolder(); if (c && c.id) return Number(c.id); }
  const user = await discogsUsername();
  const list = await httpJson(`https://api.discogs.com/users/${user}/collection/folders`, { headers: discogsHeaders() });
  if (list.status !== 200) throw new ApiError(`Discogs would not list your folders (${list.status}).`);
  const found = (list.data.folders || []).find((f) => str(f.name).toLowerCase() === "sold");
  if (found) { await saveSoldFolder(found.id); return Number(found.id); }
  if (!create) return 0;
  const made = await httpJson(`https://api.discogs.com/users/${user}/collection/folders`, { method: "POST", headers: discogsHeaders(true), body: { name: "Sold" } });
  if (made.status !== 200 && made.status !== 201) throw new ApiError(`Discogs would not make a Sold folder (${made.status}): ${(made.data && made.data.message) || ""}`);
  await saveSoldFolder(made.data.id);
  return Number(made.data.id);
}

// Move one copy to the Sold folder (to: "sold"), or to a folder by number. The copy's folder is looked up from Discogs itself.
async function moveCopy(rid, iid, to) {
  if (!rid) throw new ApiError("Refresh the collection first, then try again.", 400);
  const user = await discogsUsername();
  const found = await httpJson(`https://api.discogs.com/users/${user}/collection/releases/${rid}`, { headers: discogsHeaders() });
  if (found.status !== 200) throw new ApiError(`Discogs could not find that release in your collection (${found.status}).`, 404);
  const list = found.data.releases || [];
  let inst;
  if (iid) inst = list.find((x) => String(x.instance_id) === String(iid));
  else if (list.length === 1) inst = list[0];
  else throw new ApiError("Refresh the collection first, then try again.", 400);
  if (!inst) throw new ApiError("That copy is no longer in your collection. Refresh the collection and try again.", 404);
  const sold = to === "sold";
  let folder = sold ? await soldFolderId(true) : Number(to) || 1;
  const go = (f) => httpJson(`https://api.discogs.com/users/${user}/collection/folders/${inst.folder_id}/releases/${rid}/instances/${inst.instance_id}`, { method: "POST", headers: discogsHeaders(true), body: { folder_id: f } });
  if (Number(inst.folder_id) === folder) return { ok: true, moved: false, folder, from: Number(inst.folder_id), soldFolder: sold ? folder : ((await readSoldFolder()) || {}).id || 0 };
  let mv = await go(folder);
  if (sold && (mv.status === 404 || mv.status === 400)) { folder = await soldFolderId(true, true); mv = await go(folder); }   // the remembered folder may have been deleted on Discogs
  if (mv.status !== 204 && mv.status !== 200) throw new ApiError(`Discogs would not move it (${mv.status}): ${(mv.data && mv.data.message) || ""}`);
  return { ok: true, moved: true, folder, from: Number(inst.folder_id), soldFolder: sold ? folder : ((await readSoldFolder()) || {}).id || 0 };
}

// ---------------------------------------------------------------- collection (read from Discogs)

function collItem(r) {
  const b = r.basic_information || {};
  const lab = (b.labels || [])[0] || {};
  const fmt = (b.formats || [])[0] || {};
  return {
    id: b.id || r.id,
    iid: r.instance_id || 0,
    a: (b.artists || []).map((x) => cleanName(x.name)).join(", "),
    t: b.title || "",
    y: b.year || "",
    l: cleanName(lab.name || ""),
    c: lab.catno || "",
    f: [fmt.name, ...(fmt.descriptions || [])].filter(Boolean).join(", "),
    th: b.thumb || "",
    fo: r.folder_id || 0,
    d: r.date_added || "",
    g: Array.isArray(b.genres) ? b.genres : [],
    s: Array.isArray(b.styles) ? b.styles : [],
  };
}

async function collectionPage(page) {
  const user = await discogsUsername();
  const p = Math.max(1, parseInt(page, 10) || 1);
  const { status, data } = await httpJson(
    `https://api.discogs.com/users/${user}/collection/folders/0/releases?per_page=100&page=${p}&sort=added&sort_order=desc`,
    { headers: discogsHeaders() }
  );
  if (status === 429) throw new ApiError("Discogs asked us to slow down.", 429);
  if (status !== 200) throw new ApiError(`Discogs collection failed: ${why(status)}.${theirWords(data)}`);
  const pg = data.pagination || {};
  return {
    page: pg.page || p,
    pages: pg.pages || 1,
    total: pg.items || 0,
    items: (data.releases || []).map(collItem),
  };
}

async function collectionValue() {
  const user = await discogsUsername();
  const { status, data } = await httpJson(`https://api.discogs.com/users/${user}/collection/value`, {
    headers: discogsHeaders(),
  });
  if (status !== 200) throw new ApiError(`Discogs value lookup failed: ${why(status)}.${theirWords(data)}`);
  return { minimum: data.minimum, median: data.median, maximum: data.maximum };
}

// ---------------------------------------------------------------- log (Netlify Blobs)

// Strong consistency: every read sees the latest write. The default can serve a version up to a minute old,
// which hides new entries and lets a quick second save overwrite the first.
// Sold records stay in the log for the record, but drop out of counts, locations and duplicate checks.
const isActive = (r) => r.status !== "sold";
// Wants is a location in the app, but records in it are not owned: they stay out of totals, stock and selling.
const WANTS_LOC = "Wants";
const isWant = (r) => r.status === "want";
const isOwned = (r) => isActive(r) && !isWant(r);

const store = () => getStore({ name: "recordscan", consistency: "strong" });

// Saving without losing someone else's save. Every request reads the whole log and writes it back, so two saves at once used to overwrite each other.
// Now a read remembers the version it saw, and the write only goes through if the log is still that version. If it is not, the whole request is run again
// on the newer log (see the handler at the bottom). Anything already done on Discogs in that request is remembered with once(), so it is not done twice.
class LogConflict extends Error {}
const logCtx = new AsyncLocalStorage();
const logTags = new WeakMap();   // the rows array -> the version it was read at

async function once(key, fn) {
  const c = logCtx.getStore();
  if (!c) return fn();
  if (!(key in c.memo)) c.memo[key] = await fn();
  return c.memo[key];
}

async function readLog() {
  const got = await store().getWithMetadata("log", { type: "json" });
  const rows = got && Array.isArray(got.data) ? got.data : [];
  const etag = got && got.etag ? got.etag : "";
  logTags.set(rows, etag);
  const c = logCtx.getStore();
  if (c) c.etag = etag;
  // Every copy needs its own key (release + logged_at). Old logs can hold two copies saved in the same minute: give the later ones their own second.
  if (fixStamps(rows)) { try { await saveLog(rows); } catch (e) { if (!(e instanceof LogConflict)) throw e; } }
  return rows;
}

async function saveLog(rows) {
  const c = logCtx.getStore();
  const etag = logTags.has(rows) ? logTags.get(rows) : c ? c.etag : undefined;
  if (etag === undefined) { await store().setJSON("log", rows); return; }   // nothing was read first, so there is nothing to compare with
  const res = await store().setJSON("log", rows, etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
  if (res && typeof res.modified === "boolean") {
    if (!res.modified) throw new LogConflict("The log changed while saving.");
    logTags.delete(rows);
    if (c) c.etag = res.etag || undefined;
    if (res.etag) logTags.set(rows, res.etag);
  }
}

// Does this copy of @netlify/blobs honour conditional writes? Asked once. If not, saves still work but are not protected, and the page says so.
let guardKnown = null;
async function guardNote() {
  if (guardKnown === null) {
    try {
      await store().setJSON("probe", { t: 1 }, { onlyIfNew: true });
      const again = await store().setJSON("probe", { t: 1 }, { onlyIfNew: true });
      guardKnown = !!(again && again.modified === false);
    } catch { guardKnown = false; }
  }
  return guardKnown ? "" : " - save guard off";
}

// logged_at is how a copy is told apart, and it only has minutes. A second copy of the same release in the same minute gets the next free second.
function uniqueStamp(rows, rid, stamp) {
  const taken = new Set(rows.filter((r) => r.discogs_id === rid).map((r) => r.logged_at));
  if (!taken.has(stamp)) return stamp;
  for (let i = 0; i < 60; i++) {
    const t = stamp.slice(0, 16) + ":" + String(i).padStart(2, "0");
    if (!taken.has(t)) return t;
  }
  return stamp + "~" + randomBytes(2).toString("hex");
}

function fixStamps(rows) {
  const seen = new Set();
  let changed = false;
  for (const r of rows) {
    const k = r.discogs_id + "|" + r.logged_at;
    if (r.discogs_id && seen.has(k)) {
      r.logged_at = uniqueStamp(rows.filter((x) => x !== r), r.discogs_id, str(r.logged_at));
      changed = true;
    }
    seen.add(r.discogs_id + "|" + r.logged_at);
  }
  return changed;
}

// Digital copy tracker. One status per release (not per copy), keyed by Discogs release id: { "123": { s: "have", r: "Beatport" } }.
// No entry means No status.
const DIG_STATUS = ["need", "have", "vinyl", "skip"];
const DIG_SOURCE = ["Beatport", "Bandcamp", "Traxsource", "My rip", "Other"];
const DIG_LABEL = { need: "Need", have: "Have", vinyl: "Vinyl only", skip: "Skip" };

async function readDigital() {
  const m = await store().get("digital", { type: "json" });
  return m && typeof m === "object" && !Array.isArray(m) ? m : {};
}

async function setDigital(body) {
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map((x) => String(x)))].filter((x) => /^\d{1,12}$/.test(x)) : [];
  if (!ids.length) throw new ApiError("No records chosen.", 400);
  if (ids.length > 5000) throw new ApiError("That is too many records at once.", 400);
  const status = str(body.status);
  if (status && !DIG_STATUS.includes(status)) throw new ApiError("Unknown digital status.", 400);
  const source = body.source === undefined || body.source === null ? undefined : str(body.source);
  if (source && !DIG_SOURCE.includes(source)) throw new ApiError("Unknown source.", 400);
  const map = await readDigital();
  let changed = 0;
  for (const id of ids) {
    if (!status) {
      if (map[id]) { delete map[id]; changed++; }
      continue;
    }
    const cur = map[id] || {};
    const next = { s: status };
    if (status === "have") {
      const src = source === undefined ? cur.r : source;
      if (src) next.r = src;
    }
    if (cur.s !== next.s || cur.r !== next.r) { map[id] = next; changed++; }
  }
  await store().setJSON("digital", map);
  return { ok: true, changed };
}

function ukStamp() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t).value;
  return `${g("year")}-${g("month")}-${g("day")} ${g("hour")}:${g("minute")}`;
}

async function saveRow(p) {
  const rel = p.release || {};
  const rid = str(rel.id);
  const blank = (v) => (v === null || v === undefined ? "" : v);

  const row = {
    logged_at: ukStamp(),
    location: str(p.location),
    artist: str(rel.artist),
    title: str(rel.title),
    label: str(rel.label),
    catno: str(rel.catno),
    year: blank(rel.year),
    country: str(rel.country),
    format: str(rel.format),
    condition: str(p.condition),
    sleeve_condition: SLEEVE_CONDITIONS.includes(str(p.sleeve_condition)) ? str(p.sleeve_condition) : "",
    notes: str(p.notes),
    ask_price: p.ask_price === undefined || p.ask_price === null || p.ask_price === "" ? "" : parsePrice(p.ask_price),
    discogs_id: rid,
    discogs_url: str(rel.url),
    lowest_price: blank(rel.lowest_price),
    num_for_sale: blank(rel.num_for_sale),
    suggested_vgplus: blank(rel.suggested_vgplus),
    have: blank(rel.have),
    want: blank(rel.want),
    currency: str(rel.currency),
    in_discogs_collection: "",
    status: "",
    sold_at: "",
    sold_order: "", sold_date: "", sold_price: "", sold_currency: "", sold_buyer: "", sold_fee: "", sold_track: "", sold_edited: "", sold_from: "", sold_folder: "", sold_history: "", returned_at: "", thumb: "",
    priced_at: "",
    genres: Array.isArray(rel.genres) ? rel.genres.join("; ") : str(rel.genres),
    styles: Array.isArray(rel.styles) ? rel.styles.join("; ") : str(rel.styles),
  };

  row.priced_at = row.logged_at;

  const rows = await readLog();
  if (rid && !p.allow_duplicate) {
    const wantingIt = row.location === WANTS_LOC;
    if (wantingIt && rows.some((r) => r.discogs_id === rid && isWant(r))) throw new ApiError("Already on your wants.", 409);
    const existing = wantingIt ? [] : rows.filter((r) => r.discogs_id === rid && isOwned(r));
    if (existing.length) {
      const where = [...new Set(existing.map((r) => r.location).filter(Boolean))].join(", ");
      throw new ApiError(
        `Already logged${where ? " at " + where : ""}. Tap "Log another copy" if you really have a second one.`,
        409
      );
    }
  }

  const toWants = row.location === WANTS_LOC;
  if (toWants) { row.status = "want"; row.condition = ""; row.sleeve_condition = ""; row.ask_price = ""; }
  let fieldsState = "none";
  if (rid && !toWants) {   // a record on a shelf is always in your Discogs collection
    try {
      const have = p.allow_duplicate ? 0 : await once("have", () => collectionCopies(rid));
      if (have > 0) {
        row.in_discogs_collection = "already there";
      } else {
        const added = await once("add", () => addToCollection(rid, { condition: str(p.condition), sleeve: str(p.sleeve_condition), notes: commentsOf(p.notes) }));
        row.in_discogs_collection = added.status;
        fieldsState = added.fields;
      }
    } catch (e) {
      row.in_discogs_collection = `failed (${e.message})`;
    }
  }

  // Wants goes on your Discogs wantlist as well. Buying it (logging it anywhere else) takes it off the wants again.
  let wanted = "";
  if (toWants && rid) {
    try { await wantsSet({ id: rid, master: p.master, title: [row.artist, row.title].filter(Boolean).join(" - "), add: true, keepLog: true }); wanted = "added"; }
    catch (e) { wanted = "failed (" + e.message + ")"; }
  }
  let boughtOff = false;
  if (!toWants && rid) {
    const had = rows.filter((r) => r.discogs_id === rid && isWant(r));
    if (had.length) {
      for (const r of had) rows.splice(rows.indexOf(r), 1);
      boughtOff = true;
      try { await wantsSet({ id: rid, add: false, keepLog: true }); } catch (e) { boughtOff = "failed"; }
    }
  }
  row.logged_at = uniqueStamp(rows, rid, row.logged_at);
  row.priced_at = row.priced_at || row.logged_at;
  rows.push(row);
  await saveLog(rows);
  const copies = rid ? rows.filter((r) => r.discogs_id === rid && isOwned(r)).length : 0;
  return { saved: true, total: rows.filter(isOwned).length, copies, collection: row.in_discogs_collection, fields: fieldsState, id: rid, at: row.logged_at, wanted, bought: boughtOff };
}

async function removeLogRow(id, at) {
  const rows = await readLog();
  // Without a named entry, never pick a Wants entry: it is not a copy you own
  const i = rows.findIndex((r) => r.discogs_id === String(id) && (at ? isActive(r) && r.logged_at === at : isOwned(r)));
  if (i === -1) throw new ApiError("That log entry was not found.", 404);
  rows.splice(i, 1);
  await saveLog(rows);
  return { removed: true, total: rows.filter(isOwned).length };
}

// ---------------------------------------------------------------- locations: rename one, or take it off its records

const tidyLoc = (v) => str(v).replace(/\s+/g, " ").trim();

// A location is only the name written on records, so renaming it rewrites that name on every record that has it, sold ones too (where it lived).
// If another spelling already exists the two would become one place, which is a merge and has to be asked for.
async function renameLocation(from, to, merge) {
  const a = tidyLoc(from), b = tidyLoc(to);
  if (!a) throw new ApiError("Choose a location to rename.", 400);
  if (!b) throw new ApiError("Type the new name.", 400);
  if (b.length > 80) throw new ApiError("That is too long. Keep it under 80 characters.", 400);
  if (a === b) throw new ApiError("That is already its name.", 400);
  if (a === WANTS_LOC || b.toLowerCase() === WANTS_LOC.toLowerCase()) throw new ApiError("Wants is a built-in location, so it cannot be renamed or merged.", 400);
  const rows = await readLog();
  const mine = rows.filter((r) => str(r.location) === a);
  if (!mine.length) throw new ApiError("No record has that location.", 404);
  const clash = rows.filter((r) => isActive(r) && str(r.location) !== a && str(r.location).toLowerCase() === b.toLowerCase());
  if (clash.length && !merge) {
    throw new ApiError(`${str(clash[0].location)} already exists, with ${clash.length} ${clash.length === 1 ? "record" : "records"}. Renaming would merge the two.`, 409);
  }
  const target = clash.length ? str(clash[0].location) : b;   // the spelling that already exists wins, so a place is never written two ways
  for (const r of mine) r.location = target;
  for (const r of rows) if (str(r.sold_from) === a) r.sold_from = target;
  await saveLog(rows);
  return { renamed: mine.length, to: target, merged: clash.length > 0 };
}

// Deleting a location deletes no record: the records you still own just have no location. Sold records keep where they lived.
async function deleteLocation(name) {
  const a = tidyLoc(name);
  if (!a) throw new ApiError("Choose a location to delete.", 400);
  if (a === WANTS_LOC) throw new ApiError("Wants is a built-in location, so it cannot be deleted.", 400);
  const rows = await readLog();
  let cleared = 0;
  for (const r of rows) if (isActive(r) && str(r.location) === a) { r.location = ""; cleared++; }
  if (cleared) await saveLog(rows);
  return { cleared };
}

// ---------------------------------------------------------------- postal tracking

const s10Shape = (n) => /^[A-Z]{2}\d{9}[A-Z]{2}$/.test(n);
// As printed, tidied: upper case, no spaces, dashes kept (one at a time, none at the ends). A Royal Mail style number is kept without any separators.
export function cleanTracking(v) {
  const t = str(v).toUpperCase().replace(/[^A-Z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
  const bare = t.replace(/-/g, "");
  return s10Shape(bare) ? bare : t;
}
const trackLength = (n) => n.replace(/-/g, "").length;

// UPU S10: two letters, eight digits, a check digit, two letters for the country. Royal Mail tracked items use it, so a digit read wrongly
// from a photo is caught. The check digit is 11 minus the weighted sum of the eight digits, taken mod 11 (10 becomes 0, 11 becomes 5).
export function s10Ok(n) {
  const m = /^[A-Z]{2}(\d{8})(\d)[A-Z]{2}$/.exec(n);
  if (!m) return false;
  const w = [8, 6, 4, 2, 3, 5, 9, 7];
  const sum = m[1].split("").reduce((t, d, i) => t + Number(d) * w[i], 0);
  let c = 11 - (sum % 11);
  if (c === 10) c = 0;
  else if (c === 11) c = 5;
  return c === Number(m[2]);
}

// valid is true or false for an S10 number, and null for any other kind, which cannot be checked
export function trackingInfo(raw) {
  const number = cleanTracking(raw);
  const s10 = s10Shape(number);
  return { number, s10, valid: s10 ? s10Ok(number) : null, carrier: s10 && number.endsWith("GB") ? "Royal Mail" : "", length: trackLength(number) };
}

// Keeps a tracking number with an order, and with the records of that order that are already marked sold. Nothing is sent to Discogs.
async function setTracking(oid, number, force) {
  const doc = await readSales();
  const o = doc.orders[str(oid)];
  if (!o) throw new ApiError("That order was not found.", 404);
  if (!str(number).trim()) {
    delete o.trk;
    delete o.trk_at;
  } else {
    const t = trackingInfo(number);
    if (t.length < 8 || t.length > 30) throw new ApiError("A tracking number is 8 to 30 letters and digits.", 400);
    if (t.s10 && !t.valid && !force) throw new ApiError("That does not check out, so a digit may be wrong. Check it against the label.", 400);
    o.trk = t.number;
    o.trk_at = ukStamp();
  }
  await saveSales(doc);
  const rows = await readLog();
  let updated = 0;
  for (const r of rows) if (r.sold_order === str(oid)) { r.sold_track = o.trk || ""; updated++; }
  if (updated) await saveLog(rows);
  return { ok: true, order: { id: str(oid), trk: o.trk || "", trk_at: o.trk_at || "", ...trackingInfo(o.trk || "") }, updated };
}

// The label is not assumed to be Royal Mail. The tracking number is the one beside the word Tracking, or under the barcode, copied as printed.
const TRACK_PROMPT =
  "This is a photo of a postage label. Find its tracking number and reply with JSON only, no other text: " +
  '{"tracking": ""}. The tracking number is the one printed beside the word Tracking (or Track), or in text under the barcode. ' +
  "On the labels this is used on it is 16 letters and digits in groups separated by dashes. Copy it exactly as printed, keeping the dashes, with no spaces. " +
  "Ignore every other number on the label: order numbers, customer references, postcodes, phone numbers, weights and dates. " +
  "Read every character. If any character is unclear, or there is no tracking number, return an empty string. Never guess a character.";

async function readTracking(image) {
  if (!image) throw new ApiError("No photo received.", 400);
  const { status, data } = await httpJson("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env("ANTHROPIC_API_KEY"), "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: {
      model: env("CLAUDE_MODEL", DEFAULT_MODEL),
      max_tokens: 300,
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } }, { type: "text", text: TRACK_PROMPT }] }],
    },
  });
  if (status !== 200) {
    const msg = (data.error && data.error.message) || data.message || "Unknown error";
    throw new ApiError(claudeProblem(status, data) || `Claude could not read the photo: ${why(status)}.`);
  }
  const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  let raw = "";
  try { raw = str(JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim()).tracking); }
  catch { const m = /"tracking"\s*:\s*"([^"]*)"/.exec(text); raw = m ? m[1] : ""; }
  const t = trackingInfo(raw);
  return {
    ...t,
    note: !t.number ? "No tracking number could be read. Retake it closer, or type it."
      : t.s10 && !t.valid ? "A number was read, but it does not check out, so a character may be wrong. Check it against the label."
      : !t.s10 ? `Read ${t.length} characters. Check them against the label.` : "",
  };
}

// ---------------------------------------------------------------- prices and selling

const planOf = (notes) => {
  for (const t of str(notes).split(";")) {
    const x = t.trim();
    if (PLANS.includes(x)) return x;
  }
  return "";
};
const commentsOf = (notes) =>
  str(notes).split(";").map((x) => x.trim()).filter(Boolean).filter((x) => !PLANS.includes(x)).join("; ");
const priceOf = (r) => {
  const v = Number(r.ask_price) || Number(r.suggested_vgplus) || Number(r.lowest_price) || 0;
  return v ? v.toFixed(2) : "";
};

// The grades Discogs accepts in an inventory upload. Anything else is left blank for you to fill in.
const DISCOGS_CONDITION = {
  "Mint (M)": "Mint (M)",
  "Near Mint (NM)": "Near Mint (NM or M-)",
  "Very Good Plus (VG+)": "Very Good Plus (VG+)",
  "Very Good (VG)": "Very Good (VG)",
  "Good Plus (G+)": "Good Plus (G+)",
  "Good (G)": "Good (G)",
};

function csvOf(columns, rows, bom = true) {
  const esc = (v) => {
    const t = v === null || v === undefined ? "" : String(v);
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  // The byte order mark helps spreadsheets read accents, but the Discogs upload file goes without it so its first heading reads cleanly
  return (bom ? "\uFEFF" : "") + [columns.join(","), ...rows.map((r) => columns.map((c) => esc(r[c])).join(","))].join("\r\n") + "\r\n";
}

async function sellCsv(plan) {
  if (plan !== "List singly" && plan !== "Bulk lot") throw new ApiError("Choose List singly or Bulk lot.", 400);
  const rows = (await readLog())
    .filter((r) => isOwned(r) && planOf(r.notes) === plan)
    .sort((a, b) => Number(priceOf(b) || 0) - Number(priceOf(a) || 0));
  if (plan === "List singly") {
    const columns = ["release_id", "price", "media_condition", "sleeve_condition", "comments", "accept_offer", "location", "external_id", "weight", "format_quantity"];
    const data = rows.filter((r) => r.discogs_id).map((r) => ({
      release_id: r.discogs_id,
      price: priceOf(r),
      media_condition: DISCOGS_CONDITION[r.condition] || "",
      sleeve_condition: DISCOGS_SLEEVE[r.sleeve_condition] || "",
      comments: commentsOf(r.notes),
      accept_offer: "", location: r.location, external_id: "", weight: "", format_quantity: "",
    }));
    return { csv: csvOf(columns, data, false), filename: "discogs-listings.csv" };
  }
  const columns = ["artist", "title", "label", "catno", "format", "genres", "styles", "condition", "sleeve_condition", "location", "estimate", "discogs_url"];
  const data = rows.map((r) => ({
    artist: r.artist, title: r.title, label: r.label, catno: r.catno, format: r.format, genres: r.genres, styles: r.styles, condition: r.condition, sleeve_condition: r.sleeve_condition,
    location: r.location, estimate: priceOf(r), discogs_url: r.discogs_url,
  }));
  return { csv: csvOf(columns, data), filename: "bulk-lot.csv" };
}

// Refresh the price snapshot on every active log row for up to four releases.
// Discogs allows about 60 calls a minute, so the page feeds these through slowly.
async function refreshPrices(ids) {
  const list = [...new Set((ids || []).map(String))].filter(Boolean).slice(0, 4);
  if (!list.length) throw new ApiError("Nothing to refresh.", 400);
  const cur = env("CURRENCY", "GBP");
  const results = [];
  let limited = false;
  for (const rid of list) {
    const [st, ps] = await Promise.all([
      httpJson(`https://api.discogs.com/marketplace/stats/${rid}?curr_abbr=${cur}`, { headers: discogsHeaders() }).catch(() => ({ status: 0, data: {} })),
      httpJson(`https://api.discogs.com/marketplace/price_suggestions/${rid}`, { headers: discogsHeaders() }).catch(() => ({ status: 0, data: {} })),
    ]);
    if (st.status === 429 || ps.status === 429) { limited = true; break; }
    const out = { id: rid, ok: st.status === 200 };
    if (out.ok) {
      const lp = st.data.lowest_price;
      out.lowest = lp && typeof lp === "object" ? lp.value : (typeof lp === "number" ? lp : "");
      out.num = st.data.num_for_sale ?? 0;
      out.suggested = null;
      if (ps.status === 200 && ps.data && typeof ps.data === "object") {
        for (const [key, val] of Object.entries(ps.data)) {
          if (key.includes("(VG+)") && val && typeof val.value === "number") out.suggested = Math.round(val.value * 100) / 100;
        }
      }
    }
    results.push(out);
  }
  const at = ukStamp();
  if (results.some((r) => r.ok)) {
    const rows = await readLog();
    for (const r of results.filter((x) => x.ok)) {
      for (const row of rows) {
        if (row.discogs_id === r.id && isActive(row)) {
          row.lowest_price = r.lowest;
          row.num_for_sale = r.num;
          if (r.suggested !== null) row.suggested_vgplus = r.suggested;
          row.currency = cur;
          row.priced_at = at;
        }
      }
    }
    await saveLog(rows);
  }
  return { results, limited, at };
}

// Collection-wide prices: the Discogs suggested prices for each release, kept apart from the log.
// { "123": { s: 9.99, g: [M, NM, VG+, VG, G+, G, F, P], t: 1780000000000 } }. s is the VG+ price and g has every grade in that order.
// Zeros mean Discogs had no price for that grade, so a release with all zeros is not asked again.
// Shown at the foot of the app so you can see which deploy is live. Change it with each release.
const SERVER_BUILD = "11 Dec 2026, build 255";

const PRICE_GRADES = ["(M)", "(NM", "(VG+)", "(VG)", "(G+)", "(G)", "(F)", "(P)"];
async function readPrices() {
  const m = await store().get("prices", { type: "json" });
  return m && typeof m === "object" && !Array.isArray(m) ? m : {};
}

// Prices up to six releases, one Discogs call each. Discogs allows about 60 calls a minute, so the page feeds these through
// one batch at a time. If Discogs says slow down, the rest are left for the page to send again.
async function collectPrices(ids) {
  const list = [...new Set((ids || []).map(String))].filter((x) => /^\d{1,12}$/.test(x)).slice(0, 6);
  if (!list.length) throw new ApiError("Nothing to price.", 400);
  const pace = Number(env("PRICE_PACE_MS", "1100"));
  const cur = env("CURRENCY", "GBP");
  const results = [];
  let limited = false;
  for (const rid of list) {
    const ps = await httpJson(`https://api.discogs.com/marketplace/price_suggestions/${rid}`, { headers: discogsHeaders() }).catch(() => ({ status: 0, data: {} }));
    if (ps.status === 429) { limited = true; break; }
    const g = PRICE_GRADES.map(() => 0);
    if (ps.status === 200 && ps.data && typeof ps.data === "object") {
      for (const [key, val] of Object.entries(ps.data)) {
        const i = PRICE_GRADES.findIndex((t) => key.includes(t));
        if (i !== -1 && val && typeof val.value === "number") g[i] = Math.round(val.value * 100) / 100;
      }
    }
    // Discogs has no suggestion for some releases. Fall back to the lowest listing, so they are not left blank.
    let l = 0;
    if (!g.some((v) => v > 0)) {
      if (pace > 0) await new Promise((r) => setTimeout(r, pace));
      const st = await httpJson(`https://api.discogs.com/marketplace/stats/${rid}?curr_abbr=${cur}`, { headers: discogsHeaders() }).catch(() => ({ status: 0, data: {} }));
      if (st.status === 429) { limited = true; break; }
      const lp = st.data && st.data.lowest_price;
      const lv = lp && typeof lp === "object" ? Number(lp.value) : Number(lp);
      if (st.status === 200 && lv > 0) l = Math.round(lv * 100) / 100;
    }
    results.push({ id: rid, s: g[2], g, l });
    if (pace > 0) await new Promise((r) => setTimeout(r, pace));
  }
  const at = Date.now();
  if (results.length) {
    const map = await readPrices();
    for (const r of results) map[r.id] = { s: r.s, g: r.g, l: r.l, t: at };
    await store().setJSON("prices", map);
  }
  return { results, limited, at };
}

// Fill in genres and styles on log rows that do not have them yet. Never overwrites what is there.
async function saveTags(tags) {
  if (!tags || typeof tags !== "object") throw new ApiError("Nothing to save.", 400);
  const ids = Object.keys(tags).slice(0, 5000);
  if (!ids.length) return { updated: 0 };
  const rows = await readLog();
  let updated = 0;
  for (const row of rows) {
    const t = ids.includes(row.discogs_id) ? tags[row.discogs_id] : null;
    if (!t || str(row.genres) || str(row.styles)) continue;
    const g = (Array.isArray(t.g) ? t.g : []).map(str).filter(Boolean).join("; ");
    const st = (Array.isArray(t.s) ? t.s : []).map(str).filter(Boolean).join("; ");
    if (g || st) { row.genres = g; row.styles = st; updated++; }
  }
  if (updated) await saveLog(rows);
  return { updated };
}

// Write the condition and notes in the log onto the matching copies in the Discogs collection.
// It overwrites what is there, because the caller chose these records. Empty values are never cleared.
async function pushToDiscogs(items) {
  const list = (Array.isArray(items) ? items : []).slice(0, 3);
  if (!list.length) throw new ApiError("Nothing to update.", 400);
  const user = await discogsUsername();
  const fields = await collectionFields();
  const media = fields.find((f) => f.name === "Media Condition");
  const sleeveField = fields.find((f) => f.name === "Sleeve Condition");
  const notesField = fields.find((f) => f.name === "Notes");
  const rows = await readLog();
  const results = [];
  let calls = 1, limited = false;

  for (let i = 0; i < list.length && !limited; i++) {
    const it = list[i] || {};
    const rid = str(it.id);
    const row = rows.find((r) => r.discogs_id === rid && r.logged_at === str(it.at) && isActive(r));
    if (!row) { results.push({ i, id: rid, status: "no log entry" }); continue; }
    const jobs = [];
    const cond = conditionOption(media, row.condition);
    const notes = commentsOf(row.notes);
    const scond = conditionOption(sleeveField, row.sleeve_condition);
    if (media && cond) jobs.push([media.id, cond]);
    if (sleeveField && scond) jobs.push([sleeveField.id, scond]);
    if (notesField && notes) jobs.push([notesField.id, notes]);
    if (!jobs.length) { results.push({ i, id: rid, status: "nothing to write" }); continue; }

    let iid = it.iid ? String(it.iid) : "";
    let fid = it.fid ? String(it.fid) : "";
    if (!iid || !fid) {
      const found = await httpJson(`https://api.discogs.com/users/${user}/collection/releases/${rid}`, { headers: discogsHeaders() });
      calls++;
      if (found.status === 429) { limited = true; break; }
      const copies = found.data.releases || [];
      const inst = iid ? copies.find((x) => String(x.instance_id) === iid) : copies.length === 1 ? copies[0] : null;
      if (!inst) { results.push({ i, id: rid, status: "copy not found" }); continue; }
      iid = String(inst.instance_id);
      fid = String(inst.folder_id);
    }
    const done = await Promise.all(jobs.map(([fieldId, value]) =>
      httpJson(`https://api.discogs.com/users/${user}/collection/folders/${fid}/releases/${rid}/instances/${iid}/fields/${fieldId}`, {
        method: "POST", headers: discogsHeaders(true), body: { value },
      }).catch(() => ({ status: 0 }))
    ));
    calls += jobs.length;
    if (done.some((d) => d.status === 429)) { limited = true; break; }
    const ok = done.filter((d) => d.status === 200 || d.status === 204).length;
    results.push({ i, id: rid, status: ok === jobs.length ? "saved" : ok ? "partial" : "failed" });
  }
  return { results, calls, limited };
}

// Which sale does a sold record belong to? The oldest order that has this release, was placed after the record was logged
// (and not after it was marked sold), and still has an item of that release no other sold record has claimed.
// An order the caller names is tried first. Returns the order and the item, or null.
export function claimSale(rows, orders, row, prefer) {
  const rel = String(row.discogs_id || "");
  if (!rel) return null;
  const from = String(row.logged_at || "").slice(0, 10);
  const to = String(row.sold_at || "9999").slice(0, 10);
  const list = orders
    .filter((o) => isLive(o) && String(o.n).slice(0, 10) >= from && String(o.n).slice(0, 10) <= to)
    .sort((a, b) => (a.id === prefer ? -1 : b.id === prefer ? 1 : String(a.n).localeCompare(String(b.n))));
  for (const o of list) {
    const items = Array.isArray(o.it) && o.it.length ? o.it.filter((i) => i.r === rel) : (o.rel || []).filter((r) => r === rel).map((r) => ({ r }));
    // Claimed by another sold copy, or by a copy that was sold on this order and then returned (kept in its history, this record's own included)
    const claimed = rows.filter((x) => x !== row && x.sold_order === o.id && x.discogs_id === rel).length +
      rows.reduce((t, x) => t + (x.discogs_id === rel ? parseHistory(x.sold_history).filter((h) => h && h.order === o.id).length : 0), 0);
    if (items.length > claimed) return { order: o, item: items[claimed] };
  }
  return null;
}

// The fee Discogs charged for the order, shared out by price. Blank when it is not known.
function feeShare(o, item) {
  const total = (o.it || []).reduce((t, i) => t + (Number(i.p) || 0), 0);
  return o.fee && item.p && total > 0 ? ((o.fee * item.p) / total).toFixed(2) : "";
}

export function applySale(row, claim) {
  const { order: o, item } = claim;
  row.sold_order = o.id;
  row.sold_date = String(o.n).slice(0, 10);
  row.sold_price = item.p ? Number(item.p).toFixed(2) : "";
  row.sold_currency = o.c || "";
  row.sold_buyer = o.b || "";
  row.sold_fee = feeShare(o, item);
  row.sold_track = o.trk || "";
}

const ordersOf = (doc) => Object.entries(doc.orders).map(([id, o]) => ({ id, ...o }));

// A record that sells goes to this location. Where it lived is kept in sold_from.
const SOLD_LOC = "Sold";

// Only a Discogs picture is kept, so the Collection list can still show the cover of a record that has gone
const safeThumb = (v) => (/^https:\/\/[a-z0-9.-]+\.discogs\.com\//i.test(str(v)) && str(v).length <= 400 ? str(v) : "");

async function markSold(id, at, order, thumb, folder) {
  const rows = await readLog();
  const row = rows.find((r) => r.discogs_id === String(id) && isOwned(r) && (!at || r.logged_at === at));
  if (!row) throw new ApiError("That log entry was not found.", 404);
  row.status = "sold";
  row.sold_at = ukStamp();
  row.sold_from = str(row.location);
  row.sold_folder = str(folder).replace(/[^0-9]/g, "");
  row.location = SOLD_LOC;
  if (safeThumb(thumb)) row.thumb = safeThumb(thumb);
  const claim = claimSale(rows, ordersOf(await readSales()), row, str(order));
  if (claim) applySale(row, claim);
  await saveLog(rows);
  return { sold: true, total: rows.filter(isOwned).length, sale: claim ? { order: claim.order.id, price: row.sold_price, date: row.sold_date } : null };
}

// Move one copy of a release that is not already in the Sold folder into it. Best effort: the log is marked sold either way.
async function moveOneToSold(rid) {
  const user = await discogsUsername();
  const found = await httpJson(`https://api.discogs.com/users/${user}/collection/releases/${rid}`, { headers: discogsHeaders() });
  if (found.status !== 200) return "not in your Discogs collection";
  const soldId = await soldFolderId(true);
  const inst = (found.data.releases || []).find((x) => Number(x.folder_id) !== soldId);
  if (!inst) return "already in Sold";
  const mv = await httpJson(`https://api.discogs.com/users/${user}/collection/folders/${inst.folder_id}/releases/${rid}/instances/${inst.instance_id}`, { method: "POST", headers: discogsHeaders(true), body: { folder_id: soldId } });
  return mv.status === 204 || mv.status === 200 ? "moved" : "Discogs would not move it (" + mv.status + ")";
}

// Orders on Click & Drop that it shows as despatched are set to Shipped on Discogs (the buyer gets Discogs' shipped email), with the tracking number kept.
// No message is sent to the buyer beyond that. Anything refused is left alone and tried again on the next check.
async function autoDespatch(doc) {
  const sent = await readCdSent();
  // Orders sent from RecordScan first, then any other order still to ship: Click & Drop finds those by their Discogs order number,
  // so orders added from a file or by hand are covered too
  const open = Object.entries(doc.orders).filter(([, o]) => stageOf(o.st) === "progress" || stageOf(o.st) === "sold").map(([id]) => id);
  // Sent ones in one call; the rest one at a time, because Click & Drop refuses a whole batch if one order number is unknown to it
  const results = [];
  const mine = open.filter((id) => sent[id]).slice(0, 25);
  if (mine.length) results.push(...(await cdStatus(mine)).orders);
  for (const id of open.filter((id) => !sent[id]).slice(0, 5)) {
    try { results.push(...(await cdStatus([id])).orders); } catch (e) { /* not on Click & Drop */ }
  }
  let n = 0;
  for (const r of results) {
    if (r.state !== "shipped") continue;
    try { await setOrderStatus(r.id, "Shipped"); n++; }
    catch (e) {
      // Some orders must go through In Progress first
      try { await setOrderStatus(r.id, "In Progress"); await setOrderStatus(r.id, "Shipped"); n++; } catch (e2) { /* next check */ }
    }
  }
  return n;
}

// Posting an order marks its records sold: the oldest copies logged before the order, as many as it bought, less any already marked for it.
// Only orders from the last 60 days, and each order once. Runs with every sales check.
const AUTO_SOLD_DAYS = 60;
async function autoSoldShipped(doc) {
  const since = new Date(Date.now() - AUTO_SOLD_DAYS * 86400000).toISOString().slice(0, 10);
  const todo = Object.entries(doc.orders).filter(([, o]) => stageOf(o.st) === "shipped" && !o.auto && String(o.n).slice(0, 10) >= since);
  if (!todo.length) return 0;
  const rows = await readLog();
  const orders = ordersOf(doc);
  let marked = 0, moves = 0;
  for (const [oid, o] of todo) {
    if (moves >= 6) break;   // stay well inside the time limit; the rest go on the next check
    const want = {};
    for (const r of (Array.isArray(o.it) && o.it.length ? o.it.map((i) => String(i.r)) : (o.rel || []).map(String)).filter(Boolean)) want[r] = (want[r] || 0) + 1;
    const day = String(o.n).slice(0, 10);
    for (const rel of Object.keys(want)) {
      const already = rows.filter((r) => r.status === "sold" && r.discogs_id === rel && r.sold_order === oid).length;
      const free = rows.filter((r) => r.discogs_id === rel && isOwned(r) && String(r.logged_at).slice(0, 10) <= day)
        .sort((x, y) => String(x.logged_at).localeCompare(String(y.logged_at)))
        .slice(0, Math.max(0, want[rel] - already));
      // Sold on Discogs but never logged here (listed straight on Discogs): add it to the log as sold, so Sold and its totals are complete
      const short = Math.max(0, want[rel] - already - free.length);
      const item = (Array.isArray(o.it) ? o.it : []).find((i) => String(i.r) === rel) || {};
      const desc = str(item.d), cut = desc.indexOf(" - ");
      for (let k = 0; k < short; k++) {
        const row = {
          logged_at: "", location: "", artist: cut > 0 ? desc.slice(0, cut) : "", title: (cut > 0 ? desc.slice(cut + 3) : desc).replace(/\s*\([^)]*\)\s*$/, "") || "Release " + rel,
          label: "", catno: "", year: "", country: "", format: "", condition: "", sleeve_condition: "", notes: "", ask_price: "", discogs_id: rel,
          discogs_url: "https://www.discogs.com/release/" + rel, lowest_price: "", num_for_sale: "", suggested_vgplus: "", have: "", want: "", currency: "",
          in_discogs_collection: "", status: "", sold_at: "", sold_order: "", sold_date: "", sold_price: "", sold_currency: "", sold_buyer: "", sold_fee: "",
          sold_track: "", sold_edited: "", sold_from: "", sold_folder: "", sold_history: "", returned_at: "", thumb: "", priced_at: "", genres: "", styles: "",
        };
        row.logged_at = uniqueStamp(rows, rel, ukStamp());
        row.priced_at = row.logged_at;
        rows.push(row);
        free.push(row);
      }
      for (const row of free) {
        row.status = "sold";
        row.sold_at = ukStamp();
        row.sold_from = str(row.location);
        row.location = SOLD_LOC;
        const claim = claimSale(rows, orders, row, oid);
        if (claim) applySale(row, claim);
        try { row.in_discogs_collection = await moveOneToSold(rel); } catch (e) { row.in_discogs_collection = "move failed (" + e.message + ")"; }
        moves++; marked++;
      }
    }
    o.auto = true;
  }
  if (marked) await saveLog(rows);
  return marked;
}

// Records marked sold before sales were recorded, or with no matching order at the time: try again now
async function backfillSold() {
  const rows = await readLog();
  const orders = ordersOf(await readSales());
  let filled = 0;
  for (const row of rows) {
    if (row.status !== "sold" || row.sold_order) continue;
    const claim = claimSale(rows, orders, row, "");
    if (claim) { applySale(row, claim); filled++; }
  }
  if (filled) await saveLog(rows);
  return { filled, remaining: rows.filter((r) => r.status === "sold" && !r.sold_order).length };
}

// Several sold records at once: move them to a location, set or clear their sale price, or delete them. Records are named by release and by when they
// were logged, because one release can be sold more than once. The grade and notes are never touched.
async function bulkSold(body) {
  const list = (Array.isArray(body.items) ? body.items : []).slice(0, 600);
  if (!list.length) throw new ApiError("Nothing selected.", 400);
  const rows = await readLog();
  const sel = [...new Set(list.map((it) => rows.find((r) => r.status === "sold" && r.discogs_id === str(it && it.id) && r.logged_at === str(it && it.at))).filter(Boolean))];
  if (!sel.length) throw new ApiError("Those sold records were not found.", 404);
  if (body.delete) {
    const gone = new Set(sel);
    await saveLog(rows.filter((r) => !gone.has(r)));
    return { deleted: sel.length };
  }
  const loc = body.location === undefined ? "" : tidyLoc(body.location);
  const rawPrice = body.price === undefined ? "" : str(body.price).trim();
  const clear = !!body.clearPrice;
  if (!loc && !rawPrice && !clear) throw new ApiError("Choose a location or a price.", 400);
  if (rawPrice && clear) throw new ApiError("Choose one: set a price, or clear it.", 400);
  if (loc.length > 80) throw new ApiError("That is too long. Keep it under 80 characters.", 400);
  if (rawPrice && !/\d/.test(rawPrice)) throw new ApiError("Enter a price like 12.50.", 400);
  const price = rawPrice ? parsePrice(rawPrice) : "";
  const stamp = ukStamp();
  for (const r of sel) {
    if (loc) r.location = loc;
    if (rawPrice) { r.sold_price = price; if (price && !r.sold_currency) r.sold_currency = str(r.currency) || "GBP"; }
    if (clear) r.sold_price = "";
    r.sold_edited = stamp;
  }
  await saveLog(rows);
  const orders = (await readSales()).orders;
  return { ok: true, count: sel.length, rows: sel.map((r) => soldRow(r, orders)) };
}

const parseHistory = (v) => { try { const a = JSON.parse(str(v) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } };

// A sold record that comes back. It is in stock again, in the place it lived, and the sale is kept on it as history. The Discogs copy is moved back
// by the caller first. A record whose copy had been removed from Discogs (sold before the Sold folder) is added back to the collection here.
async function returnSold(id, at, add) {
  const rows = await readLog();
  const row = rows.find((r) => r.status === "sold" && r.discogs_id === str(id) && (!at || r.logged_at === at));
  if (!row) throw new ApiError("That sold record was not found.", 404);
  if (add) {
    const added = await once("readd", () => addToCollection(str(id)));
    if (/^failed/.test(added.status)) throw new ApiError(`Discogs would not add it back to your collection: ${why(added.status.replace(/^failed \(|\)$/g, ""))}.`);
  }
  const stamp = ukStamp();
  const hist = parseHistory(row.sold_history);
  hist.push({ at: row.sold_at, order: row.sold_order, date: row.sold_date, price: row.sold_price, currency: row.sold_currency, buyer: row.sold_buyer, fee: row.sold_fee, track: row.sold_track, from: row.sold_from, returned: stamp });
  row.sold_history = JSON.stringify(hist.slice(-10));
  row.location = str(row.sold_from);
  for (const k of ["sold_at", "sold_order", "sold_date", "sold_price", "sold_currency", "sold_buyer", "sold_fee", "sold_track", "sold_edited", "sold_from", "sold_folder"]) row[k] = "";
  row.status = "";
  row.returned_at = stamp;
  await saveLog(rows);
  return { ok: true, location: row.location, history: hist.length, returned: stamp };
}

// Deleting a sold record from the log, for good. Only a sold entry can be deleted this way, never one you still own.
async function deleteSold(id, at) {
  const rows = await readLog();
  const i = rows.findIndex((r) => r.status === "sold" && r.discogs_id === String(id) && (!at || r.logged_at === at));
  if (i === -1) throw new ApiError("That sold record was not found.", 404);
  rows.splice(i, 1);
  await saveLog(rows);
  return { deleted: true, sold: rows.filter((r) => r.status === "sold").length };
}

// One sold record as the page sees it: what it was, where it lived, how it was graded, and the sale
function soldRow(r, orders) {
  const o = r.sold_order && orders[r.sold_order] ? orders[r.sold_order] : null;
  return {
    id: r.discogs_id, at: r.logged_at, artist: r.artist, title: r.title, location: r.location, condition: r.condition, sleeve: r.sleeve_condition || "", notes: r.notes || "",
    label: r.label || "", catno: r.catno || "", year: r.year || "", format: r.format || "", genres: r.genres || "", styles: r.styles || "", thumb: r.thumb || "",
    marked: r.sold_at, order: r.sold_order || "", date: r.sold_date || "", price: r.sold_price || "", currency: r.sold_currency || r.currency || "GBP",
    buyer: r.sold_buyer || "", fee: r.sold_fee || "", track: r.sold_track || "", edited: r.sold_edited || "", from: r.sold_from || "", folderFrom: r.sold_folder || "", history: parseHistory(r.sold_history),
    ost: o ? o.st : "", stage: o ? stageOf(o.st) : "",
  };
}

// Everything marked as sold, newest sale first
async function soldView() {
  const rows = (await readLog()).filter((r) => r.status === "sold");
  const orders = (await readSales()).orders;
  const out = rows
    .map((r) => soldRow(r, orders))
    .sort((a, b) => String(b.date || b.marked).localeCompare(String(a.date || a.marked)));
  return { rows: out, missing: out.filter((r) => !r.order).length, folder: ((await readSoldFolder()) || {}).id || 0 };
}

// Changing what a sold record sold for, or where it lived. The grade and notes are not touched: they stay as they were at the sale, in case of a dispute.
// A price from Discogs is replaced, so the time of the change is kept.
async function editSold(body) {
  const id = str(body.id), at = str(body.at);
  const rows = await readLog();
  const row = rows.find((r) => r.status === "sold" && r.discogs_id === id && (!at || r.logged_at === at));
  if (!row) throw new ApiError("That sold record was not found.", 404);
  if (body.price === undefined && body.location === undefined) throw new ApiError("Nothing to change.", 400);
  if (body.price !== undefined) {
    // An empty box clears the price. Anything else has to contain a number, so a slip of the keyboard cannot wipe a sale price.
    if (str(body.price).trim() && !/\d/.test(str(body.price))) throw new ApiError("Enter a price like 12.50.", 400);
    row.sold_price = parsePrice(body.price);
    if (row.sold_price && !row.sold_currency) row.sold_currency = str(row.currency) || "GBP";
  }
  if (body.location !== undefined) {
    const loc = tidyLoc(body.location);
    if (loc.length > 80) throw new ApiError("That is too long. Keep it under 80 characters.", 400);
    row.location = loc;
  }
  row.sold_edited = ukStamp();
  await saveLog(rows);
  return { ok: true, row: soldRow(row, (await readSales()).orders) };
}

const PLANS = ["Keep", "List singly", "Bulk lot"];
// "Label damaged or written on" was split in two. The old wording stays allowed so records that already carry it can still be saved.
const VINYL_FLAGS = ["Visual marks to vinyl", "Light hairlines to surface, playback unaffected", "Warped", "Light surface noise", "Label damaged", "Writing on label", "Label damaged or written on"];
const SLEEVE_FLAGS = ["Sticker to sleeve", "Generic or no sleeve", "Ringwear to sleeve", "Seam split", "Writing on sleeve", "Cut-out or punched corner", "Stain or water damage"];
const CONDITIONS = ["Mint (M)", "Near Mint (NM)", "Very Good Plus (VG+)", "Very Good (VG)", "Good Plus (G+)", "Good (G)", "Fair or Poor"];
const SLEEVE_CONDITIONS = [...CONDITIONS, "Generic", "No cover"];
const DISCOGS_SLEEVE = { ...DISCOGS_CONDITION, Generic: "Generic", "No cover": "No Cover" };

const parsePrice = (v) => {
  const t = str(v).replace(",", ".").replace(/[^0-9.]/g, "");
  if (t === "") return "";
  const n = Number(t);
  if (!isFinite(n) || n < 0 || n > 100000) throw new ApiError("Enter a price like 12.50.", 400);
  return n ? n.toFixed(2) : "";
};

// Condition, flags, notes and asking price for one log entry. The plan is left as it is.
async function updateDetails(id, at, condition, flags, text, ask, sleeve) {
  const cond = str(condition);
  if (cond && !CONDITIONS.includes(cond)) throw new ApiError("Choose a condition from the list.", 400);
  const slv = str(sleeve);
  if (slv && !SLEEVE_CONDITIONS.includes(slv)) throw new ApiError("Choose a sleeve condition from the list.", 400);
  const allowed = new Set([...VINYL_FLAGS, ...SLEEVE_FLAGS]);
  const fl = (Array.isArray(flags) ? flags : []).map(str).filter((f) => allowed.has(f));
  const txt = str(text).replace(/;/g, ",").slice(0, 300);
  const price = parsePrice(ask);
  const rows = await readLog();
  const row = rows.find((r) => r.discogs_id === String(id) && r.logged_at === at && isActive(r));
  if (!row) throw new ApiError("That log entry was not found.", 404);
  row.notes = [planOf(row.notes), ...fl, txt].filter(Boolean).join("; ");
  row.condition = cond;
  row.sleeve_condition = slv;
  row.ask_price = price;
  await saveLog(rows);
  return { updated: true, notes: row.notes, condition: row.condition, sleeve: row.sleeve_condition, ask: row.ask_price };
}

// Set a location and/or plan on many records at once.
// Records already in the log are updated. Records that are only in the Discogs collection are added to the log,
// but only when a location is given, because a log entry needs somewhere to live.
async function assignLog(items, location, plan, price) {
  const list = (Array.isArray(items) ? items : []).slice(0, 600);
  const loc = str(location);
  const pl = str(plan);
  if (!list.length) throw new ApiError("Nothing selected.", 400);
  const pm = price && price.mode ? str(price.mode) : "";
  if (pm && !["suggested", "lowest", "fixed", "clear"].includes(pm)) throw new ApiError("Choose a price option from the list.", 400);
  const fixed = pm === "fixed" ? parsePrice(price.value) : "";
  if (pm === "fixed" && !fixed) throw new ApiError("Enter a price like 12.50.", 400);
  if (!loc && !pl && !pm) throw new ApiError("Choose a location, a plan or a price.", 400);
  if (loc.length > 80) throw new ApiError("That location is too long.", 400);
  if (pl && !PLANS.includes(pl)) throw new ApiError("Choose Keep, List singly or Bulk lot.", 400);

  const rows = await readLog();
  const stamp = ukStamp();
  const swapPlan = (notes) =>
    [pl, ...str(notes).split(";").map((x) => x.trim()).filter(Boolean).filter((x) => !PLANS.includes(x))].join("; ");
  let created = 0, updated = 0, skipped = 0;

  for (const it of list) {
    const rid = str(it && it.id);
    if (!rid) continue;
    const mine = rows.filter((r) => r.discogs_id === rid && isActive(r));
    if (mine.length) {
      for (const row of mine) {
        if (loc) row.location = loc;
        if (pl) row.notes = swapPlan(row.notes);
        if (pm === "clear") row.ask_price = "";
        else if (pm === "fixed") row.ask_price = fixed;
        else if (pm === "suggested" && Number(row.suggested_vgplus)) row.ask_price = Number(row.suggested_vgplus).toFixed(2);
        else if (pm === "lowest" && Number(row.lowest_price)) row.ask_price = Number(row.lowest_price).toFixed(2);
      }
      updated++;
    } else if (loc) {
      const row = Object.fromEntries(CSV_FIELDS.map((k) => [k, ""]));
      Object.assign(row, {
        logged_at: uniqueStamp(rows, rid, stamp), location: loc, notes: pl || "Keep", ask_price: pm === "fixed" ? fixed : "",
        artist: str(it.artist), title: str(it.title), label: str(it.label), catno: str(it.catno),
        year: it.year === undefined || it.year === null ? "" : it.year, format: str(it.format),
        discogs_id: rid, discogs_url: str(it.url), in_discogs_collection: "already there",
        genres: str(it.genres), styles: str(it.styles),
      });
      rows.push(row);
      created++;
    } else {
      skipped++;
    }
  }
  if (created || updated) await saveLog(rows);
  return { created, updated, skipped };
}

// The plan lives at the front of the notes ("Keep; Warped; ..."). Swap it, keep everything else.
async function updatePlan(id, at, plan) {
  if (!PLANS.includes(plan)) throw new ApiError("Choose Keep, List singly or Bulk lot.", 400);
  const rows = await readLog();
  const row = rows.find((r) => r.discogs_id === String(id) && r.logged_at === at && isActive(r));
  if (!row) throw new ApiError("That log entry was not found.", 404);
  const rest = str(row.notes).split(";").map((x) => x.trim()).filter(Boolean).filter((x) => !PLANS.includes(x));
  row.notes = [plan, ...rest].join("; ");
  await saveLog(rows);
  return { updated: true, plan, notes: row.notes };
}

async function updateLogRow(id, at, location) {
  const loc = str(location);
  if (!loc) throw new ApiError("Enter a location.", 400);
  if (loc.length > 80) throw new ApiError("That location is too long.", 400);
  const rows = await readLog();
  const row = rows.find((r) => r.discogs_id === String(id) && r.logged_at === at && isActive(r));
  if (!row) throw new ApiError("That log entry was not found.", 404);
  const known = new Set(rows.filter(isActive).map((r) => r.location).filter(Boolean));
  known.add(WANTS_LOC);
  if (!known.has(loc)) throw new ApiError("Choose one of your existing locations.", 400);
  const rid = str(row.discogs_id);
  let wants = "";
  let kept = false;
  if (loc === WANTS_LOC && !isWant(row)) {
    // You own this one. Wanting another copy adds a separate Wants entry and leaves your copy where it is.
    if (rows.some((r) => r.discogs_id === rid && isWant(r))) throw new ApiError("Already on your wants.", 409);
    const w = { ...row, location: WANTS_LOC, status: "want", condition: "", sleeve_condition: "", notes: "", ask_price: "", in_discogs_collection: "", logged_at: uniqueStamp(rows, rid, ukStamp()) };
    rows.push(w);
    kept = true;
    try { await wantsSet({ id: rid, master: "", title: [row.artist, row.title].filter(Boolean).join(" - "), add: true, keepLog: true }); wants = "added"; }
    catch (e) { wants = "failed (" + e.message + ")"; }
  } else if (loc !== WANTS_LOC && isWant(row)) {
    // Moving it out of Wants means you have it now: off the wantlist
    row.status = "";
    try { await wantsSet({ id: rid, add: false, keepLog: true }); wants = "removed"; }
    catch (e) { wants = "failed (" + e.message + ")"; }
    try { row.in_discogs_collection = (await addToCollection(rid, {})).status; } catch (e) { row.in_discogs_collection = "failed (" + e.message + ")"; }
  }
  if (!kept) row.location = loc;
  await saveLog(rows);
  return { updated: true, location: kept ? str(row.location) : loc, wants, kept };
}

// Shelf entries the phone found missing from your Discogs collection: add each one, with its condition and notes.
// The copies of a release in the Discogs collection that are not in the Sold folder, newest last
async function liveCopies(rid) {
  const user = await discogsUsername();
  const found = await httpJson(`https://api.discogs.com/users/${user}/collection/releases/${rid}`, { headers: discogsHeaders() });
  if (found.status === 404) return [];
  if (found.status !== 200) return null;
  const sold = await soldFolderId(false).catch(() => 0);
  return (found.data.releases || []).filter((x) => !sold || Number(x.folder_id) !== Number(sold))
    .sort((p, q) => String(p.date_added).localeCompare(String(q.date_added)));
}

async function addMissing(list) {
  const items = Array.isArray(list) ? list.slice(0, 15) : [];
  const rows = await readLog();
  const out = [];
  for (const it of items) {
    const row = rows.find((r) => r.discogs_id === str(it.id) && r.logged_at === str(it.at) && isOwned(r));
    if (!row) { out.push({ id: it.id, at: it.at, status: "not found" }); continue; }
    // Ask Discogs itself before adding: the phone's copy of the collection can be out of date, which made false "missing" records
    const have = await liveCopies(row.discogs_id);
    const shelves = rows.filter((r) => r.discogs_id === row.discogs_id && isOwned(r)).length;
    if (have && have.length >= shelves) { row.in_discogs_collection = "already"; out.push({ id: it.id, at: it.at, status: "already" }); continue; }
    try {
      const added = await addToCollection(row.discogs_id, { condition: str(row.condition), sleeve: str(row.sleeve_condition), notes: commentsOf(row.notes) });
      row.in_discogs_collection = added.status;
      out.push({ id: it.id, at: it.at, status: added.status });
    } catch (e) { out.push({ id: it.id, at: it.at, status: "failed (" + e.message + ")" }); }
  }
  await saveLog(rows);
  return { ok: true, results: out };
}

// Undo doubles: where Discogs holds more copies of a release than your shelves do, take off the newest extra copies,
// but only ones added in the last few days, so an older copy you keep on Discogs alone is never touched. The log is left as it is.
async function removeDoubles(ids) {
  const list = Array.isArray(ids) ? ids.slice(0, 20).map(str).filter(Boolean) : [];
  const rows = await readLog();
  const user = await discogsUsername();
  const since = new Date(Date.now() - 5 * 86400000).toISOString();
  const out = [];
  for (const rid of list) {
    const have = await liveCopies(rid);
    if (!have) { out.push({ id: rid, removed: 0, status: "Discogs did not answer" }); continue; }
    const shelves = rows.filter((r) => r.discogs_id === rid && isOwned(r)).length;
    let extra = have.length - Math.max(shelves, 1), removed = 0;
    for (let i = have.length - 1; i >= 0 && extra > 0; i--) {
      const c = have[i];
      if (String(c.date_added) < since) break;
      const del = await httpJson(`https://api.discogs.com/users/${user}/collection/folders/${c.folder_id}/releases/${rid}/instances/${c.instance_id}`, { method: "DELETE", headers: discogsHeaders() });
      if (del.status === 204 || del.status === 200) { removed++; extra--; }
    }
    out.push({ id: rid, removed, status: removed ? "removed" : "none" });
  }
  return { ok: true, results: out };
}

async function undoLast() {
  const rows = await readLog();
  if (!rows.length) throw new ApiError("Nothing to undo.", 404);
  const removed = rows.pop();
  await saveLog(rows);
  return { undone: `${removed.artist} - ${removed.title}`.trim(), total: rows.length };
}

function toCsv(rows, extra = []) {
  const esc = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const fields = CSV_FIELDS.concat(extra);
  const lines = [fields.join(",")];
  for (const r of rows) lines.push(fields.map((k) => esc(r[k])).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

// Read a CSV back into rows of cells. Handles quotes, doubled quotes, commas and line breaks inside quotes.
function parseCsv(text) {
  const out = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = ""; out.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); out.push(row); }
  return out;
}

// Put a backup (the records.csv the app exports) back. preview: only count. add: put back the records the log is missing, touching nothing else.
// replace: make the log exactly the file, after keeping the current log aside under "log-before-restore".
async function restoreLog(body) {
  const text = str(body.csv).replace(/^\uFEFF/, "");
  if (!text.trim()) throw new ApiError("That file is empty.", 400);
  const table = parseCsv(text);
  const head = (table.shift() || []).map((h) => h.trim());
  if (!head.includes("logged_at") || !head.includes("discogs_id")) throw new ApiError("That does not look like a RecordScan backup. Use the file from Download backup.", 400);
  const incoming = table
    .filter((cells) => cells.some((c) => c !== ""))
    .map((cells) => {
      const o = Object.fromEntries(CSV_FIELDS.map((k) => [k, ""]));
      head.forEach((h, i) => { if (CSV_FIELDS.includes(h)) o[h] = cells[i] === undefined ? "" : cells[i]; });
      return o;
    })
    .filter((o) => o.logged_at);
  if (!incoming.length) throw new ApiError("There are no records in that file.", 400);
  const rows = await readLog();
  const keyOf = (r) => str(r.discogs_id) + "|" + str(r.logged_at);
  const have = new Set(rows.map(keyOf));
  const inFile = new Set(incoming.map(keyOf));
  const missing = incoming.filter((r) => !have.has(keyOf(r)));
  const info = { file: incoming.length, have: rows.length, missing: missing.length, extra: rows.filter((r) => !inFile.has(keyOf(r))).length };
  const mode = str(body.mode);
  if (mode === "add") {
    if (missing.length) { rows.push(...missing); await saveLog(rows); }
    return { ...info, done: true, added: missing.length };
  }
  if (mode === "replace") {
    await store().setJSON("log-before-restore", rows);
    await saveLog(incoming);
    return { ...info, done: true, replaced: incoming.length };
  }
  return info;
}

// ---------------------------------------------------------------- auth + routing

// ---------------------------------------------------------------- sign-in: passphrase, passkeys, sessions
// A passphrase (the ACCESS_PIN setting) gets you in, and can set up Face ID passkeys on a phone.
// Either way you receive a signed session cookie that cannot be read by the page, expires, and can be revoked.

const safeEq = (x, y) => {
  const a = Buffer.from(String(x));
  const b = Buffer.from(String(y));
  return a.length === b.length && timingSafeEqual(a, b);
};

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const unb64u = (v) => Buffer.from(String(v || ""), "base64url");
const sha256 = (buf) => createHash("sha256").update(buf).digest();
const SESSION_MS = 30 * 24 * 3600 * 1000;
const LOCK_AFTER = 5;
const LOCK_MS = 5 * 60 * 1000;

// The signing secret, passkeys and wrong-guess counters live together in one private blob.
async function authDoc() {
  let doc = await store().get("auth", { type: "json" });
  if (!doc || !doc.secret) {
    doc = { secret: randomBytes(32).toString("hex"), epoch: 1, passkeys: [], fails: {}, used: [] };
    await store().setJSON("auth", doc);
    doc = (await store().get("auth", { type: "json" })) || doc;
  }
  doc.passkeys = doc.passkeys || [];
  doc.fails = doc.fails || {};
  doc.used = doc.used || [];
  // Changing the passphrase in Netlify signs every phone out
  const pm = mac(doc, "pin:" + pinEnv());
  if (doc.pinMac !== pm) {
    if (doc.pinMac) doc.epoch = (doc.epoch || 1) + 1;
    doc.pinMac = pm;
    doc.fails = {};   // a new passphrase also clears any lock from wrong guesses
    await saveAuth(doc);
  }
  return doc;
}
const saveAuth = (doc) => store().setJSON("auth", doc);

const mac = (doc, data) => createHmac("sha256", doc.secret).update(data).digest("base64url");
const signPayload = (doc, obj) => {
  const p = b64u(JSON.stringify(obj));
  return p + "." + mac(doc, p);
};
function readPayload(doc, token) {
  const [p, m] = String(token || "").split(".");
  if (!p || !m || !safeEq(m, mac(doc, p))) return null;
  try {
    const o = JSON.parse(unb64u(p).toString("utf8"));
    return o && o.exp > Date.now() ? o : null;
  } catch {
    return null;
  }
}

const sessionCookie = (doc) =>
  `rs_session=${signPayload(doc, { k: "s", ep: doc.epoch, exp: Date.now() + SESSION_MS })}; Path=/; Max-Age=${SESSION_MS / 1000}; HttpOnly; Secure; SameSite=Lax`;
const CLEAR_COOKIE = "rs_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax";

function hasSession(req, doc) {
  const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)rs_session=([A-Za-z0-9_.-]+)/);
  const o = m ? readPayload(doc, m[1]) : null;
  return !!o && o.k === "s" && o.ep === doc.epoch;
}

const clientIp = (req) =>
  req.headers.get("x-nf-client-connection-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";

// Five wrong passphrases from one place locks that place out for 15 minutes, and every miss is slowed down.
async function passphraseLogin(req, doc, body) {
  const ip = clientIp(req);
  const now = Date.now();
  const f = doc.fails[ip];
  if (f && f.until > now) {
    throw new ApiError(`Too many wrong attempts. Try again in ${Math.ceil((f.until - now) / 60000)} minutes.`, 429);
  }
  if (safeEq(str(body.pin).trim(), pinEnv())) {
    if (f) {
      delete doc.fails[ip];
      await saveAuth(doc);
    }
    return;
  }
  const g = f && now - f.first < LOCK_MS ? f : { n: 0, first: now };
  g.n++;
  if (g.n >= LOCK_AFTER) g.until = now + LOCK_MS;
  doc.fails[ip] = g;
  for (const [k, v] of Object.entries(doc.fails)) if ((v.until || v.first) < now - 86400000) delete doc.fails[k];
  await saveAuth(doc);
  await new Promise((r) => setTimeout(r, 700));
  throw new ApiError("That passphrase is not right.", 401);
}

// ---- passkeys (WebAuthn). Face ID or Touch ID signs a one-off challenge. No secret is ever shared.

// Just enough CBOR to read what a passkey sends back
function cbor(buf, start = 0) {
  let o = start;
  const read = () => {
    const b = buf[o++];
    const major = b >> 5, info = b & 31;
    let n = info;
    if (info === 24) n = buf[o++];
    else if (info === 25) { n = buf.readUInt16BE(o); o += 2; }
    else if (info === 26) { n = buf.readUInt32BE(o); o += 4; }
    else if (info === 27) { n = Number(buf.readBigUInt64BE(o)); o += 8; }
    else if (info > 27) throw new Error("Unsupported CBOR");
    switch (major) {
      case 0: return n;
      case 1: return -1 - n;
      case 2: { const v = buf.subarray(o, o + n); o += n; return v; }
      case 3: { const v = buf.toString("utf8", o, o + n); o += n; return v; }
      case 4: { const a = []; for (let i = 0; i < n; i++) a.push(read()); return a; }
      case 5: { const m = new Map(); for (let i = 0; i < n; i++) { const k = read(); m.set(k, read()); } return m; }
      case 7: return info === 20 ? false : info === 21 ? true : null;
      default: throw new Error("Unsupported CBOR");
    }
  };
  const value = read();
  return { value, end: o };
}

function parseAuthData(ad) {
  if (ad.length < 37) throw new ApiError("That passkey response was not readable.", 400);
  const out = { rpIdHash: ad.subarray(0, 32), flags: ad[32], counter: ad.readUInt32BE(33) };
  if (out.flags & 0x40) {
    const len = ad.readUInt16BE(53);
    out.credId = ad.subarray(55, 55 + len);
    out.cose = cbor(ad, 55 + len).value;
  }
  return out;
}

function checkClientData(b64, type, challenge, origin) {
  const raw = unb64u(b64);
  let c;
  try { c = JSON.parse(raw.toString("utf8")); } catch { throw new ApiError("That passkey response was not readable.", 400); }
  if (c.type !== type || c.challenge !== challenge || c.origin !== origin) throw new ApiError("That sign-in did not check out.", 401);
  return raw;
}

function challengeFrom(doc, token, kind) {
  const o = readPayload(doc, token);
  if (!o || o.k !== kind) throw new ApiError("That sign-in took too long. Try again.", 401);
  if (doc.used.includes(o.c)) throw new ApiError("That sign-in was already used. Try again.", 401);
  return o.c;
}
const markUsed = (doc, c) => { doc.used = [c, ...doc.used.filter((x) => x !== c)].slice(0, 60); };

const ownerId = () => b64u(sha256("recordscan-owner").subarray(0, 16));

function registerOptions(doc, rp) {
  const c = b64u(randomBytes(32));
  return {
    token: signPayload(doc, { k: "reg", c, exp: Date.now() + 120000 }),
    options: {
      challenge: c,
      rp: { name: "RecordScan", id: rp.id },
      user: { id: ownerId(), name: "owner", displayName: "RecordScan" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      attestation: "none",
      timeout: 60000,
      excludeCredentials: doc.passkeys.map((k) => ({ type: "public-key", id: k.id })),
    },
  };
}

async function registerPasskey(doc, rp, body) {
  const c = challengeFrom(doc, body.token, "reg");
  checkClientData(body.clientDataJSON, "webauthn.create", c, rp.origin);
  let att;
  try { att = cbor(unb64u(body.attestationObject)).value; } catch { throw new ApiError("That passkey response was not readable.", 400); }
  const ad = parseAuthData(att.get("authData"));
  if (!safeEq(b64u(ad.rpIdHash), b64u(sha256(rp.id)))) throw new ApiError("That passkey is for a different site.", 401);
  if (!(ad.flags & 0x01) || !(ad.flags & 0x04) || !(ad.flags & 0x40)) throw new ApiError("Face ID or a passcode is needed to set up a passkey.", 400);
  const cose = ad.cose;
  if (!(cose instanceof Map) || cose.get(1) !== 2 || cose.get(3) !== -7 || cose.get(-1) !== 1) {
    throw new ApiError("This device uses a passkey type that is not supported.", 400);
  }
  const id = b64u(ad.credId);
  if (id !== str(body.id)) throw new ApiError("That passkey did not match.", 400);
  if (doc.passkeys.some((k) => k.id === id)) throw new ApiError("That passkey is already set up.", 409);
  doc.passkeys.push({
    id,
    jwk: { kty: "EC", crv: "P-256", x: b64u(cose.get(-2)), y: b64u(cose.get(-3)) },
    created: ukStamp(),
    counter: ad.counter,
    label: str(body.label).slice(0, 40) || "Passkey",
  });
  markUsed(doc, c);
  await saveAuth(doc);
  return { ok: true };
}

function loginOptions(doc, rp) {
  if (!doc.passkeys.length) throw new ApiError("No Face ID unlock has been set up yet.", 400);
  const c = b64u(randomBytes(32));
  return {
    token: signPayload(doc, { k: "login", c, exp: Date.now() + 120000 }),
    options: {
      challenge: c,
      rpId: rp.id,
      userVerification: "required",
      timeout: 60000,
      allowCredentials: doc.passkeys.map((k) => ({ type: "public-key", id: k.id })),
    },
  };
}

async function passkeyLogin(doc, rp, body) {
  const c = challengeFrom(doc, body.token, "login");
  const key = doc.passkeys.find((k) => k.id === str(body.id));
  if (!key) throw new ApiError("That passkey is not recognised.", 401);
  const raw = checkClientData(body.clientDataJSON, "webauthn.get", c, rp.origin);
  const adBuf = unb64u(body.authenticatorData);
  const ad = parseAuthData(adBuf);
  if (!safeEq(b64u(ad.rpIdHash), b64u(sha256(rp.id)))) throw new ApiError("That passkey is for a different site.", 401);
  if (!(ad.flags & 0x01) || !(ad.flags & 0x04)) throw new ApiError("Face ID or a passcode is needed.", 401);
  let ok = false;
  try {
    ok = verifySignature("sha256", Buffer.concat([adBuf, sha256(raw)]), { key: createPublicKey({ key: key.jwk, format: "jwk" }), dsaEncoding: "der" }, unb64u(body.signature));
  } catch { ok = false; }
  if (!ok) throw new ApiError("That sign-in did not check out.", 401);
  if (key.counter > 0 && ad.counter > 0 && ad.counter <= key.counter) throw new ApiError("That passkey looks copied, so it was refused.", 401);
  key.counter = Math.max(key.counter || 0, ad.counter);
  markUsed(doc, c);
  await saveAuth(doc);
}

// ---------------------------------------------------------------- sales and phone alerts
// Orders are read from Discogs, kept in their own blob, and counted as unseen until you open the Sales card.
// An outside timer visits /api/cron/sales every few minutes, which runs this and sends a push for anything new.

const MAX_ORDERS = 100;
const MAX_SUBS = 10;

async function readSales() {
  const d = await store().get("sales", { type: "json" });
  const doc = d && typeof d === "object" && !Array.isArray(d) ? d : {};
  return { base: !!doc.base, at: Number(doc.at) || 0, cronAt: Number(doc.cronAt) || 0, orders: doc.orders && typeof doc.orders === "object" ? doc.orders : {} };
}
const saveSales = (doc) => store().setJSON("sales", doc);

async function readPush() {
  const d = await store().get("push", { type: "json" });
  const doc = d && typeof d === "object" && !Array.isArray(d) ? d : {};
  return { vapid: doc.vapid && doc.vapid.d ? doc.vapid : null, subs: Array.isArray(doc.subs) ? doc.subs : [] };
}
const savePush = (doc) => store().setJSON("push", doc);

async function pushKeys() {
  const doc = await readPush();
  if (!doc.vapid) {
    doc.vapid = makeVapidKeys();
    await savePush(doc);
  }
  return doc.vapid;
}

// Where an order is up to, from Discogs' own status: sold (new, or waiting for payment), progress, shipped. x is an order that does not count:
// cancelled in any of its spellings, refunded, or merged into another order (whose items would otherwise be counted twice).
export function stageOf(st) {
  const t = String(st || "").toLowerCase();
  if (/^cancel|refund|merged/.test(t)) return "x";
  if (/ship/.test(t)) return "shipped";
  if (/progress/.test(t)) return "progress";
  return "sold";
}
const isLive = (o) => stageOf(o.st) !== "x";
const unseenCount = (doc) => Object.values(doc.orders).filter((o) => (isLive(o) && !o.seen && stageOf(o.st) !== "shipped") || o.act).length;

// For each release that has sold since you logged it: how many copies are still in your log as active when Discogs says they have gone.
// A copy marked as sold in the app, on or after the sale, is taken off that number. This is what turns the green marker on.
export function owedFrom(orders, rows) {
  const byRel = {};
  for (const o of orders) {
    if (!isLive(o)) continue;
    for (const r of o.rel || []) (byRel[r] = byRel[r] || []).push(o);
  }
  const owed = {};
  const soldInfo = {};
  for (const [rel, list] of Object.entries(byRel)) {
    const mine = rows.filter((x) => x.discogs_id === rel);
    if (!mine.length) continue;
    const firstLogged = mine.map((x) => String(x.logged_at)).sort()[0].slice(0, 10);
    const eligible = list.filter((o) => String(o.n).slice(0, 10) >= firstLogged).sort((a, b) => String(a.n).localeCompare(String(b.n)));
    if (!eligible.length) continue;
    const firstSale = String(eligible[0].n).slice(0, 10);
    // Copies already marked sold for these sales, and copies marked sold and then returned (kept in their history), so a return does not flag the sale again
    const ids = new Set(eligible.map((o) => o.id));
    const returned = mine.reduce((t, x) => t + parseHistory(x.sold_history).filter((h) => String(h.at || "").slice(0, 10) >= firstSale && (!h.order || ids.has(h.order))).length, 0);
    const marked = mine.filter((x) => x.status === "sold" && String(x.sold_at || "").slice(0, 10) >= firstSale).length + returned;
    const n = Math.min(Math.max(eligible.length - marked, 0), mine.filter(isOwned).length);
    if (n > 0) {
      owed[rel] = n;
      const last = eligible[eligible.length - 1];
      soldInfo[rel] = { n: last.n, b: last.b, o: last.id, st: last.st, stage: stageOf(last.st) };
    }
  }
  return { owed, soldInfo };
}

function salesView(doc, rows) {
  const all = Object.entries(doc.orders).map(([id, o]) => ({ id, ...o }));
  const orders = all.sort((a, b) => String(b.n).localeCompare(String(a.n))).slice(0, 30);
  return { orders, unseen: unseenCount(doc), at: doc.at, base: doc.base, cron: !!env("CRON_KEY"), cd: !!env("CLICKDROP_API_KEY"), gm: !!env("GMAIL_SCRIPT_URL"), cronAt: doc.cronAt, ...(rows ? owedFrom(all, rows) : { owed: {}, soldInfo: {} }) };
}

function normaliseOrder(o) {
  const items = Array.isArray(o.items) ? o.items : [];
  const first = items[0] && items[0].release ? items[0].release : {};
  return {
    id: str(o.id),
    st: str(o.status),
    n: str(o.created),
    d: (str(first.description) || "A record").slice(0, 120),
    more: Math.max(items.length - 1, 0),
    rel: items.map((i) => i && i.release && i.release.id).filter(Boolean).map(String).slice(0, 40),
    // every record in the order, with its name, so the alert and the Sales card can list them all
    it: items.slice(0, 40).map((i) => ({ r: str(i && i.release && i.release.id), d: (str(i && i.release && i.release.description) || "A record").slice(0, 90), p: Number(i && i.price && i.price.value) || 0 })),
    fee: Number(o.fee && o.fee.value) || 0,
    ship: Number(o.shipping && o.shipping.value) || 0,
    v: Number(o.total && o.total.value) || 0,
    c: str(o.total && o.total.currency) || "GBP",
    b: str(o.buyer && o.buyer.username).slice(0, 60),
    la: str(o.last_activity),
  };
}

// Buyer messages. Discogs keeps the thread; the app reads it and replies through the same address.
function normaliseMessages(data, buyer) {
  const list = Array.isArray(data && data.messages) ? data.messages : [];
  return list
    .map((m) => {
      const from = str(m && m.from && m.from.username);
      return {
        at: str(m && m.timestamp),
        m: str(m && m.message).slice(0, 2000),
        me: !!from && from.toLowerCase() !== str(buyer).toLowerCase(),
        sys: str(m && m.type) !== "message",
      };
    })
    .filter((m) => m.m)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

async function orderMessages(oid, text) {
  const id = str(oid);
  const doc = await readSales();
  const o = doc.orders[id];
  if (!o) throw new ApiError("That order was not found.", 404);
  const url = "https://api.discogs.com/marketplace/orders/" + encodeURIComponent(id) + "/messages";
  if (text !== undefined) {
    const msg = str(text).trim();
    if (!msg) throw new ApiError("Write a message first.", 400);
    if (msg.length > 2000) throw new ApiError("That message is too long. Keep it under 2000 characters.", 400);
    const sent = await httpJson(url, { method: "POST", headers: discogsHeaders(true), body: { message: msg } });
    if (sent.status === 429) throw new ApiError("Discogs asked us to slow down. Try again in a minute.", 429);
    if (sent.status < 200 || sent.status >= 300) throw new ApiError("Discogs did not take the message: " + why(sent.status) + ".", 502);
  }
  const res = await httpJson(url + "?per_page=50", { headers: discogsHeaders() });
  if (res.status === 429) throw new ApiError("Discogs asked us to slow down. Try again in a minute.", 429);
  if (res.status !== 200) throw new ApiError("Discogs did not send the messages: " + why(res.status) + ".", 502);
  // Looking at the thread, or writing in it, settles the new-activity marker. Our own message moves the order's activity time, so note the new one.
  try {
    const det = await httpJson("https://api.discogs.com/marketplace/orders/" + encodeURIComponent(id), { headers: discogsHeaders() });
    if (det.status === 200 && det.data && det.data.last_activity) o.la = str(det.data.last_activity);
  } catch {}
  delete o.act;
  await saveSales(doc);
  return { ok: true, order: id, messages: normaliseMessages(res.data, o.b) };
}

// The full order, read live from Discogs when you open it. The postal address is personal data, so it is shown and then dropped: it is never saved in the app.
function addressText(a) {
  if (!a) return "";
  if (typeof a === "string") return a.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join("\n").slice(0, 600);
  if (typeof a === "object") {
    const parts = [a.name, a.address1, a.address2, a.address, a.street, a.city, a.state, a.region, a.zip, a.postal_code, a.country];
    return parts.map((x) => str(x).trim()).filter(Boolean).join("\n").slice(0, 600);
  }
  return "";
}

// Discogs has no email field on the order, but a buyer's address text can carry one (the docs show a PayPal address in it). Pull it out so it can be shown and copied on its own.
const EMAIL_RE = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;
function splitEmail(d) {
  const text = addressText(d.shipping_address);
  const hit = str(d.buyer && d.buyer.email) || str(d.email) || str(d.buyer_email) || (text.match(EMAIL_RE) || [""])[0];
  const email = (hit.match(EMAIL_RE) || [""])[0].slice(0, 120);
  const address = email ? text.split("\n").map((l) => l.replace(email, "").replace(/^\s*(e-?mail|paypal)\s*:?\s*$/i, "").trim()).filter(Boolean).join("\n") : text;
  return { address, email };
}

function orderDetailFrom(d) {
  const items = Array.isArray(d.items) ? d.items : [];
  // Discogs reports the total without postage, so what the buyer paid is the records plus postage
  const goods = items.reduce((t, i) => t + (Number(i && i.price && i.price.value) || 0), 0);
  const shipV = Number(d.shipping && d.shipping.value) || 0;
  const split = splitEmail(d);
  return {
    id: str(d.id),
    status: str(d.status),
    next: (Array.isArray(d.next_status) ? d.next_status : []).map(str).filter(Boolean).slice(0, 12),
    address: split.address,
    email: split.email,
    instr: str(d.additional_instructions).slice(0, 1000),
    ship: { method: str(d.shipping && d.shipping.method).slice(0, 80), v: Number(d.shipping && d.shipping.value) || 0, c: str(d.shipping && d.shipping.currency) || "GBP" },
    fee: Number(d.fee && d.fee.value) || 0,
    total: goods > 0 ? Math.round((goods + shipV) * 100) / 100 : (Number(d.total && d.total.value) || 0),
    c: str(d.total && d.total.currency) || "GBP",
    buyer: str(d.buyer && d.buyer.username).slice(0, 60),
    created: str(d.created),
    items: items.slice(0, 40).map((i) => ({
      r: str(i && i.release && i.release.id),
      d: (str(i && i.release && i.release.description) || "A record").slice(0, 120),
      p: Number(i && i.price && i.price.value) || 0,
      mc: str(i && i.media_condition).slice(0, 40),
      sc: str(i && i.sleeve_condition).slice(0, 40),
    })),
  };
}

async function fetchOrderLive(id) {
  const res = await httpJson("https://api.discogs.com/marketplace/orders/" + encodeURIComponent(id), { headers: discogsHeaders() });
  if (res.status === 429) throw new ApiError("Discogs asked us to slow down. Try again in a minute.", 429);
  if (res.status !== 200 || !res.data) throw new ApiError("Discogs did not send that order: " + why(res.status) + ".", 502);
  return res.data;
}

async function orderDetail(oid) {
  const id = str(oid);
  const doc = await readSales();
  if (!doc.orders[id]) throw new ApiError("That order was not found.", 404);
  return { ok: true, order: orderDetailFrom(await fetchOrderLive(id)) };
}

// Only these two moves are offered, and only when Discogs lists them as allowed for this order. Discogs tells the buyer about every change.
const STATUS_MOVES = ["In Progress", "Shipped"];
async function setOrderStatus(oid, want) {
  const id = str(oid);
  const status = STATUS_MOVES.find((m) => m.toLowerCase() === str(want).trim().toLowerCase());
  if (!status) throw new ApiError("That status cannot be set from here.", 400);
  const doc = await readSales();
  const o = doc.orders[id];
  if (!o) throw new ApiError("That order was not found.", 404);
  const live = await fetchOrderLive(id);
  const next = (Array.isArray(live.next_status) ? live.next_status : []).map(str);
  // Already there on Discogs (changed there, or the Sales list was out of date): nothing to send, just bring the app up to date.
  if (str(live.status).toLowerCase() === status.toLowerCase()) {
    o.st = str(live.status);
    if (live.last_activity) o.la = str(live.last_activity);
    await saveSales(doc);
    return { ok: true, st: o.st, la: o.la || "", same: true, order: orderDetailFrom(live) };
  }
  const allowed = next.find((n) => n.toLowerCase() === status.toLowerCase());
  if (!allowed) {
    throw new ApiError("Discogs does not allow \"" + status + "\" for this order right now" + (str(live.status) ? " (it is " + str(live.status) + ")" : "") + ". Change it on Discogs.", 409);
  }
  const res = await httpJson("https://api.discogs.com/marketplace/orders/" + encodeURIComponent(id), { method: "POST", headers: discogsHeaders(true), body: { status: allowed } });
  if (res.status === 429) throw new ApiError("Discogs asked us to slow down. Try again in a minute.", 429);
  if (res.status < 200 || res.status >= 300) throw new ApiError("Discogs did not change the status (" + res.status + "): " + why(res.status) + "." + theirWords(res.data), 502);
  const after = res.data && res.data.id ? res.data : await fetchOrderLive(id);
  o.st = str(after.status) || allowed;
  if (after.last_activity) o.la = str(after.last_activity);
  await saveSales(doc);
  return { ok: true, st: o.st, la: o.la || "", order: orderDetailFrom(after) };
}

// ---------- Royal Mail Click & Drop file: buyers' addresses as a spreadsheet you import in one go. Read live from Discogs, never saved.
const PLAIN_COLS = ["Order reference", "Name", "Address Line 1", "Address Line 2", "Address Line 3", "City", "County", "Postcode", "Country", "Email", "Records", "Contents", "Buyer notes"];
const CND_COLS = ["Order reference", "First Name", "Last Name", "Address Line 1", "Address Line 2", "Address Line 3", "City", "County", "Postcode", "Country", "Email"];
const UK_POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
const UK_NAMES = /^(united kingdom|uk|u\.k\.|great britain|gb|england|scotland|wales|northern ireland)$/i;

// All lower case or all upper case becomes Title Case. Anything already mixed is left as typed.
function neatCase(v) {
  const t = str(v).trim();
  if (!t || (t !== t.toLowerCase() && t !== t.toUpperCase())) return t;
  return t.toLowerCase().replace(/(^|[\s'\u2019(\/-])([a-z\u00e0-\u00ff])/g, (m, a, b) => a + b.toUpperCase());
}
function csvCell(v) {
  const t = str(v).replace(/^[=+\-@]+/, "").replace(/[\r\n]+/g, " ").trim();
  return /[",]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}

// Discogs gives the address as lines: name, street lines, then "town, county, POSTCODE", then the country.
export function splitAddress(text) {
  const flags = [];
  const lines = str(text).split("\n").map((l) => l.replace(/\s+,/g, ",").replace(/\s{2,}/g, " ").trim()).filter(Boolean);
  const out = { first: "", last: "", a1: "", a2: "", a3: "", city: "", county: "", postcode: "", country: "", flags };
  if (!lines.length) { flags.push("No address from Discogs"); return out; }
  const name = neatCase(lines[0]);
  const bits = name.split(/\s+/);
  if (bits.length > 2 && /^(mr|mrs|ms|miss|mx|dr|prof)\.?$/i.test(bits[0])) bits.shift();
  out.first = bits[0] || "";
  out.last = bits.slice(1).join(" ");
  if (/[^\u0000-\u024F]/.test(name)) flags.push("Name has characters Royal Mail may not accept");
  if (/\s@\s|@/.test(name)) flags.push("Name includes a business: check the name");
  let rest = lines.slice(1);
  if (rest.length && !/\d/.test(rest[rest.length - 1])) out.country = neatCase(rest.pop());
  if (rest.length < 2) flags.push("Address looks short");
  let at = -1, m = null;
  for (let i = rest.length - 1; i >= 0 && !m; i--) { const hit = rest[i].match(UK_POSTCODE); if (hit) { m = hit; at = i; } }
  let street = rest;
  if (m) {
    const before = rest[at].slice(0, m.index).replace(/[,\s]+$/, "");
    const parts = before ? before.split(",").map((x) => x.trim()).filter(Boolean) : [];
    out.postcode = (m[1] + " " + m[2]).toUpperCase();
    street = rest.slice(0, at);
    if (parts.length) { out.city = neatCase(parts[0]); out.county = neatCase(parts.slice(1).join(", ")); if (parts.length > 2) flags.push("Check the town and county"); }
    else if (street.length) out.city = neatCase(street.pop());
    if (out.country && !UK_NAMES.test(out.country)) flags.push("UK postcode but the country is " + out.country);
  } else {
    flags.push(!out.country || UK_NAMES.test(out.country) ? "No postcode found" : "Not a UK address: check town and postcode");
    const last = rest.length ? rest[rest.length - 1] : "";
    const tokens = last.split(/[\s,]+/).filter(Boolean);
    const digit = tokens.find((t) => /\d/.test(t));
    street = rest.slice(0, -1);
    if (digit) { out.postcode = digit.toUpperCase(); out.city = neatCase(tokens.filter((t) => t !== digit).join(" ")); }
    else out.city = neatCase(last);
  }
  if (!street.length && out.city) { street = [out.city]; flags.push("No street line found"); }
  out.a1 = neatCase(street[0] || "");
  out.a2 = neatCase(street[1] || "");
  out.a3 = street.slice(2).map(neatCase).join(", ");
  if (!out.a1) flags.push("No street line found");
  if (!out.city) flags.push("No town found");
  return out;
}

export function cndRow(id, address, email) {
  const a = splitAddress(address);
  return { cells: [id, a.first, a.last, a.a1, a.a2, a.a3, a.city, a.county, a.postcode, a.country, email], flags: a.flags };
}

// A plain spreadsheet for anyone who does not use Click & Drop: one row per order, with the records inside it
export function plainRow(id, d) {
  const a = splitAddress(d.address);
  const items = Array.isArray(d.items) ? d.items : [];
  return { cells: [id, [a.first, a.last].filter(Boolean).join(" "), a.a1, a.a2, a.a3, a.city, a.county, a.postcode, a.country, d.email, items.length, items.map((i) => i.d).join(" | "), d.instr], flags: a.flags };
}

async function clickAndDrop(ids, format) {
  const plain = format === "csv";
  const want = [...new Set((Array.isArray(ids) ? ids : []).map(str))].filter(Boolean).slice(0, 25);
  if (!want.length) throw new ApiError("No orders to send.", 400);
  const doc = await readSales();
  const rows = [(plain ? PLAIN_COLS : CND_COLS).map(csvCell).join(",")], flagged = [], skipped = [];
  for (const id of want) {
    const o = doc.orders[id];
    if (!o) { skipped.push(id); continue; }
    const d = orderDetailFrom(await fetchOrderLive(id));
    if (/^cancel|refund|merged/i.test(d.status)) { skipped.push(id); continue; }
    const r = plain ? plainRow(id, d) : cndRow(id, d.address, d.email);
    rows.push(r.cells.map(csvCell).join(","));
    if (r.flags.length) flagged.push({ id, b: str(o.b), flags: r.flags });
  }
  return { ok: true, csv: rows.join("\r\n") + "\r\n", count: rows.length - 1, flagged, skipped, format: plain ? "csv" : "cnd" };
}

// ---------------------------------------------------------------- Royal Mail Click & Drop API (optional)
// With CLICKDROP_API_KEY set, Post can create the orders in Click & Drop directly, with no file to import.
// Only the recipient, date and totals are sent. Weight, package size and service are left for Click & Drop, as with the file.
const CD_URL = "https://api.parcel.royalmail.com/api/v1/orders";
const CD_COUNTRIES = {
  ireland: "IE", france: "FR", germany: "DE", netherlands: "NL", "the netherlands": "NL", belgium: "BE", spain: "ES", italy: "IT", portugal: "PT", austria: "AT",
  switzerland: "CH", sweden: "SE", norway: "NO", denmark: "DK", finland: "FI", poland: "PL", "czech republic": "CZ", czechia: "CZ", hungary: "HU", greece: "GR",
  romania: "RO", bulgaria: "BG", croatia: "HR", slovenia: "SI", slovakia: "SK", estonia: "EE", latvia: "LV", lithuania: "LT", luxembourg: "LU", iceland: "IS",
  malta: "MT", cyprus: "CY", serbia: "RS", ukraine: "UA", turkey: "TR", jersey: "JE", guernsey: "GG", "isle of man": "IM",
  "united states": "US", "united states of america": "US", usa: "US", us: "US", canada: "CA", australia: "AU", "new zealand": "NZ", japan: "JP", china: "CN",
  "hong kong": "HK", singapore: "SG", "south korea": "KR", "korea, south": "KR", taiwan: "TW", israel: "IL", "south africa": "ZA", brazil: "BR", mexico: "MX",
  argentina: "AR", chile: "CL", india: "IN", thailand: "TH", malaysia: "MY", indonesia: "ID", philippines: "PH", "united arab emirates": "AE",
};
export function cdCountry(name) {
  const n = str(name).trim().toLowerCase();
  if (!n || UK_NAMES.test(n)) return "GB";
  return CD_COUNTRIES[n] || "";
}
// Click & Drop refuses empty strings for optional fields, so leave them out
const cdPrune = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v !== undefined && v !== null));
export function cdOrder(id, d, a, cc) {
  const two = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const total = two(d.total), ship = two(d.ship && d.ship.v);
  const when = new Date(d.created);
  return cdPrune({
    orderReference: str(id).slice(0, 40),
    isRecipientABusiness: false,
    recipient: cdPrune({
      address: cdPrune({
        fullName: [a.first, a.last].filter(Boolean).join(" ").slice(0, 210),
        addressLine1: str(a.a1).slice(0, 100), addressLine2: str(a.a2).slice(0, 100), addressLine3: str(a.a3).slice(0, 100),
        city: str(a.city).slice(0, 100), county: str(a.county).slice(0, 100), postcode: str(a.postcode).slice(0, 20), countryCode: cc,
      }),
      emailAddress: str(d.email).slice(0, 254),
    }),
    orderDate: (isNaN(when) ? new Date() : when).toISOString(),
    subtotal: Math.max(two(total - ship), 0), shippingCostCharged: ship, total, currencyCode: str(d.c).slice(0, 3) || "GBP",
    specialInstructions: str(d.instr).slice(0, 500),
  });
}
// Your Discogs seller and buyer ratings, for the line at the top of Sales. Asked at most every 6 hours, or on Check now.
async function readRating(force) {
  let doc = null;
  try { doc = await store().get("rating", { type: "json" }); } catch (e) { doc = null; }
  if (doc && !force && Date.now() - (doc.at || 0) < 6 * 3600000) return doc;
  try {
    const user = await discogsUsername();
    const { status, data } = await httpJson(`https://api.discogs.com/users/${encodeURIComponent(user)}`, { headers: discogsHeaders() });
    if (status !== 200) return doc;
    const fresh = { at: Date.now(), user, seller: Number(data.seller_rating) || 0, sn: Number(data.seller_num_ratings) || 0, buyer: Number(data.buyer_rating) || 0, bn: Number(data.buyer_num_ratings) || 0 };
    await store().setJSON("rating", fresh);
    return fresh;
  } catch (e) { return doc; }
}

async function readCdSent() {
  const d = await store().get("cdsent", { type: "json" });
  return d && typeof d === "object" && !Array.isArray(d) ? d : {};
}
const saveCdSent = (doc) => store().setJSON("cdsent", doc);
// Create the orders in Click & Drop. Returns what was made and what was refused, in plain words.
async function cdCreate(items) {
  const key = env("CLICKDROP_API_KEY");
  if (!key) throw new ApiError("No Click & Drop key is set. Add CLICKDROP_API_KEY in Netlify.", 400);
  const res = await httpJson(CD_URL, { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" }, body: { items }, timeoutMs: 20000 });
  if (res.status === 401 || res.status === 403) throw new ApiError("Click & Drop did not accept the key. Check CLICKDROP_API_KEY in Netlify.", 502);
  if (res.status === 429) throw new ApiError("Click & Drop asked us to slow down. Try again in a minute.", 429);
  const data = res.data || {};
  if (res.status >= 400 && !Array.isArray(data.failedOrders) && !Array.isArray(data.createdOrders)) {
    const bits = Array.isArray(data.errors) ? data.errors.map((e) => str(e && (e.errorMessage || e.message))).filter(Boolean) : [];
    throw new ApiError("Click & Drop refused the orders: " + (bits.join("; ") || str(data.message) || why(res.status)).slice(0, 300), 502);
  }
  const made = (Array.isArray(data.createdOrders) ? data.createdOrders : []).map((o) => ({ ref: str(o.orderReference), cd: str(o.orderIdentifier) }));
  const failed = (Array.isArray(data.failedOrders) ? data.failedOrders : []).map((f) => ({
    ref: str(f && f.order && f.order.orderReference),
    msg: (Array.isArray(f && f.errors) ? f.errors.map((e) => str(e && e.errorMessage)).filter(Boolean).join("; ") : "") || "Click & Drop refused it",
  }));
  return { made, failed };
}

// What Click & Drop knows about orders we sent it: has postage been bought, has it shipped, and what is the tracking number.
// This lookup has no account restriction (the label download does), but it is untested on pay-as-you-go accounts, so we only report what comes back.
export function cdStatusFrom(list, ids) {
  const by = {};
  for (const o of Array.isArray(list) ? list : []) if (o && o.orderReference) by[str(o.orderReference)] = o;
  return ids.map((id) => {
    const o = by[id];
    if (!o) return { id, state: "none", tracking: "" };
    const pk = (Array.isArray(o.packages) ? o.packages : []).find((p) => p && p.trackingNumber);
    const tracking = str(o.trackingNumber || (pk && pk.trackingNumber)).trim();
    const state = o.shippedOn ? "shipped" : o.printedOn || tracking ? "bought" : "waiting";
    return { id, state, tracking, printedOn: str(o.printedOn), shippedOn: str(o.shippedOn) };
  });
}
async function cdStatus(orders) {
  const key = env("CLICKDROP_API_KEY");
  if (!key) throw new ApiError("No Click & Drop key is set. Add CLICKDROP_API_KEY in Netlify.", 400);
  const ids = [...new Set((Array.isArray(orders) ? orders : []).map((x) => str(x).replace(/[^A-Za-z0-9-]/g, "")).filter(Boolean))].slice(0, 25);
  if (!ids.length) throw new ApiError("Pick an order first.", 400);
  const sent = await readCdSent();
  const path = ids.map((id) => (sent[id] && /^\d+$/.test(str(sent[id].cd)) ? str(sent[id].cd) : encodeURIComponent('"' + id + '"'))).join(";");
  const res = await httpJson(CD_URL + "/" + path, { headers: { Authorization: "Bearer " + key, Accept: "application/json" }, timeoutMs: 15000 });
  if (res.status === 401 || res.status === 403) throw new ApiError("Click & Drop did not accept the key. Check CLICKDROP_API_KEY in Netlify.", 502);
  if (res.status === 429) throw new ApiError("Click & Drop asked us to slow down. Try again in a minute.", 429);
  const list = res.status === 404 ? [] : res.data;
  if (res.status >= 400 && res.status !== 404) throw new ApiError("Click & Drop would not answer that: " + why(res.status) + ".", 502);
  const out = cdStatusFrom(list, ids);
  // A tracking number we do not have yet is kept straight away (it is stored in the app only, so nothing is sent to the buyer)
  const doc = await readSales();
  for (const r of out) {
    const o = doc.orders[r.id];
    if (r.tracking && o && !o.trk) {
      try { await setTracking(r.id, r.tracking, true); r.saved = true; } catch (e) { r.saved = false; }
    }
  }
  return { ok: true, orders: out };
}

// Where a record in an order is kept. A record already marked sold remembers where it lived (sold_from).
// Prefer the copy sold on this very order, then one still in stock, then one sold with no order recorded.
function whereIs(rows, orderId, rel) {
  if (!rel) return "";
  const same = rows.filter((r) => str(r.discogs_id) === rel);
  const sold = same.filter((r) => r.status === "sold" && str(r.sold_order) === orderId);
  const stock = same.filter(isOwned);
  const loose = same.filter((r) => r.status === "sold" && !str(r.sold_order));
  const pick = sold.length ? sold : stock.length ? stock : loose;
  const where = pick.map((r) => (r.status === "sold" ? str(r.sold_from) : str(r.location))).filter((w) => w && w !== SOLD_LOC);
  return [...new Set(where)].join(", ").slice(0, 80);
}

// Everything a printed label or packing slip needs, read live from Discogs and never saved
async function printData(ids, opts) {
  const push = !!(opts && opts.push), again = !!(opts && opts.again);
  const want = [...new Set((Array.isArray(ids) ? ids : []).map(str))].filter(Boolean).slice(0, 25);
  if (!want.length) throw new ApiError("No orders to print.", 400);
  const doc = await readSales();
  const log = await readLog();
  const orders = [], skipped = [], rows = [CND_COLS.map(csvCell).join(",")], cdItems = [], cdFailed = [];
  const sent = push ? await readCdSent() : {};
  const cd = { sent: [], already: [], failed: [], error: "" };
  for (const id of want) {
    if (!doc.orders[id]) { skipped.push(id); continue; }
    const d = orderDetailFrom(await fetchOrderLive(id));
    if (/^cancel|refund|merged/i.test(d.status)) { skipped.push(id); continue; }
    rows.push(cndRow(id, d.address, d.email).cells.map(csvCell).join(","));
    const a = splitAddress(d.address);
    const lines = [[a.first, a.last].filter(Boolean).join(" "), a.a1, a.a2, a.a3, a.city, a.county, a.postcode, a.country && !UK_NAMES.test(a.country) ? a.country : ""].filter(Boolean);
    orders.push({ id, buyer: d.buyer, lines, items: d.items.map((i) => ({ ...i, w: whereIs(log, id, i.r) })), ship: d.ship, total: d.total, c: d.c, created: d.created, flags: a.flags });
    if (push) {
      const cc = cdCountry(a.country);
      if (sent[id] && !again) cd.already.push(id);
      else if (!cc) cd.failed.push({ ref: id, msg: "Country not recognised: " + (a.country || "none given") });
      else cdItems.push(cdOrder(id, d, a, cc));
    }
  }
  if (cdItems.length) {
    try {
      const out = await cdCreate(cdItems);
      cd.failed.push(...out.failed);
      cd.sent = out.made.map((m) => m.ref);
      if (out.made.length) {
        const latest = await readCdSent();
        for (const m of out.made) latest[m.ref] = { cd: m.cd, at: new Date().toISOString() };
        await saveCdSent(latest);
      }
    } catch (e) {
      cd.error = (e && e.message) || "Could not reach Click & Drop.";
    }
  }
  return { ok: true, orders, skipped, csv: rows.join("\r\n") + "\r\n", ...(push ? { cd } : {}) };
}

async function fetchOrders() {
  const res = await httpJson("https://api.discogs.com/marketplace/orders?sort=created&sort_order=desc&per_page=25", { headers: discogsHeaders() });
  if (res.status === 429) throw new ApiError("Discogs asked us to slow down. Try again in a minute.", 429);
  if (res.status === 401 || res.status === 403) throw new ApiError("Discogs would not list your orders. Check DISCOGS_TOKEN belongs to your seller account.", 502);
  if (res.status !== 200) throw new ApiError("Discogs did not send your orders: " + why(res.status) + ".", 502);
  return (Array.isArray(res.data && res.data.orders) ? res.data.orders : []).map(normaliseOrder).filter((o) => o.id);
}

const money = (v, c) => (c === "GBP" ? "£" : c + " ") + Number(v).toFixed(2);

async function pushToPhones(message, opts) {
  const mine = str(opts && opts.mine);
  const doc = await readPush();
  if (!doc.subs.length) return { sent: 0, removed: 0, results: [], registered: 0, meFound: mine ? false : null };
  const keys = await pushKeys();
  const subject = vapidSubject(env("VAPID_SUBJECT"), env("URL"));
  let sent = 0;
  const dead = new Set();
  const results = [];
  await Promise.all(
    doc.subs.map(async (sub) => {
      let host = "";
      try { host = new URL(sub.endpoint).hostname; } catch { host = "unknown"; }
      try {
        const { status, reason } = await sendPush(sub, message, keys, subject, { ttl: opts && opts.ttl });
        results.push({ host, status, reason, label: sub.label || "", me: !!mine && sub.endpoint === mine });
        if (status >= 200 && status < 300) sent++;
        else {
          console.log("Push refused:", host, status, reason);
          if (status === 404 || status === 410) dead.add(sub.endpoint);
        }
      } catch (e) {
        // one phone failing must not stop the others
        console.log("Push failed:", host, e && e.message);
        results.push({ host, status: 0, reason: String((e && e.message) || "").slice(0, 160), label: sub.label || "", me: !!mine && sub.endpoint === mine });
      }
    }),
  );
  if (dead.size) {
    const latest = await readPush();
    latest.subs = latest.subs.filter((x) => !dead.has(x.endpoint));
    await savePush(latest);
  }
  // me: whether the phone asking is one of the registered ones (a phone that is not will never get an alert)
  return { sent, removed: dead.size, results, registered: doc.subs.length, meFound: !mine ? null : doc.subs.some((x) => x.endpoint === mine) };
}

// The names of the records in an order, one per line, as many as fit, then how many more
function itemLines(o, max) {
  const names = Array.isArray(o.it) && o.it.length ? o.it.map((i) => i.d) : [o.d].concat(Array(o.more || 0).fill(null)).filter((x, i) => i === 0 || x !== null);
  const total = Array.isArray(o.it) && o.it.length ? o.it.length : 1 + (o.more || 0);
  const shown = (Array.isArray(o.it) && o.it.length ? names : [o.d]).slice(0, max).map((d) => (d.length > 60 ? d.slice(0, 57) + "..." : d));
  const rest = total - shown.length;
  return rest > 0 ? shown.concat("+ " + rest + " more") : shown;
}

function saleMessage(fresh, unseen) {
  if (fresh.length === 1) {
    const o = fresh[0];
    const count = 1 + (o.more || 0);
    if (count === 1) return { title: "Sold: " + o.d, body: money(o.v, o.c) + (o.b ? " to " + o.b : ""), tag: "sale", url: "/#sell", count: unseen };
    return {
      title: count + " records sold" + (o.b ? " to " + o.b : ""),
      body: itemLines(o, 5).concat(money(o.v, o.c) + " in all").join("\n"),
      tag: "sale", url: "/#sell", count: unseen,
    };
  }
  const total = fresh.reduce((t, o) => t + o.v, 0);
  const records = fresh.reduce((t, o) => t + 1 + (o.more || 0), 0);
  const lines = fresh.slice(0, 4).map((o) => (o.b || "A buyer") + ": " + (o.more ? 1 + o.more + " records" : o.d.length > 40 ? o.d.slice(0, 37) + "..." : o.d) + ", " + money(o.v, o.c));
  if (fresh.length > 4) lines.push("+ " + (fresh.length - 4) + " more orders");
  lines.push(money(total, fresh[0].c) + " in all");
  return { title: fresh.length + " orders, " + records + " records sold", body: lines.join("\n"), tag: "sale", url: "/#sell", count: unseen };
}

// push: true from the schedule (phone is told), false from the page (you are already looking at it).
// The first ever check only notes what is there, so old orders do not set off a flood.
export async function runSalesCheck({ push = true } = {}) {
  const doc = await readSales();
  const got = await fetchOrders();
  const baseline = !doc.base;
  const fresh = [];
  const msgFresh = [];
  for (const o of got) {
    const known = doc.orders[o.id];
    if (known) {
      // The order's activity time moved with nothing else new: the buyer has probably written. Orders that are over are left alone.
      if (o.la && known.la !== undefined && known.la !== o.la && known.st === o.st) { known.act = true; if (push) msgFresh.push({ id: o.id, b: known.b || o.b }); }
      if (o.la) known.la = o.la;
      known.st = o.st;
      if (!Array.isArray(known.it) || known.it.length < o.it.length || known.it.some((i) => i.p === undefined)) known.it = o.it;
      if (known.fee === undefined) { known.fee = o.fee; known.ship = o.ship; }
      if (!Array.isArray(known.rel) || known.rel.length < o.rel.length) known.rel = o.rel;
      known.more = o.more;
      continue;
    }
    const over = !isLive(o);   // cancelled or refunded before we saw it: keep it quietly so its messages can still be read
    // pend: the page saw this order first (no push goes out from the page), so the next push-enabled check owes the phone an alert
    const entry = { la: o.la, st: o.st, n: o.n, d: o.d, more: o.more, rel: o.rel, it: o.it, fee: o.fee, ship: o.ship, v: o.v, c: o.c, b: o.b, seen: baseline || over, notified: baseline || !push || over };
    if (!baseline && !push && !over) entry.pend = true;
    doc.orders[o.id] = entry;
    if (!baseline && push && !over) fresh.push(entry);
  }
  if (push) {
    for (const e of Object.values(doc.orders)) {
      if (!e.pend) continue;
      delete e.pend;
      if (isLive(e) && !fresh.includes(e)) fresh.push(e);
    }
  }
  const keep = Object.entries(doc.orders).sort((a, b) => String(b[1].n).localeCompare(String(a[1].n))).slice(0, MAX_ORDERS);
  doc.orders = Object.fromEntries(keep);
  doc.base = true;
  doc.at = Date.now();
  let autoSold = 0, despatched = 0;
  try { autoSold = await autoSoldShipped(doc); } catch (e) { /* the sales check carries on */ }
  const askCd = !!env("CLICKDROP_API_KEY") && Date.now() - (Number(doc.cdAuto) || 0) > 4 * 60 * 1000;
  if (askCd) doc.cdAuto = Date.now();
  await saveSales(doc);
  if (askCd) {
    try { despatched = await autoDespatch(doc); } catch (e) { /* Click & Drop can wait for the next check */ }
    if (despatched) {
      const after = await readSales();
      try { autoSold += await autoSoldShipped(after); } catch (e) { /* next check */ }
      await saveSales(after);
      Object.assign(doc, after);
    }
  }
  let sent = 0;
  if (fresh.length) sent = (await pushToPhones(saleMessage(fresh, unseenCount(doc)))).sent;
  for (const f of msgFresh.slice(0, 3)) {
    let body = "Open the order to read it.";
    try {
      const r = await httpJson("https://api.discogs.com/marketplace/orders/" + encodeURIComponent(f.id) + "/messages?per_page=50", { headers: discogsHeaders() });
      const last = normaliseMessages(r.data, f.b).filter((m) => !m.sys && !m.me).pop();
      if (last) body = last.m.length > 120 ? last.m.slice(0, 117) + "..." : last.m;
    } catch {}
    sent += (await pushToPhones({ title: "Message from " + (f.b || "a buyer"), body, tag: "msg", url: "/#sell", count: unseenCount(doc) })).sent;
  }
  return { fresh: fresh.length, sent, autoSold, despatched, ...salesView(doc, await readLog()), cdSent: Object.keys(await readCdSent()) };
}

async function markSalesSeen() {
  const doc = await readSales();
  for (const o of Object.values(doc.orders)) o.seen = true;
  await saveSales(doc);
  return { ...salesView(doc, await readLog()), cdSent: Object.keys(await readCdSent()) };
}

async function addSubscription(sub) {
  if (!validSubscription(sub)) throw new ApiError("That phone address was not accepted.", 400);
  const doc = await readPush();
  doc.subs = doc.subs.filter((x) => x.endpoint !== sub.endpoint);
  // A short name for the device, so a test can say which one it reached
  const label = str(sub.label).replace(/[^\w .+-]/g, "").trim().slice(0, 24);
  doc.subs.unshift({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, label, at: Date.now() });
  doc.subs = doc.subs.slice(0, MAX_SUBS);
  await savePush(doc);
  return { ok: true, count: doc.subs.length };
}

async function removeSubscription(endpoint) {
  const doc = await readPush();
  doc.subs = doc.subs.filter((x) => x.endpoint !== str(endpoint));
  await savePush(doc);
  return { ok: true, count: doc.subs.length };
}

// Devices registered before names existed, and never seen since. Every device that opens the app puts its name back, so a live one is not lost.
async function pruneSubscriptions(keep) {
  const doc = await readPush();
  const before = doc.subs.length;
  doc.subs = doc.subs.filter((x) => x.label || x.endpoint === str(keep));
  await savePush(doc);
  return { ok: true, removed: before - doc.subs.length, count: doc.subs.length };
}

// The ten-minute timer. A free outside service visits /api/cron/sales?key=... (or sends the key in an x-cron-key header).
// It works on a drag-and-drop deploy, which cannot run Netlify scheduled functions. Off unless CRON_KEY is set.
async function cronSales(req, url) {
  const want = env("CRON_KEY");
  if (!want) return reply({ error: "Not found" }, 404);
  const got = req.headers.get("x-cron-key") || url.searchParams.get("key") || "";
  if (!timingSafeEqual(sha256(Buffer.from(got)), sha256(Buffer.from(want)))) {
    await new Promise((r) => setTimeout(r, 500));
    return reply({ error: "Not allowed" }, 401);
  }
  const doc = await readSales();
  // Never more than one Discogs check a minute, even if the key leaks
  if (Date.now() - doc.cronAt < 60000) return reply({ ok: true, skipped: true });
  doc.cronAt = Date.now();
  await saveSales(doc);
  const out = await runSalesCheck({ push: true });
  return reply({ ok: true, fresh: out.fresh, sent: out.sent, unseen: out.unseen });
}

// ---------------------------------------------------------------- your Discogs listings
// A cached copy of what you have for sale, so a record can be matched to its listing. Changing a price is guarded:
// the live listing is read first, only the price is changed, and the result is read back to prove Discogs took it.

const normaliseListing = (l) => ({
  id: str(l.id),
  ao: !!l.allow_offers,
  rel: str(l.release && l.release.id),
  v: Number(l.price && l.price.value) || 0,
  c: str(l.price && l.price.currency) || "GBP",
  cond: str(l.condition),
  sl: str(l.sleeve_condition),
  st: str(l.status),
  at: str(l.posted),
  d: str(l.release && l.release.description).slice(0, 100),
  ext: str(l.external_id).slice(0, 60),
  th: str(l.release && l.release.thumbnail).slice(0, 300),
});

async function readListings() {
  const d = await store().get("listings", { type: "json" });
  return d && typeof d === "object" && !Array.isArray(d) ? { at: Number(d.at) || 0, items: d.items && typeof d.items === "object" ? d.items : {} } : { at: 0, items: {} };
}

function listingsView(doc) {
  return { at: doc.at, count: Object.keys(doc.items).length, items: Object.values(doc.items) };
}

// One page of your inventory per call. The page runs For Sale and then Draft, and the new copy replaces the old only after the last page.
// first: start a fresh copy. last: this is the final status in the run.
async function syncListingsPage(page, statusIn, firstIn, lastIn) {
  const n = Math.max(1, Math.min(Number(page) || 1, 200));
  const status = statusIn === "Draft" ? "Draft" : "For Sale";
  const first = firstIn !== undefined ? !!firstIn : status === "For Sale" && n === 1;
  const last = lastIn !== undefined ? !!lastIn : true;
  const user = await discogsUsername();
  const res = await httpJson(`https://api.discogs.com/users/${user}/inventory?status=${encodeURIComponent(status)}&per_page=100&page=${n}&sort=listed&sort_order=desc`, { headers: discogsHeaders() });
  if (res.status === 429) throw new ApiError("Discogs asked us to slow down. Try again in a minute.", 429);
  if (res.status === 401 || res.status === 403) throw new ApiError("Discogs would not list your inventory. Check DISCOGS_TOKEN belongs to your seller account.", 502);
  const prior = first ? {} : ((await store().get("listings_build", { type: "json" })) || {});
  if (res.status === 404) {
    if (last) return { page: n, pages: 1, got: 0, done: true, ...(await finishListings(prior)) };
    await store().setJSON("listings_build", prior);
    return { page: n, pages: 1, got: 0, done: false };
  }
  if (res.status !== 200) throw new ApiError("Discogs did not send your listings: " + why(res.status) + ".", 502);
  const pages = Math.max(Number(res.data && res.data.pagination && res.data.pagination.pages) || 1, 1);
  const got = (Array.isArray(res.data && res.data.listings) ? res.data.listings : []).map(normaliseListing).filter((l) => l.id);
  const items = { ...prior };
  for (const l of got) items[l.id] = l;
  if (n >= pages && last) return { page: n, pages, got: got.length, done: true, ...(await finishListings(items)) };
  await store().setJSON("listings_build", items);
  return { page: n, pages, got: got.length, done: false };
}

async function finishListings(items) {
  const old = (await readListings()).items;
  for (const id of Object.keys(items)) {
    if (!items[id].ext && old[id] && old[id].ext) items[id].ext = old[id].ext;
  }
  await store().setJSON("listings", { at: Date.now(), items });
  await store().setJSON("listings_build", {});
  return { count: Object.keys(items).length };
}

async function getListing(id) {
  const res = await httpJson(`https://api.discogs.com/marketplace/listings/${id}`, { headers: discogsHeaders() });
  if (res.status === 404) throw new ApiError("Discogs could not find that listing. It may have sold. Sync your listings.", 404);
  if (res.status === 429) throw new ApiError("Discogs asked us to slow down. Try again in a minute.", 429);
  if (res.status === 401 || res.status === 403) throw new ApiError("Discogs would not let this token read that listing.", 502);
  if (res.status !== 200 || !res.data || !res.data.price) throw new ApiError("Discogs did not send the listing: " + why(res.status) + ".", 502);
  return res.data;
}

const LISTING_GRADES = ["Mint (M)", "Near Mint (NM or M-)", "Very Good Plus (VG+)", "Very Good (VG)", "Good Plus (G+)", "Good (G)", "Fair (F)", "Poor (P)"];
const SLEEVE_GRADES = [...LISTING_GRADES, "Generic", "Not Graded", "No Cover"];

// Changes the price and/or grading of one live listing. Everything else goes back exactly as it is now, and the
// result is read back from Discogs. Success is only reported if Discogs shows what was asked for.
async function updateListing(idIn, change, relIn) {
  const id = str(idIn);
  if (!/^\d{1,12}$/.test(id)) throw new ApiError("That listing id is not valid.", 400);
  const want = {};
  if (change.price !== undefined && change.price !== null && change.price !== "") {
    const price = Math.round(Number(change.price) * 100) / 100;
    if (!Number.isFinite(price) || price <= 0 || price > 100000) throw new ApiError("Enter a price above zero, up to 100,000.", 400);
    want.price = price;
  }
  if (change.condition !== undefined && change.condition !== null && change.condition !== "") {
    if (!LISTING_GRADES.includes(change.condition)) throw new ApiError("That media grade is not one Discogs accepts.", 400);
    want.condition = change.condition;
  }
  if (change.sleeve_condition !== undefined && change.sleeve_condition !== null && change.sleeve_condition !== "") {
    if (!SLEEVE_GRADES.includes(change.sleeve_condition)) throw new ApiError("That sleeve grade is not one Discogs accepts.", 400);
    want.sleeve_condition = change.sleeve_condition;
  }
  if (change.status !== undefined && change.status !== null && change.status !== "") {
    if (change.status !== "Draft" && change.status !== "For Sale") throw new ApiError("Choose Draft or For Sale.", 400);
    want.status = change.status;
  }
  if (typeof change.allow_offers === "boolean") want.allow_offers = change.allow_offers;
  // Comments (your flags and notes, as buyers read them) and the private location come from your own log row, never from the page
  const fl = change.from_log && typeof change.from_log === "object" ? change.from_log : null;
  const logFields = fl && Array.isArray(fl.fields) ? fl.fields.filter((f) => f === "comments" || f === "location") : [];
  if (!Object.keys(want).length && !logFields.length) throw new ApiError("Nothing to change.", 400);

  const cur = await getListing(id);
  if (relIn && str(cur.release && cur.release.id) !== str(relIn)) throw new ApiError("That listing is for a different record. Sync your listings and try again.", 409);
  if (logFields.length) {
    const row = (await readLog()).find((r) => r.discogs_id === str(cur.release && cur.release.id) && r.logged_at === str(fl.at) && isActive(r));
    if (!row) throw new ApiError("That log entry was not found.", 404);
    if (logFields.includes("comments")) want.comments = commentsOf(row.notes).slice(0, 1000);
    if (logFields.includes("location")) want.location = str(row.location).slice(0, 120);
  }
  if (cur.status !== "For Sale" && cur.status !== "Draft") throw new ApiError("That listing is " + (cur.status || "not for sale") + ", so it cannot be changed.", 409);
  const was = Number(cur.price.value) || 0;

  const body = { release_id: Number(cur.release && cur.release.id), condition: want.condition || cur.condition, price: want.price !== undefined ? want.price : was, status: want.status || cur.status };
  if (want.sleeve_condition) body.sleeve_condition = want.sleeve_condition;
  if (want.comments !== undefined) body.comments = want.comments;
  if (want.location !== undefined) body.location = want.location;
  if (want.allow_offers !== undefined) body.allow_offers = want.allow_offers;
  for (const k of ["sleeve_condition", "comments", "allow_offers", "external_id", "location", "weight", "format_quantity"]) {
    if (body[k] === undefined && cur[k] !== undefined && cur[k] !== null) body[k] = cur[k];
  }
  const res = await httpJson(`https://api.discogs.com/marketplace/listings/${id}`, { method: "POST", headers: discogsHeaders(true), body });
  if (res.status === 429) throw new ApiError("Discogs asked us to slow down. Try again in a minute.", 429);
  if (res.status === 401 || res.status === 403) throw new ApiError("Discogs would not let this token change listings. It needs to belong to the seller account.", 502);
  if (res.status === 404) throw new ApiError("Discogs could not find that listing. It may have sold. Sync your listings.", 404);
  if (res.status !== 200 && res.status !== 204) throw new ApiError("Discogs refused the change" + (res.data && res.data.message ? ": " + String(res.data.message).slice(0, 160) : ": " + why(res.status)) + ".", 502);

  const after = await getListing(id);
  const now = Number(after.price.value) || 0;
  if (want.price !== undefined && Math.abs(now - want.price) > 0.005) throw new ApiError("Discogs did not apply the new price. It still shows " + now.toFixed(2) + ".", 502);
  if (want.condition && after.condition !== want.condition) throw new ApiError("Discogs did not apply the new media grade. It still shows " + str(after.condition) + ".", 502);
  if (want.sleeve_condition && after.sleeve_condition !== want.sleeve_condition) throw new ApiError("Discogs did not apply the new sleeve grade. It still shows " + str(after.sleeve_condition) + ".", 502);
  if (want.status && after.status !== want.status) throw new ApiError("Discogs did not change the status. It still shows " + str(after.status) + ".", 502);
  if (want.comments !== undefined && str(after.comments).trim() !== want.comments.trim()) throw new ApiError("Discogs did not apply the new comments.", 502);
  if (want.allow_offers !== undefined && !!after.allow_offers !== want.allow_offers) throw new ApiError("Discogs did not change whether offers are allowed.", 502);
  if (want.location !== undefined && str(after.location).trim() !== want.location.trim()) throw new ApiError("Discogs did not apply the new private location.", 502);

  const doc = await readListings();
  if (doc.items[id]) {
    doc.items[id].v = now;
    doc.items[id].cond = str(after.condition);
    doc.items[id].sl = str(after.sleeve_condition);
    doc.items[id].st = str(after.status);
    doc.items[id].ao = !!after.allow_offers;
    await store().setJSON("listings", doc);
  }
  return {
    ok: true, id, was, price: now, currency: str(after.price.currency) || "GBP",
    condition: str(after.condition), sleeve_condition: str(after.sleeve_condition), status: str(after.status),
    comments: str(after.comments), location: str(after.location),
    wasCondition: str(cur.condition), wasSleeve: str(cur.sleeve_condition), wasStatus: str(cur.status),
  };
}

// The older, price-only call
async function setListingPrice(idIn, priceIn, relIn) {
  if (priceIn === undefined || priceIn === null || priceIn === "") throw new ApiError("Enter a price above zero, up to 100,000.", 400);
  return updateListing(idIn, { price: priceIn }, relIn);
}

// The reference a listing carries so it can be matched to its log row later
const externalIdFor = (row) => "RS-" + str(row.discogs_id) + "-" + str(row.logged_at).replace(/\D/g, "").slice(0, 14);

// Creates one listing from one log row, with the same fields the CSV would have carried: the price you set, else the suggested price,
// else the lowest listing; the grades; your notes as comments; and the location. Draft stays private until you publish it on Discogs.
async function createListingFromLog(idIn, atIn, statusIn, offersIn) {
  const status = statusIn === "For Sale" || statusIn === "Draft" ? statusIn : "";
  if (!status) throw new ApiError("Choose Draft or For Sale.", 400);
  const id = str(idIn);
  if (!/^\d{1,12}$/.test(id)) throw new ApiError("That record id is not valid.", 400);
  const rows = await readLog();
  const row = rows.find((r) => r.discogs_id === id && isOwned(r) && (!atIn || r.logged_at === str(atIn)));
  if (!row) throw new ApiError("That record is not in your log.", 404);

  const price = Number(priceOf(row));
  if (!(price > 0)) throw new ApiError("That record has no price. Set an asking price first.", 422);
  const condition = DISCOGS_CONDITION[row.condition];
  if (!condition) throw new ApiError("Set a media condition before listing it. Fair or Poor and Not graded cannot be listed from here.", 422);
  const external_id = externalIdFor(row);

  const cache = await readListings();
  if (Object.values(cache.items).some((l) => l.ext === external_id)) throw new ApiError("That copy is already listed on Discogs.", 409);

  const body = { release_id: Number(id), condition, price, status, external_id };
  if (typeof offersIn === "boolean") body.allow_offers = offersIn;
  const sleeve = DISCOGS_SLEEVE[row.sleeve_condition];
  if (sleeve) body.sleeve_condition = sleeve;
  const comments = commentsOf(row.notes).slice(0, 1000);
  if (comments) body.comments = comments;
  const location = str(row.location).slice(0, 120);
  if (location) body.location = location;

  const res = await httpJson("https://api.discogs.com/marketplace/listings", { method: "POST", headers: discogsHeaders(true), body });
  if (res.status === 429) throw new ApiError("Discogs asked us to slow down. Try again in a minute.", 429);
  if (res.status === 401 || res.status === 403) throw new ApiError("Discogs would not let this token create listings. It needs to belong to the seller account.", 502);
  if (res.status === 404) throw new ApiError("Discogs does not know that release.", 404);
  if (res.status !== 200 && res.status !== 201) throw new ApiError("Discogs refused the listing" + (res.data && res.data.message ? ": " + String(res.data.message).slice(0, 160) : ": " + why(res.status)) + ".", 502);
  const listingId = str(res.data && res.data.listing_id);
  if (!listingId) throw new ApiError("Discogs did not say whether the listing was created. Sync your listings and check before trying again.", 502);

  // Read it back. If that fails the listing still exists, so it is kept and reported as unchecked.
  let after = null;
  try { after = await getListing(listingId); } catch { after = null; }
  const entry = {
    id: listingId, rel: id, v: after ? Number(after.price.value) || price : price, c: after ? str(after.price.currency) || "GBP" : env("CURRENCY", "GBP"),
    cond: after ? str(after.condition) : condition, sl: after ? str(after.sleeve_condition) : (sleeve || ""), st: after ? str(after.status) : status,
    at: new Date().toISOString(), d: str(row.artist) + " - " + str(row.title), ext: external_id,
  };
  cache.items[listingId] = entry;
  await store().setJSON("listings", { at: cache.at || Date.now(), items: cache.items });
  if (after && (Math.abs(entry.v - price) > 0.005 || entry.st !== status)) {
    throw new ApiError("Discogs created listing " + listingId + " but it shows " + entry.st + " at " + entry.v.toFixed(2) + ". Check it on Discogs.", 502);
  }
  return { ok: true, id: listingId, rel: id, price: entry.v, currency: entry.c, status: entry.st, verified: !!after, item: entry };
}

// ---------------------------------------------------------------- hello (the optional install counter)
// A person can choose to say hello. Their copy then sends a random ID, the app build, their time zone and an optional email,
// at most once a day, to the maker's own site, which keeps it. Setting HELLO_COLLECT=on makes a site that collector.
// Nothing is sent unless the person said yes, and saying no deletes their entry.
const HELLO_URL = "https://recordscan.netlify.app/api/hello";
const HELLO_MAX = 1000;
export const validEmail = (e) => typeof e === "string" && e.length <= 120 && /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e);
const cleanTz = (v) => { const s = str(v); return s.length <= 50 && /^([A-Za-z_]+(\/[A-Za-z_+\-0-9]+){1,2}|UTC)$/.test(s) ? s : ""; };

// A running total of label scans on this copy. It only leaves the copy if the person opted in to share it.
// Scans before this counter existed are estimated from the records already in the log (one record, one scan), once.
async function scanCounter() {
  const d = await store().get("scans", { type: "json" });
  if (d && Number.isFinite(Number(d.n))) return Math.max(0, Math.floor(Number(d.n)));
  let seed = 0;
  try { const rows = await store().get("log", { type: "json" }); seed = Array.isArray(rows) ? rows.length : 0; } catch { seed = 0; }
  await store().setJSON("scans", { n: seed, seeded: true });
  return seed;
}
async function countScan() {
  try { const n = await scanCounter(); await store().setJSON("scans", { n: n + 1 }); } catch { /* never block a scan */ }
}
async function scanTotal() {
  try { return await scanCounter(); } catch { return 0; }
}
async function helloState() {
  const d = await store().get("hello", { type: "json" });
  return d && typeof d === "object" ? d : { on: false };
}
async function sendHello(payload) {
  try {
    const { status } = await httpJson(env("HELLO_URL") || HELLO_URL, { method: "POST", headers: { "content-type": "application/json" }, body: payload, timeoutMs: 5000 });
    return status === 200;
  } catch { return false; }
}
// Once a day (or at once when someone has just said yes), tell the collector this copy is alive.
async function maybeHello(force, tz) {
  try {
    const h = await helloState();
    if (!h.on || !h.id) return;
    const z = cleanTz(tz);
    if (z && h.tz !== z) { h.tz = z; await store().setJSON("hello", h); }
    if (!force && Date.now() - (h.sent || 0) < 20 * 3600 * 1000) return;
    const p = { id: h.id, build: buildNo(SERVER_BUILD), email: h.email || "", tz: h.tz || "" };
    if (h.scans) p.scans = await scanTotal();
    if (await sendHello(p)) {
      h.sent = Date.now();
      await store().setJSON("hello", h);
    }
  } catch { /* never let this get in the way of the app */ }
}
async function setHello(body) {
  const cur = await helloState();
  if (body.on !== true) {
    if (cur.on && cur.id) await sendHello({ id: cur.id, remove: true });
    await store().setJSON("hello", { on: false, id: cur.id || "" });
    return { on: false, email: "" };
  }
  const email = str(body.email);
  if (email && !validEmail(email)) throw new ApiError("That email does not look right. Leave it blank if you would rather not add one.", 400);
  await store().setJSON("hello", { on: true, id: cur.id || randomBytes(12).toString("hex"), email, tz: cleanTz(body.tz) || cur.tz || "", scans: true, sent: 0 });
  await maybeHello(true);
  return { on: true, email, scans: true };
}
// The collector: a public address that only works on a site with HELLO_COLLECT=on. It accepts a tiny, checked payload and nothing else.
async function helloCollect(body) {
  if (env("HELLO_COLLECT") !== "on") throw new ApiError("Not found", 404);
  const id = str(body.id);
  if (!/^[a-f0-9]{24}$/.test(id)) throw new ApiError("That did not look right.", 400);
  const key = "inst:" + id;
  if (body.remove === true) { await store().delete(key); return { ok: true }; }
  const build = Math.floor(Number(body.build));
  if (!(build >= 1 && build <= 99999)) throw new ApiError("That did not look right.", 400);
  const prev = await store().get(key, { type: "json" });
  if (!prev) {
    const { blobs } = await store().list({ prefix: "inst:" });
    if (blobs.length >= HELLO_MAX) throw new ApiError("Full for now.", 429);
  }
  const email = str(body.email);
  const now = Date.now();
  const row = { id, first: prev ? prev.first : now, last: now, build, tz: cleanTz(body.tz), email: validEmail(email) ? email : "", pings: (prev ? prev.pings || 0 : 0) + 1 };
  const sc = Number(body.scans);
  if (Number.isFinite(sc) && sc >= 0 && sc <= 10000000) {
    row.scans = Math.floor(sc);
    // Remember where the count stood on the first report, so a rate can be worked out later
    row.scans0 = prev && prev.scans0 !== undefined ? prev.scans0 : row.scans;
    row.scans0At = prev && prev.scans0At ? prev.scans0At : now;
  }
  await store().setJSON(key, row);
  return { ok: true };
}
async function installsView() {
  if (env("HELLO_COLLECT") !== "on") throw new ApiError("Not found", 404);
  const { blobs } = await store().list({ prefix: "inst:" });
  const rows = (await Promise.all(blobs.slice(0, HELLO_MAX).map((b) => store().get(b.key, { type: "json" })))).filter(Boolean);
  rows.sort((a, b) => b.last - a.last);
  const week = Date.now() - 7 * 86400000;
  // Scans per week for each install that has reported for at least two days, and the average across them
  const rates = rows.filter((r) => r.scans !== undefined && r.scans0At && r.last - r.scans0At >= 2 * 86400000)
    .map((r) => ((r.scans - r.scans0) / ((r.last - r.scans0At) / (7 * 86400000))));
  return {
    total: rows.length,
    active7: rows.filter((r) => r.last >= week).length,
    scansTotal: rows.reduce((a, r) => a + (r.scans || 0), 0),
    reporting: rows.filter((r) => r.scans !== undefined).length,
    perWeek: rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10 : null,
    rows: rows.slice(0, 100).map((r) => ({ build: r.build, tz: r.tz, first: r.first, last: r.last, email: r.email, scans: r.scans === undefined ? null : r.scans })),
  };
}

// ---------------------------------------------------------------- condition photos
// A photo for an order message. It is stored under a long random address, so anyone who has the link can open it and nobody else can find it.
// The expiry is part of the address, so clearing out old ones needs only the list of names. Every photo goes after PHOTO_DAYS days.
const PHOTO_DAYS = 60;
const PHOTO_RECEIPT_DAYS = 180;
const PHOTO_MAX = 300;
const PHOTO_BYTES = 1500000;
const PHOTO_ID = /^([0-9a-z]{6,9})x([0-9a-f]{32})$/;

async function photoSweep() {
  const now = Date.now();
  const { blobs } = await store().list({ prefix: "photo:" });
  let left = 0;
  for (const b of blobs || []) {
    const m = PHOTO_ID.exec(String(b.key).slice(6));
    if (!m || parseInt(m[1], 36) < now) await store().delete(b.key).catch(() => {});
    else left += 1;
  }
  return left;
}

// A short, readable link for the message, from the free is.gd service (no account or key): is.gd/condition_image_fish_482.
// is.gd shares one set of names across everyone and never frees them, so each name gets a number, and another animal is tried if one is taken.
// If the service is down or says no, the full link is used instead. PHOTO_SHORTEN=off turns this off.
const PHOTO_WORDS = ["fish", "whale", "banana", "otter", "mango", "panda", "kiwi", "heron", "plum", "badger", "falcon", "lemon", "walrus", "pear", "gecko", "llama", "olive", "ferret", "cherry", "puffin", "turtle", "melon", "koala", "lobster", "peach", "moose", "fig", "dolphin", "cactus", "toucan", "apricot", "beaver", "quokka", "sparrow", "tulip", "squid", "coconut", "lynx", "pumpkin", "gull"];
async function photoShorten(longUrl) {
  if (env("PHOTO_SHORTEN").toLowerCase() === "off") return "";
  for (let tries = 0; tries < 4; tries++) {
    const word = PHOTO_WORDS[randomBytes(2).readUInt16BE() % PHOTO_WORDS.length];
    const name = "condition_image_" + word + "_" + (100 + (randomBytes(2).readUInt16BE() % 900));
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 4000);
      const res = await fetch("https://is.gd/create.php?format=json&url=" + encodeURIComponent(longUrl) + "&shorturl=" + name, { signal: ctl.signal });
      clearTimeout(timer);
      const d = await res.json().catch(() => ({}));
      if (d && typeof d.shorturl === "string" && /^https:\/\/is\.gd\/[A-Za-z0-9_]+$/.test(d.shorturl)) return d.shorturl;
      if (Number(d && d.errorcode) !== 2) return ""; // anything but "that name is taken": give up and use the full link
    } catch { return ""; }
  }
  return "";
}

// A screenshot of the Royal Mail QR code for one order, kept privately in the app (never given a public link).
// The key carries the day it clears itself: qr:<order>:<expiry>. A postage QR is of no use after the parcel is posted, so it goes after QR_DAYS.
const QR_BYTES = 2000000;
const QR_DAYS = 14;
let qrSwept = 0;
async function qrOrderId(order) {
  const id = str(order).replace(/[^A-Za-z0-9-]/g, "").slice(0, 40);
  const doc = await readSales();
  if (!id || !doc.orders[id]) throw new ApiError("That order was not found.", 404);
  return id;
}
async function qrKeys(id) {
  const { blobs } = await store().list({ prefix: "qr:" + id + ":" });
  return (blobs || []).map((b) => b.key);
}
async function qrSweep(force) {
  if (!force && Date.now() - qrSwept < 3600000) return;
  qrSwept = Date.now();
  try {
    const { blobs } = await store().list({ prefix: "qr:" });
    for (const b of blobs || []) {
      const exp = parseInt(String(b.key).split(":")[2] || "", 36);
      if (exp && exp < Date.now()) await store().delete(b.key).catch(() => {});
    }
  } catch (e) { /* clearing out can wait for next time */ }
}
async function qrGet(order) {
  const id = await qrOrderId(order);
  const keys = await qrKeys(id);
  const key = keys.length ? keys[keys.length - 1] : "qr:" + id;
  const d = await store().get(key, { type: "json" }).catch(() => null);
  const sent = await readCdSent();
  const meta = d && d.from === "email" ? { stamp: true, postBy: str(d.postBy), service: str(d.service), cost: str(d.cost) } : null;
  return { ok: true, image: d && d.b64 ? "data:" + (d.mime || "image/jpeg") + ";base64," + d.b64 : "", cd: sent[id] ? str(sent[id].cd) : "", days: QR_DAYS, meta };
}
// Magic bytes for the picture types we keep: JPEG (made in the app) and PNG (from the Royal Mail email)
function qrKind(bytes) {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  return "";
}
async function qrStore(id, b64, extra) {
  if (!b64 || !/^[A-Za-z0-9+/=]+$/.test(b64)) throw new ApiError("That is not a photo.", 400);
  const bytes = Buffer.from(b64, "base64");
  const mime = qrKind(bytes);
  if (bytes.length < 1000 || bytes.length > QR_BYTES || !mime) throw new ApiError("That picture is too large or not a picture. Try another.", 400);
  for (const k of await qrKeys(id)) await store().delete(k).catch(() => {});
  await store().delete("qr:" + id).catch(() => {});
  await store().setJSON("qr:" + id + ":" + (Date.now() + QR_DAYS * 86400000).toString(36), { b64, mime, at: new Date().toISOString(), ...(extra || {}) });
  await qrSweep(true);
}
async function qrSave(order, image) {
  const id = await qrOrderId(order);
  await qrStore(id, str(image).replace(/^data:image\/jpeg;base64,/, ""));
  return { ok: true, days: QR_DAYS };
}
// Ask the Gmail script (see docs/gmail-qr.gs) to look for new Royal Mail emails now. The app does this when it opens.
let nudgedAt = 0;
async function gmailNudge() {
  const base = env("GMAIL_SCRIPT_URL"), key = env("CRON_KEY");
  if (!base || !key) return { ok: true, skipped: "not set up" };
  if (Date.now() - nudgedAt < 120000) return { ok: true, skipped: "recent" };
  nudgedAt = Date.now();
  const res = await httpJson(base + (base.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(key), { timeoutMs: 20000 });
  if (res.status !== 200) throw new ApiError("The Gmail script did not answer: " + why(res.status) + ".", 502);
  return { ok: true, added: Number(res.data && res.data.added) || 0 };
}

// Wants: your own Discogs wantlist. Kept as a cache (release id -> master id and a short title), refreshed when older than six hours.
const WANTS_TTL = 5 * 60 * 1000;
async function readWants(force) {
  let doc = await store().get("wants", { type: "json" }).catch(() => null);
  if (!force && doc && doc.items && Date.now() - (doc.at || 0) < WANTS_TTL) return doc;
  const user = await discogsUsername();
  const base = "https://api.discogs.com/users/" + encodeURIComponent(user) + "/wants?per_page=100&page=";
  const items = {};
  const take = (data) => {
    for (const w of Array.isArray(data.wants) ? data.wants : []) {
      const b = w.basic_information || {};
      const id = str(w.id || b.id);
      if (!id) continue;
      const m = str(b.master_id);
      const artist = cleanName(Array.isArray(b.artists) && b.artists[0] ? b.artists[0].name : "");
      const fm = [];
      for (const f of Array.isArray(b.formats) ? b.formats : []) { fm.push(str(f.name)); for (const d of Array.isArray(f.descriptions) ? f.descriptions : []) fm.push(str(d)); }
      const lab = Array.isArray(b.labels) && b.labels[0] ? b.labels[0] : {};
      items[id] = {
        m: m && m !== "0" ? m : "",
        t: ([artist, str(b.title)].filter(Boolean).join(" - ") + (b.year ? " (" + b.year + ")" : "")).slice(0, 140),
        a: artist.slice(0, 80), ti: str(b.title).slice(0, 100), y: b.year ? String(b.year) : "", f: fm.filter(Boolean).join(", ").slice(0, 80),
        l: cleanName(str(lab.name)).slice(0, 60), c: str(lab.catno).slice(0, 40), th: str(b.thumb).slice(0, 300),
      };
    }
  };
  const first = await httpJson(base + "1", { headers: discogsHeaders(), timeoutMs: 12000 });
  if (first.status !== 200) throw new ApiError("Could not read your Discogs wants: " + why(first.status) + ".");
  take(first.data);
  const allPages = Number(first.data.pagination && first.data.pagination.pages) || 1;
  const pages = Math.min(30, allPages);
  for (let p = 2; p <= pages; p += 5) {
    const batch = [];
    for (let q = p; q < p + 5 && q <= pages; q++) batch.push(httpJson(base + q, { headers: discogsHeaders(), timeoutMs: 12000 }));
    for (const r of await Promise.all(batch)) { if (r.status !== 200) throw new ApiError("Could not read your Discogs wants: " + why(r.status) + "."); take(r.data); }
  }
  doc = { at: Date.now(), items, complete: allPages <= 30 };
  await store().setJSON("wants", doc);
  return doc;
}
// Make the Wants location mirror the Discogs wantlist: whatever is on Discogs gets a Wants entry here, and an entry whose want is gone from Discogs is dropped.
// Nothing is dropped unless the whole list was read, so a failed read can never empty Wants.
async function syncWants(force) {
  const doc = await readWants(!!force);
  const rows = await readLog();
  const have = new Set(rows.filter(isWant).map((r) => str(r.discogs_id)));
  let added = 0, removed = 0;
  for (const id of Object.keys(doc.items)) {
    if (have.has(id)) continue;
    const w = doc.items[id];
    const row = {
      logged_at: "", location: WANTS_LOC, artist: str(w.a), title: str(w.ti || w.t), label: str(w.l), catno: str(w.c), year: str(w.y), country: "", format: str(w.f),
      condition: "", sleeve_condition: "", notes: "", ask_price: "", discogs_id: id, discogs_url: "https://www.discogs.com/release/" + id,
      lowest_price: "", num_for_sale: "", suggested_vgplus: "", have: "", want: "", currency: "", in_discogs_collection: "", status: "want", sold_at: "",
      sold_order: "", sold_date: "", sold_price: "", sold_currency: "", sold_buyer: "", sold_fee: "", sold_track: "", sold_edited: "", sold_from: "", sold_folder: "", sold_history: "", returned_at: "",
      thumb: str(w.th), priced_at: "", genres: "", styles: "",
    };
    row.logged_at = uniqueStamp(rows, id, ukStamp());
    row.priced_at = row.logged_at;
    rows.push(row);
    added++;
  }
  if (doc.complete !== false) {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (isWant(rows[i]) && !doc.items[str(rows[i].discogs_id)]) { rows.splice(i, 1); removed++; }
    }
  }
  if (added || removed) await saveLog(rows);
  return { ok: true, added, removed, total: Object.keys(doc.items).length };
}
// Is this release on the wantlist, and is another pressing of the same master? On failure it says why, so the release page still opens.
async function wantInfo(id, master) {
  try {
    const doc = await readWants(false);
    const rid = str(id), m = str(master);
    const other = m ? Object.keys(doc.items).filter((k) => k !== rid && doc.items[k].m === m).slice(0, 3).map((k) => ({ id: k, t: doc.items[k].t })) : [];
    return { on: !!doc.items[rid], other };
  } catch (e) { return { err: str(e && e.message).slice(0, 200) || "Could not read your wants." }; }
}
async function wantsSet(body) {
  const rid = str(body.id).replace(/\D/g, "").slice(0, 12);
  if (!rid) throw new ApiError("No release to change.", 400);
  const add = body.add === true;
  const user = await discogsUsername();
  const res = await httpJson("https://api.discogs.com/users/" + encodeURIComponent(user) + "/wants/" + rid, { method: add ? "PUT" : "DELETE", headers: discogsHeaders(add), body: add ? {} : undefined, timeoutMs: 12000 });
  if (res.status === 401 || res.status === 403) throw new ApiError("Discogs did not allow that. Check your DISCOGS_TOKEN.", 502);
  if (add ? res.status !== 200 && res.status !== 201 : res.status !== 204 && res.status !== 404) throw new ApiError("Discogs would not change your wants: " + why(res.status) + ".", 502);
  if (!add && res.status === 404) {
    // "Not found" is only fine if the release really is not on the list. Check, so a miss is never hidden.
    const real = await readWants(true).catch(() => null);
    if (real && real.items[rid]) throw new ApiError("Discogs answered not found for release " + rid + " but still lists it on your wantlist. Remove it on Discogs.", 502);
  }
  if (!add && !body.keepLog) {
    const rows = await readLog();
    const keep = rows.filter((r) => !(r.discogs_id === rid && isWant(r)));
    if (keep.length !== rows.length) await saveLog(keep);
  }
  // Keep the cache in step without reading the whole list again
  const doc = await store().get("wants", { type: "json" }).catch(() => null);
  if (doc && doc.items) {
    if (add) doc.items[rid] = { m: str(body.master).replace(/\D/g, ""), t: str(body.title).slice(0, 140) };
    else delete doc.items[rid];
    await store().setJSON("wants", doc);
  }
  return { ok: true, wl: await wantInfo(rid, body.master) };
}

// Ask the Gmail script to look again for one order's email, even if it was done before
async function gmailReload(order) {
  const base = env("GMAIL_SCRIPT_URL"), key = env("CRON_KEY");
  if (!base || !key) throw new ApiError("The Gmail script is not set up yet.", 400);
  const id = str(order);
  const sent = await readCdSent();
  const cd = str(sent[id] && sent[id].cd).replace(/\D/g, "");
  const q = "key=" + encodeURIComponent(key) + (cd ? "&cd=" + cd : "&all=1");
  const res = await httpJson(base + (base.includes("?") ? "&" : "?") + q, { timeoutMs: 25000 });
  if (res.status !== 200) throw new ApiError("The Gmail script did not answer: " + why(res.status) + ".", 502);
  const added = Number(res.data && res.data.added) || 0;
  if (!added) throw new ApiError("No Royal Mail email for that order in the last 60 days.", 404);
  return { ok: true, added };
}

// The Royal Mail "Payment confirmation" email, passed on by a small Gmail script. Open with the CRON_KEY, like the timer.
const UK_PC = /\b([A-Z]{1,2}[0-9][A-Z0-9]?)\s*([0-9][A-Z]{2})\b/i;
async function inboundQr(req, body) {
  const want = env("CRON_KEY");
  if (!want) return reply({ error: "Not found" }, 404);
  const got = req.headers.get("x-cron-key") || "";
  if (!timingSafeEqual(sha256(Buffer.from(got)), sha256(Buffer.from(want)))) {
    await new Promise((r) => setTimeout(r, 500));
    return reply({ error: "Not allowed" }, 401);
  }
  const cd = str(body.cd).replace(/\D/g, "").slice(0, 12);
  if (!cd) throw new ApiError("No Click & Drop order number.", 400);
  const sales = await readSales();
  const sent = await readCdSent();
  let id = Object.keys(sent).find((k) => str(sent[k].cd) === cd && sales.orders[k]) || "";
  if (!id) {
    // An order posted by file has no Click & Drop number saved, so match on the postcode in the email's recipient line
    const m = UK_PC.exec(str(body.recipient).toUpperCase());
    const pc = m ? m[1] + m[2] : "";
    const open = Object.values(sales.orders).filter((o) => o && o.id && ["progress", "sold"].includes(stageOf(o.st))).slice(0, 10);
    const hits = [];
    for (const o of pc ? open : []) {
      try {
        const d = orderDetailFrom(await fetchOrderLive(o.id));
        const x = UK_PC.exec(str(d.address).toUpperCase());
        if (x && x[1] + x[2] === pc) hits.push(o.id);
      } catch (e) { /* skip one that Discogs will not give us */ }
    }
    if (hits.length === 1) id = hits[0];
    else throw new ApiError(hits.length ? "More than one order matches that postcode." : "No order matches that Click & Drop number.", 404);
  }
  await qrStore(id, str(body.image), { from: "email", postBy: str(body.postBy).slice(0, 20), service: str(body.service).slice(0, 80), cost: str(body.cost).slice(0, 12) });
  if (!sent[id]) { const latest = await readCdSent(); latest[id] = { cd, at: new Date().toISOString() }; await saveCdSent(latest); }
  return reply({ ok: true, order: id });
}
async function qrDelete(order) {
  const id = await qrOrderId(order);
  for (const k of await qrKeys(id)) await store().delete(k).catch(() => {});
  await store().delete("qr:" + id).catch(() => {});
  return { ok: true };
}

async function photoSave(body, origin) {
  const b64 = str(body.image).replace(/^data:image\/jpeg;base64,/, "");
  if (!b64 || !/^[A-Za-z0-9+/=]+$/.test(b64)) throw new ApiError("That is not a photo.", 400);
  const bytes = Buffer.from(b64, "base64");
  if (bytes.length < 1000 || bytes.length > PHOTO_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new ApiError("That photo is too large or not a photo. Try another.", 400);
  }
  if ((await photoSweep()) >= PHOTO_MAX) throw new ApiError("There are too many photos saved at the moment. They clear out after " + PHOTO_DAYS + " days.", 429);
  // Post Office receipts are proof of postage, so they are kept longer (a lost-item claim can come months later); record photos the usual time
  const days = str(body.kind) === "receipt" ? PHOTO_RECEIPT_DAYS : PHOTO_DAYS;
  const id = (Date.now() + days * 86400000).toString(36) + "x" + randomBytes(16).toString("hex");
  await store().setJSON("photo:" + id, { b64, kind: str(body.kind) === "receipt" ? "receipt" : "record" });
  const full = origin + "/api/p/" + id;
  const short = await photoShorten(full);
  return { url: short || full, full, short: !!short, days };
}

// What a buyer sees when they open a photo link after it has expired. The expiry is part of the address, so this works even after the photo itself is cleared out.
const PHOTO_GONE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Photo expired</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:18px/1.5 -apple-system,system-ui,sans-serif;background:#111;color:#eee;text-align:center;padding:24px}main{max-width:420px}h1{font-size:22px;margin:0 0 12px}p{margin:0 0 10px;color:#bbb}</style></head>
<body><main><h1>Well, you took your sweet time to check, babes.</h1><p>That photo is LONG gone.</p><p>Message the seller if you're still interested.</p></main></body></html>`;

async function photoServe(id) {
  const m = PHOTO_ID.exec(String(id || ""));
  const gone = new Response("Not found", { status: 404, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
  if (!m) return gone;
  if (parseInt(m[1], 36) < Date.now()) {
    await store().delete("photo:" + id).catch(() => {});
    return new Response(PHOTO_GONE_PAGE, { status: 410, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff" } });
  }
  const d = await store().get("photo:" + id, { type: "json" }).catch(() => null);
  if (!d || !d.b64) return gone;
  return new Response(Buffer.from(d.b64, "base64"), {
    status: 200,
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "public, max-age=3600",
      "x-robots-tag": "noindex, nofollow",
      "x-content-type-options": "nosniff",
      "content-disposition": "inline",
    },
  });
}

const handle = async (req) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api/, "") || "/";

  if (!pinEnv()) {
    return reply({ error: "Set ACCESS_PIN in your Netlify environment variables, then redeploy." }, 503);
  }
  // A page on another site must not be able to make requests as you
  if (req.method !== "GET" && req.method !== "HEAD") {
    const origin = req.headers.get("origin");
    if (origin && origin !== url.origin) return reply({ error: "Blocked." }, 403);
  }

  try {
    const doc = await authDoc();
    const signedIn = hasSession(req, doc);
    const rp = { id: url.hostname, origin: url.origin };
    const post = req.method === "POST";

    if (route === "/auth/state" && req.method === "GET") {
      return reply({
        signedIn,
        passkeys: doc.passkeys.length,
        weak: signedIn ? pinEnv().length < 10 : undefined,
        keys: signedIn ? doc.passkeys.map((k) => ({ id: k.id, created: k.created, label: k.label })) : undefined,
      });
    }
    if (route === "/login" && post) {
      await passphraseLogin(req, doc, await req.json().catch(() => ({})));
      return reply({ ok: true }, 200, { "set-cookie": sessionCookie(doc) });
    }
    if (route === "/auth/login-options" && post) return reply(loginOptions(doc, rp));
    if (route === "/auth/login" && post) {
      await passkeyLogin(doc, rp, await req.json().catch(() => ({})));
      return reply({ ok: true }, 200, { "set-cookie": sessionCookie(doc) });
    }
    if (route === "/logout" && post) return reply({ ok: true }, 200, { "set-cookie": CLEAR_COOKIE });
    if (route === "/cron/sales" && (post || req.method === "GET")) return await cronSales(req, url);
    if (route === "/inbound/qr" && post) return await inboundQr(req, await req.json().catch(() => ({})));
    if (route === "/hello" && post) return reply(await helloCollect(await req.json().catch(() => ({}))));
    if (route.startsWith("/p/") && req.method === "GET") return await photoServe(route.slice(3));

    if (!signedIn) return reply({ error: "Sign in needed" }, 401);

    if (route === "/photo" && post) return reply(await photoSave(await req.json().catch(() => ({})), url.origin));

    if (route === "/auth/register-options" && post) return reply(registerOptions(doc, rp));
    if (route === "/auth/register" && post) return reply(await registerPasskey(doc, rp, await req.json().catch(() => ({}))));
    if (route === "/auth/remove" && post) {
      const body = await req.json().catch(() => ({}));
      doc.passkeys = doc.passkeys.filter((k) => k.id !== str(body.id));
      await saveAuth(doc);
      return reply({ ok: true });
    }
    if (route === "/auth/signout-all" && post) {
      doc.epoch = (doc.epoch || 1) + 1;
      await saveAuth(doc);
      return reply({ ok: true }, 200, { "set-cookie": CLEAR_COOKIE });
    }

    if (req.method === "GET") {
      if (route === "/config") {
        return reply({
          currency: env("CURRENCY", "GBP"),
          add_to_discogs_default: env("ADD_TO_DISCOGS_DEFAULT") === "true",
          total: (await readLog()).filter(isOwned).length,
        });
      }
      if (route === "/locations") {
        const counts = new Map();
        for (const r of (await readLog()).filter(isActive)) {
          const l = str(r.location);
          if (l) counts.set(l, (counts.get(l) || 0) + 1);
        }
        if (!counts.has(WANTS_LOC)) counts.set(WANTS_LOC, 0);
        const locations = [...counts.entries()]
          .sort((a, b) => (a[0] === WANTS_LOC ? -1 : b[0] === WANTS_LOC ? 1 : a[0].localeCompare(b[0], undefined, { numeric: true })))
          .map(([name, count]) => ({ name, count }));
        return reply({ locations });
      }
      if (route === "/log") {
        const rows = (await readLog()).filter((r) => r.discogs_id && isActive(r));
        return reply({
          rows: rows.map((r) => ({
            id: r.discogs_id, location: r.location, notes: r.notes, condition: r.condition,
            lowest: r.lowest_price, suggested: r.suggested_vgplus, currency: r.currency, at: r.logged_at,
            artist: r.artist, title: r.title, num: r.num_for_sale, priced: r.priced_at || r.logged_at,
            genres: r.genres || "", styles: r.styles || "", ask: r.ask_price || "", sleeve: r.sleeve_condition || "",
            hist: parseHistory(r.sold_history), returned: r.returned_at || "",
            ...(isWant(r) ? { want: true, label: r.label, catno: r.catno, year: r.year, format: r.format, thumb: r.thumb || "" } : {}),
          })),
        });
      }
      if (route === "/sold") return reply(await soldView());
      if (route === "/digital") return reply({ map: await readDigital() });
      if (route === "/update") { await maybeHello(false, url.searchParams.get("tz")); return reply(await updateInfo()); }
      if (route === "/hello/state") { const h = await helloState(); return reply({ on: !!h.on, email: h.email || "", scans: !!h.scans }); }
      if (route === "/installs") return reply(await installsView());
      if (route === "/prices") return reply({ map: await readPrices(), v: 2, build: SERVER_BUILD });
      if (route === "/sales") { await qrSweep(false); return reply({ ...salesView(await readSales(), await readLog()), cdSent: Object.keys(await readCdSent()), rating: await readRating(false) }); }
      if (route === "/listings") return reply(listingsView(await readListings()));
      if (route === "/push/key") return reply({ key: vapidPublic(await pushKeys()) });
      if (route === "/collection") return reply(await collectionPage(url.searchParams.get("page")));
      if (route === "/collection/value") return reply(await collectionValue());
      if (route === "/sell.csv") {
        const { csv, filename } = await sellCsv(url.searchParams.get("plan") || "");
        return new Response(csv, {
          status: 200,
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="${filename}"`,
            "cache-control": "no-store",
          },
        });
      }
      if (route === "/records.csv") {
        const dig = await readDigital();
        const joined = (await readLog()).map((r) => {
          const d = dig[String(r.discogs_id || "")];
          return { ...r, digital: d ? DIG_LABEL[d.s] || "" : "" };
        });
        return new Response(toCsv(joined, ["digital"]), {
          status: 200,
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": 'attachment; filename="records.csv"',
            "cache-control": "no-store",
          },
        });
      }
      return reply({ error: "Not found" }, 404);
    }

    if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      if (route === "/read") return reply(await readLabel(body.images));
      if (route === "/search") return reply(await discogsSearch(body));
      if (route === "/detail") {
        const [d, inCollection, rows] = await Promise.all([
          discogsDetail(body.id),
          collectionCopies(body.id).catch(() => null),
          readLog(),
        ]);
        d.wl = await wantInfo(body.id, d.master_id);
        const mine = rows.filter((r) => r.discogs_id === String(body.id) && isOwned(r));
        d.in_collection = inCollection;
        d.logged = mine.length;
        d.logged_locations = [...new Set(mine.map((r) => r.location).filter(Boolean))];
        return reply(d);
      }
      if (route === "/wants/set") return reply(await wantsSet(body));
      if (route === "/wants/sync") return reply(await syncWants(true));
      if (route === "/save") return reply(await saveRow(body));
      if (route === "/undo") return reply(await undoLast());
      if (route === "/collection/remove") return reply(await removeCopy(body.id, body.instance_id));
      if (route === "/collection/doubles") return reply(await removeDoubles(body.ids));
      if (route === "/log/remove") return reply(await removeLogRow(body.id, body.at));
      if (route === "/log/sold") return reply(await markSold(body.id, body.at, body.order, body.thumb, body.folder));
      if (route === "/log/return") return reply(await returnSold(body.id, body.at, !!body.add));
      if (route === "/collection/move") return reply(await moveCopy(str(body.id), body.instance_id, body.to));
      if (route === "/sold/delete") return reply(await deleteSold(body.id, body.at));
      if (route === "/sold/edit") return reply(await editSold(body));
      if (route === "/sold/bulk") return reply(await bulkSold(body));
      if (route === "/locations/rename") return reply(await renameLocation(body.from, body.to, !!body.merge));
      if (route === "/locations/delete") return reply(await deleteLocation(body.name));
      if (route === "/sales/tracking") return reply(await setTracking(body.order, body.number, !!body.force));
      if (route === "/track/read") return reply(await readTracking(body.image));
      if (route === "/sold/backfill") return reply(await backfillSold());
      if (route === "/prices/refresh") return reply(await refreshPrices(body.ids));
      if (route === "/digital/set") return reply(await setDigital(body));
      if (route === "/prices/collect") return reply(await collectPrices(body.ids));
      if (route === "/listings/sync") return reply(await syncListingsPage(body.page, body.status, body.first, body.last));
      if (route === "/listings/price") return reply(await setListingPrice(body.id, body.price, body.rel));
      if (route === "/listings/create") return reply(await createListingFromLog(body.id, body.at, body.status, body.offers));
      if (route === "/listings/update") return reply(await updateListing(body.id, { price: body.price, condition: body.condition, sleeve_condition: body.sleeve_condition, status: body.status, allow_offers: body.allow_offers, from_log: body.from_log }, body.rel));
      if (route === "/sales/check") { const done = await runSalesCheck({ push: false }); return reply({ ...done, rating: await readRating(true) }); }
      if (route === "/sales/messages") return reply(await orderMessages(body.order));
      if (route === "/sales/messages/send") return reply(await orderMessages(body.order, body.message));
      if (route === "/sales/order") return reply(await orderDetail(body.order));
      if (route === "/sales/status") return reply(await setOrderStatus(body.order, body.status));
      if (route === "/sales/print") return reply(await printData(body.orders, { push: body.push === true, again: body.again === true }));
      if (route === "/sales/cnd") return reply(await clickAndDrop(body.orders, body.format));
      if (route === "/sales/cdstatus") return reply(await cdStatus(body.orders));
        if (route === "/sales/nudge") return reply(await gmailNudge());
      if (route === "/sales/qr/reload") return reply(await gmailReload(body.order));
    if (route === "/sales/qr") return reply(await qrGet(body.order));
      if (route === "/sales/qr/save") return reply(await qrSave(body.order, body.image));
      if (route === "/sales/qr/delete") return reply(await qrDelete(body.order));
      if (route === "/sales/seen") return reply(await markSalesSeen());
      if (route === "/push/subscribe") return reply(await addSubscription(body));
      if (route === "/push/prune") return reply(await pruneSubscriptions(body.keep));
      if (route === "/push/unsubscribe") return reply(await removeSubscription(body.endpoint));
      if (route === "/push/test") return reply(await pushToPhones({ title: "RecordScan", body: "Alerts are on. You will be told here when a record sells.", tag: "test", url: "/#sell" }, { mine: body.endpoint, ttl: 120 }));
      if (route === "/log/tags") return reply(await saveTags(body.tags));
      if (route === "/log/details") return reply(await updateDetails(body.id, body.at, body.condition, body.flags, body.text, body.ask, body.sleeve));
      if (route === "/discogs/push") return reply(await pushToDiscogs(body.items));
      if (route === "/log/assign") return reply(await assignLog(body.items, body.location, body.plan, body.price));
      if (route === "/log/update") return reply(await updateLogRow(body.id, body.at, body.location));
      if (route === "/collection/addmissing") return reply(await addMissing(body.items));
      if (route === "/log/plan") return reply(await updatePlan(body.id, body.at, body.plan));
      if (route === "/log/restore") return reply(await restoreLog(body));
      if (route === "/setup/check") return reply(await setupCheck());
      if (route === "/hello/set") return reply(await setHello(body));
    }
    return reply({ error: "Not found" }, 404);
  } catch (e) {
    if (e instanceof LogConflict) throw e;
    if (e instanceof ApiError) return reply({ error: e.message }, e.code);
    return reply({ error: "Something went wrong on the server. Try again in a minute. If it keeps happening, tap Settings, then Check my setup. (" + String(e.message || e).slice(0, 120) + ")" }, 500);
  }
};

// Run the request. If another save got to the log first, run it again on the newer log: a few tries, a short random wait between.
export default async (req) => {
  const write = req.method !== "GET" && req.method !== "HEAD";
  const memo = {};
  for (let attempt = 0; ; attempt++) {
    try {
      return await logCtx.run({ etag: undefined, memo }, () => handle(write ? req.clone() : req));
    } catch (e) {
      if (!(e instanceof LogConflict)) return reply({ error: "Something went wrong on the server. Try again in a minute. If it keeps happening, tap Settings, then Check my setup. (" + String(e.message || e).slice(0, 120) + ")" }, 500);
      if (attempt >= 5) return reply({ error: "Another save landed at the same moment. Nothing was lost. Try that again." }, 409);
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 160));
    }
  }
};
