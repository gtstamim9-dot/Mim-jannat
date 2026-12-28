'use strict';
// v3.2.0 — ওয়েলকাম/বিদায়: প্রতিটি গ্রুপের জন্য মাত্র একটি সেভ-করা জায়গা।
//
// আগের সমস্যা: ওয়েলকাম সেট করার ৩টি আলাদা মেনু ছিল (/welcome কন্ট্রোল মেনু, /premium → Welcome, /settings → Welcome),
// প্রতিটির ডেটা ছিল আলাদা জায়গায়। তাই এক মেনুতে সেট করে অন্য মেনুতে Preview দেখলে অন্য (পুরোনো/ডিফল্ট) মেসেজ আসত।
//
// এখন: সব মেনু, সব Preview ও নতুন সদস্য যোগ হওয়ার সময় পাঠানো — সবকিছু একই রেকর্ড পড়ে ও লেখে:
//   db.x.groups[<chatId>].welcome  = { on, del, spec, touched, unified }   (বিদায়: .bye)
//   db.x.global.welcome            = সব-গ্রুপের ডিফল্ট (শুধু Bot Creator)
// গ্রুপের ডেটা chat ID ধরে আলাদা — একটি গ্রুপের পরিবর্তন অন্যটিতে যায় না। একবার সেভ হলে নিজে থেকে কখনো বদলায় না।
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const KINDS = ['welcome', 'bye'];
const DEL_STEPS = [0, 30, 60, 300, 3600];
const BUILTIN_WELCOME = 'আসসালামু আলাইকুম! 🌸\nআমাদের গ্রুপে তোমাকে স্বাগতম। সবার সঙ্গে সুন্দরভাবে কথা বলো এবং আনন্দে থাকো।';
const PREMIUM_DEFAULT_WELCOME = 'আসসালামু আলাইকুম {name}! 🌸 গ্রুপে স্বাগতম।';
const PREMIUM_DEFAULT_BYE = 'আল্লাহ হাফেজ {name}! 🌙';
const PH_RE = /\{(name|fullname|username|mention|group)\}/;

function ensureRoot(db) {
  if (!isObj(db.x)) db.x = {};
  if (!isObj(db.x.groups)) db.x.groups = {};
  if (!isObj(db.x.global)) db.x.global = {};
}
// scope: chat ID অথবা 'g' (সব-গ্রুপের ডিফল্ট)
function recOf(db, scope, kind = 'welcome') {
  ensureRoot(db);
  const holder = scope === 'g' ? db.x.global : (db.x.groups[String(scope)] = isObj(db.x.groups[String(scope)]) ? db.x.groups[String(scope)] : {});
  if (!isObj(holder[kind])) holder[kind] = { on: true, del: 0, spec: null };
  const r = holder[kind];
  if (typeof r.on !== 'boolean') r.on = true;
  if (!Number.isFinite(r.del)) r.del = 0;
  if (r.spec === undefined) r.spec = null;
  return r;
}
const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
const textSpec = (text, entities) => ({ parts: [{ type: 'text', text: String(text || ''), entities: Array.isArray(entities) ? clone(entities) : [], messageId: 0 }], buttons: [] });

// বটের নিজস্ব ডিফল্ট ওয়েলকাম (গ্রুপ/গ্লোবাল কিছুই সেট না থাকলে)। কোনো placeholder না থাকলে নতুন সদস্যকে মেনশন করে শুরু।
function defaultWelcomeSpec(db, textOverride) {
  const base = isObj(db.welcome) ? db.welcome : {};
  let text = typeof textOverride === 'string' ? textOverride : (typeof base.text === 'string' && base.text ? base.text : BUILTIN_WELCOME);
  let ents = typeof textOverride === 'string' ? [] : (Array.isArray(base.entities) ? clone(base.entities) : []);
  if (!PH_RE.test(text)) {
    const pre = '{mention} ';
    text = pre + text;
    ents = ents.map(e => ({ ...e, offset: e.offset + pre.length }));
  }
  return textSpec(text, ents);
}
const isBuiltinDefault = db => !isObj(db.welcome) || !db.welcome.text || db.welcome.text === BUILTIN_WELCOME;

// এই গ্রুপে এখন কোনটি কার্যকর: { spec, on, del, src: 'group' | 'global' | 'default' | 'none' }
function effective(db, chatId, kind = 'welcome') {
  const own = recOf(db, chatId, kind), glob = recOf(db, 'g', kind);
  if (own.spec) return { spec: own.spec, on: own.on, del: own.del, src: 'group' };
  if (glob.spec) return { spec: glob.spec, on: own.touched ? own.on : glob.on, del: glob.del, src: 'global' };
  if (kind === 'welcome') {
    const dOn = !isObj(db.welcome) || db.welcome.enabled !== false;
    return { spec: null, on: own.touched ? own.on : dOn, del: own.touched ? own.del : 0, src: 'default' };
  }
  return { spec: null, on: false, del: 0, src: 'none' };
}
// পাঠানো ও Preview — দুটোই এই একই ফাংশন থেকে স্পেক নেয়, তাই দুটো সবসময় হুবহু এক
function specFor(db, chatId, kind, defaultText) {
  const e = effective(db, chatId, kind);
  if (e.spec) return e.spec;
  return kind === 'welcome' ? defaultWelcomeSpec(db, defaultText) : null;
}

function setSpec(db, scope, kind, spec) {
  const r = recOf(db, scope, kind);
  r.spec = spec; r.on = true; r.touched = true; r.unified = true;
  return r;
}
function toggle(db, scope, kind) {
  const was = scope === 'g' ? recOf(db, 'g', kind).on : effective(db, scope, kind).on;
  const r = recOf(db, scope, kind);
  r.on = !was; r.touched = true; r.unified = true;
  return r.on;
}
// নিজের কপি না থাকলে ডিফল্টের একটি কপি এই গ্রুপে বসায়, যাতে পরের সেটিং (যেমন অটো-ডিলিট) শুধু এই গ্রুপে লাগে
function materialize(db, scope, kind) {
  const r = recOf(db, scope, kind);
  if (!r.spec) {
    const e = scope === 'g' ? null : effective(db, scope, kind);
    const s = e && e.spec ? clone(e.spec) : (kind === 'welcome' ? clone(defaultWelcomeSpec(db)) : null);
    if (s) { r.spec = s; r.on = e ? e.on : r.on; }
  }
  r.unified = true;
  return r;
}
function cycleDel(db, scope, kind) {
  const r = materialize(db, scope, kind);
  r.del = DEL_STEPS[(DEL_STEPS.indexOf(r.del) + 1) % DEL_STEPS.length] ?? 0;
  r.touched = true;
  return r.del;
}
// নিজের মেসেজ মুছে ডিফল্টে ফেরা (অন/অফ অবস্থা ও অন্য গ্রুপ অক্ষত)
function reset(db, scope, kind) {
  const r = recOf(db, scope, kind);
  r.spec = null; r.del = 0; r.touched = false; r.on = true;
  return r;
}

// ---------- পুরোনো তিনটি জায়গা থেকে একবারের মাইগ্রেশন ----------
const nearestDel = s => { s = Number(s) || 0; return DEL_STEPS.reduce((b, x) => (Math.abs(x - s) < Math.abs(b - s) ? x : b), 0); };
function premiumSpec(pw) {
  const hasMedia = pw.mediaType && pw.fileId;
  const raw = hasMedia ? (pw.caption || pw.text || '') : (pw.text || '');
  const ents = raw === pw.text && Array.isArray(pw.entities) ? pw.entities : [];
  const part = hasMedia
    ? { type: pw.mediaType, fileId: pw.fileId, text: raw, entities: clone(ents), above: false, spoiler: false, messageId: 0 }
    : { type: 'text', text: raw, entities: clone(ents), messageId: 0 };
  const buttons = (Array.isArray(pw.buttons) ? pw.buttons : []).filter(b => b && b.label && b.url).map(b => [{ label: b.label, url: b.url, ...(b.style ? { style: b.style } : {}) }]);
  return { parts: [part], buttons };
}
const premiumWelcomeUsed = pw => isObj(pw) && (pw.enabled === true || (pw.text && pw.text !== PREMIUM_DEFAULT_WELCOME) || (pw.mediaType && pw.fileId) || (Array.isArray(pw.buttons) && pw.buttons.length > 0));
const premiumByeUsed = pb => isObj(pb) && (pb.enabled === true || (pb.text && pb.text !== PREMIUM_DEFAULT_BYE));

function migrateGroup(db, id) {
  let changed = false;
  const gs = isObj(db.groupSettings) && isObj(db.groupSettings[id]) ? db.groupSettings[id] : null;
  const pw = isObj(db.premium) && isObj(db.premium.groups) && isObj(db.premium.groups[id]) ? db.premium.groups[id].welcome : null;
  const pb = isObj(db.premium) && isObj(db.premium.groups) && isObj(db.premium.groups[id]) ? db.premium.groups[id].goodbye : null;
  const marker = isObj(db.welcomeSrc) && isObj(db.welcomeSrc[id]) ? db.welcomeSrc[id].src : null;

  const w = recOf(db, id, 'welcome');
  if (!w.unified) {
    const has = { studio: Boolean(w.spec), premium: premiumWelcomeUsed(pw), extra: false };
    const extraText = gs && isObj(gs.welcome) && typeof gs.welcome.text === 'string' && gs.welcome.text ? gs.welcome : null;
    const extraFlag = gs && isObj(gs.welcome) && typeof gs.welcome.enabled === 'boolean' ? gs.welcome.enabled : null;
    has.extra = Boolean(extraText);
    const flagOf = { studio: () => w.on, premium: () => pw.enabled === true, extra: () => (extraFlag !== null ? extraFlag : !isObj(db.welcome) || db.welcome.enabled !== false) };
    // মেসেজ (কনটেন্ট): যে জায়গা শেষে বেছে নেওয়া হয়েছিল তার কনটেন্ট থাকলে সেটি; নইলে কনটেন্ট আছে এমন সবচেয়ে পরিচিত জায়গা (Studio → Premium → /settings)।
    // কনটেন্ট কখনো মুছে ফেলা হয় না — শুধু অন/অফ চাপলে বা ডিফল্ট চাপলেও আপনার সেট করা মেসেজ হারায় না।
    let contentFrom = null;
    if (marker && has[marker]) contentFrom = marker;
    else contentFrom = ['studio', 'premium', 'extra'].find(k => has[k]) || null;
    // অন/অফ: শেষ সিদ্ধান্ত যেখানে নেওয়া হয়েছিল সেখান থেকে; চিহ্ন না থাকলে কনটেন্টের উৎস থেকে
    const touchedAnywhere = Boolean(contentFrom) || extraFlag !== null || (marker && ['studio', 'premium', 'extra'].includes(marker) && (marker !== 'premium' || pw));
    let onFrom = marker && ['studio', 'premium', 'extra'].includes(marker) && (marker !== 'premium' || pw) ? marker : contentFrom;
    if (contentFrom === 'premium') { if (w.spec) w.prevSpec = w.spec; w.spec = premiumSpec(pw); w.del = nearestDel(pw.deleteAfter); changed = true; }
    else if (contentFrom === 'extra') { if (w.spec) w.prevSpec = w.spec; w.spec = textSpec(extraText.text, extraText.entities); w.del = 0; changed = true; }
    if (onFrom) { w.on = flagOf[onFrom](); changed = true; }
    if (touchedAnywhere) w.touched = true;
    w.unified = true;
  }
  const b = recOf(db, id, 'bye');
  if (!b.unified) {
    if (!b.spec && premiumByeUsed(pb)) {
      b.spec = textSpec(pb.text, pb.entities); b.on = pb.enabled === true; b.del = nearestDel(pb.deleteAfter); b.touched = true; changed = true;
    }
    b.unified = true;
  }
  return changed;
}
// Restore/স্টার্টআপের পর একবার চালানো হয়; একই গ্রুপে দ্বিতীয়বার কিছু বদলায় না
function migrate(db) {
  ensureRoot(db);
  const ids = new Set();
  for (const src of [db.groups, db.groupSettings, db.x.groups, db.welcomeSrc, isObj(db.premium) ? db.premium.groups : null]) {
    if (isObj(src)) for (const k of Object.keys(src)) if (/^-?\d+$/.test(k)) ids.add(k);
  }
  let n = 0;
  for (const id of ids) if (migrateGroup(db, id)) n++;
  return n;
}

// মেনুর জন্য ছোট সারাংশ
function firstText(spec) {
  const p = spec && Array.isArray(spec.parts) ? spec.parts.find(x => x && x.text) : null;
  return p ? String(p.text) : (spec && spec.parts && spec.parts.length ? '(মিডিয়া)' : '');
}
function describe(db, chatId, kind = 'welcome') {
  const e = effective(db, chatId, kind);
  const own = e.src === 'group';
  const label = { group: 'এই গ্রুপের নিজস্ব মেসেজ', global: 'সব গ্রুপের ডিফল্ট মেসেজ (Bot Creator-এর সেট)', default: 'বটের ডিফল্ট মেসেজ', none: 'এখনো সেট করা নেই' }[e.src];
  return { ...e, own, label };
}

module.exports = { KINDS, DEL_STEPS, BUILTIN_WELCOME, recOf, textSpec, defaultWelcomeSpec, isBuiltinDefault, effective, specFor, setSpec, toggle, materialize, cycleDel, reset, migrate, migrateGroup, describe, firstText, premiumSpec };
