'use strict';
// v3.0 — সার্বজনীন ভাষা-স্তর।
// বট থেকে যাওয়া প্রতিটি বার্তা, বাটন ও পপ-আপ লেখা গ্রহীতার বেছে নেওয়া ভাষায় (bn/en/hi/ur/ar) যায়।
//  • বটের নিজের লেখা (বাংলায় কোডে থাকা) → AI দিয়ে অনুবাদ, ফলাফল ডিস্কে ক্যাশ (একই লেখা দ্বিতীয়বার আর AI লাগে না)।
//  • ইউজারের নিজের লেখা (Custom Reply, ওয়েলকাম, পোস্ট, AI-র উত্তর) কখনো অনুবাদ হয় না: raw() বা সুরক্ষিত-তালিকা দিয়ে আটকানো।
//  • কোনো কারণে অনুবাদ ব্যর্থ হলে মূল বাংলা লেখাই যায় — বট কখনো আটকে যায় না।
//  • নতুন ফিচার যোগ করলে তার লেখাও নিজে থেকেই সব ভাষায় অনুবাদ হবে; এই ফাইল বদলাতে হবে না।
const fs = require('fs');
const path = require('path');
const { als, raw } = require('./rawctx');
const { LANGS, DEFAULT_LANG, isLang } = require('./i18n');

const BN_RE = /[\u0980-\u09FF]/;
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const toAsciiDigits = s => s.replace(/[০-৯]/g, d => String(BN_DIGITS.indexOf(d)));
const MASK_RE = /<[^>]+>|https?:\/\/\S+|t\.me\/\S+|\{[a-zA-Z_]+\}|(?<![\w/])\/[A-Za-z_]{2,}(?:@\w+)?|@\w{4,}|\d+(?:[.,:]\d+)*/g;
const MAX_CACHE = 30000;
const PH_TOKEN_RE = /\{(?:mention|name|fullname|username|group)\}/g;

function createTranslator({ db, dataDir, apiKey, model, fallbackModel, getUserLang, getGroupLang, fetchImpl }) {
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  const file = path.join(dataDir, 'translations.json');
  let cache = new Map();
  try { cache = new Map(Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))); } catch (e) { /* প্রথমবার: খালি */ }
  let dirty = false, saving = false;
  const saveSoon = () => {
    dirty = true;
    if (saving) return;
    saving = true;
    setTimeout(async () => {
      saving = false;
      if (!dirty) return;
      dirty = false;
      try {
        if (cache.size > MAX_CACHE) { for (const k of [...cache.keys()].slice(0, cache.size - MAX_CACHE)) cache.delete(k); }
        const tmp = file + '.tmp';
        await fs.promises.writeFile(tmp, JSON.stringify(Object.fromEntries(cache)), 'utf8');
        await fs.promises.rename(tmp, file);
      } catch (e) { console.error('[translator] cache save failed:', e.message); }
    }, 3000).unref?.();
  };

  // ---------- ইউজারের নিজের লেখার সুরক্ষা ----------
  let protCache = { at: 0, list: [] };
  function userStrings() {
    if (Date.now() - protCache.at < 60000) return protCache.list;
    const out = new Set(), skip = new Set(['conversations', 'convTimes', 'payments', 'migrationLog']);
    const walk = (v, depth) => {
      if (out.size > 3000 || depth > 8) return;
      if (typeof v === 'string') { if (v.length >= 4 && v.length <= 800 && BN_RE.test(v)) out.add(v); }
      else if (Array.isArray(v)) v.slice(0, 500).forEach(x => walk(x, depth + 1));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!skip.has(k)) walk(x, depth + 1);
    };
    try { walk(db, 0); } catch (e) { /* সুরক্ষা ব্যর্থ হলেও বট চলবে */ }
    protCache = { at: Date.now(), list: [...out].sort((a, b) => b.length - a.length) };
    return protCache.list;
  }

  // ---------- লেখাকে টোকেনে ভাঙা / জোড়া ----------
  function mask(line, extraProtect) {
    const toks = [];
    const put = s => { toks.push(s); return `[[${toks.length - 1}]]`; };
    let s = line;
    for (const p of extraProtect) if (p && s.includes(p)) s = s.split(p).join(put(p));
    s = toAsciiDigits(s).replace(MASK_RE, m => put(m));
    return { s, toks };
  }
  const unmask = (s, toks) => s.replace(/\[\[\s*(\d+)\s*\]\]/g, (m, i) => (toks[Number(i)] !== undefined ? toks[Number(i)] : m));
  const tokensOk = (masked, out) => {
    const a = (masked.match(/\[\[\d+\]\]/g) || []).sort().join(','), b = (out.replace(/\[\[\s*(\d+)\s*\]\]/g, '[[$1]]').match(/\[\[\d+\]\]/g) || []).sort().join(',');
    return a === b;
  };

  // ---------- AI অনুবাদ ----------
  const inflight = new Map();
  async function callModel(mdl, lang, lines) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 30000);
    try {
      const res = await doFetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', signal: ctl.signal,
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'Mim Jannat Telegram Bot' },
        body: JSON.stringify({
          model: mdl, temperature: 0.2, max_tokens: Math.min(4000, 400 + lines.join('').length * 3),
          messages: [
            { role: 'system', content: `You translate Telegram bot UI strings from Bengali into ${LANGS[lang].ai}. Rules: (1) Output ONLY a JSON array of strings, same length and order as the input array. (2) Keep every token like [[0]], [[1]] exactly as written, never translate or remove them. (3) Keep emojis, punctuation style, bullets and button-label brevity. (4) Keep Latin words such as Telegram, Stars, Premium, Verify, Admin, Bot Creator, AI, Owner, /commands unchanged. (5) Tone: clear, polite and friendly; Islamic greetings stay natural in the target language. (6) If an input has no Bengali, return it unchanged. No explanations, no code fences.` },
            { role: 'user', content: JSON.stringify(lines) }
          ]
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
      let txt = String(data.choices?.[0]?.message?.content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
      const arr = JSON.parse(txt);
      if (!Array.isArray(arr) || arr.length !== lines.length || arr.some(x => typeof x !== 'string')) throw new Error('bad translation shape');
      return arr;
    } finally { clearTimeout(timer); }
  }
  async function fetchTranslations(lang, lines) {
    try { return await callModel(model, lang, lines); }
    catch (e) {
      if (!fallbackModel || fallbackModel === model) throw e;
      return callModel(fallbackModel, lang, lines);
    }
  }
  // masked লাইনগুলোর অনুবাদ (ক্যাশ + ব্যাচ)। ব্যর্থ হলে সংশ্লিষ্ট লাইনের জন্য undefined।
  async function translateMasked(lang, maskedLines, budgetMs) {
    const result = new Map(), need = [];
    for (const l of new Set(maskedLines)) {
      const hit = cache.get(`${lang}|${l}`);
      if (hit !== undefined) result.set(l, hit); else need.push(l);
    }
    if (!need.length) return result;
    if (!doFetch || !apiKey) return result;
    const key = `${lang}|${need.join('\u0001')}`;
    let p = inflight.get(key);
    if (!p) {
      p = (async () => {
        const out = new Map();
        for (let i = 0; i < need.length; i += 25) {
          const part = need.slice(i, i + 25);
          let arr;
          try { arr = await fetchTranslations(lang, part); }
          catch (e) { console.error(`[translator] ${lang} translation failed:`, e.message); continue; }
          part.forEach((src, j) => {
            const o = String(arr[j]).trim();
            if (o && tokensOk(src, o) && !(BN_RE.test(o) && lang !== 'bn' && o === src)) { out.set(src, o); cache.set(`${lang}|${src}`, o); }
          });
        }
        if (out.size) saveSoon();
        return out;
      })().finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    let got;
    if (budgetMs) got = await Promise.race([p, new Promise(r => setTimeout(() => r(null), budgetMs))]);
    else got = await p;
    if (got) for (const [k, v] of got) result.set(k, v);
    return result;
  }

  // ---------- প্রকাশ্য সহায়ক ----------
  const needs = (lang, s) => lang && lang !== DEFAULT_LANG && isLang(lang) && typeof s === 'string' && BN_RE.test(s);
  // একসাথে অনেক লেখা (বার্তা + বাটন) অনুবাদ; ইনপুটের ক্রমেই ফেরত।
  async function translateMany(lang, texts, { protect = [], budgetMs = 0 } = {}) {
    const prot = [...new Set([...protect.filter(x => typeof x === 'string' && x.length >= 2), ...userStrings()])].sort((a, b) => b.length - a.length);
    const plans = texts.map(text => {
      if (!needs(lang, text)) return null;
      const lines = String(text).split('\n').map(line => (BN_RE.test(line) ? mask(line, prot) : null));
      return lines;
    });
    const all = [];
    plans.forEach(p => p && p.forEach(l => l && all.push(l.s)));
    // শুধু ইউজারের নিজের লেখা/টোকেন থাকলে (বাংলা অক্ষর আর বাকি নেই) অনুবাদের দরকার নেই
    const needAi = all.filter(s => BN_RE.test(s.replace(/\[\[\d+\]\]/g, '')));
    const table = needAi.length ? await translateMasked(lang, needAi, budgetMs) : new Map();
    return texts.map((text, i) => {
      const p = plans[i];
      if (!p) return text;
      return String(text).split('\n').map((line, j) => {
        const m = p[j];
        if (!m) return line;
        if (!BN_RE.test(m.s.replace(/\[\[\d+\]\]/g, ''))) return line;
        const tr = table.get(m.s);
        return tr === undefined ? line : unmask(tr, m.toks);
      }).join('\n');
    });
  }
  const translateOne = async (lang, text, opts) => (await translateMany(lang, [text], opts))[0];
  const chatLang = chatId => {
    const n = Number(chatId);
    if (!Number.isFinite(n)) return DEFAULT_LANG;
    if (n > 0) return getUserLang(n);
    return getGroupLang(n) || DEFAULT_LANG;
  };

  // ---------- Telegram API ট্রান্সফর্মার ----------
  const buttonsOf = rm => (rm && Array.isArray(rm.inline_keyboard) ? rm.inline_keyboard : null);
  const phEntities = text => [...text.matchAll(PH_TOKEN_RE)].map(m => ({ type: 'code', offset: m.index, length: m[0].length }));
  async function transform(prev, method, payload, signal) {
    try {
      const store = als.getStore() || {};
      if (store.raw || !payload) return prev(method, payload, signal);
      const isText = method === 'sendMessage' || method === 'editMessageText';
      const isAlert = method === 'answerCallbackQuery';
      const isMarkup = method === 'editMessageReplyMarkup';
      if (!isText && !isAlert && !isMarkup) return prev(method, payload, signal);
      let lang;
      if (payload.chat_id !== undefined && payload.chat_id !== null) lang = chatLang(payload.chat_id);
      else lang = store.lang || DEFAULT_LANG;
      if (!lang || lang === DEFAULT_LANG) return prev(method, payload, signal);
      const textKey = isText ? 'text' : isAlert ? 'text' : null;
      const kb = buttonsOf(payload.reply_markup);
      // ইউজারের ফরম্যাট করা লেখা (bold/link ইত্যাদি entities) অনুবাদ করা হয় না; শুধু বটের {placeholder} মনোস্পেস ঠিক আছে
      const ents = Array.isArray(payload.entities) ? payload.entities : null;
      const userFormatted = Boolean(ents && ents.some(e => e.type !== 'code'));
      if (userFormatted) return prev(method, payload, signal);
      const jobs = [];
      if (textKey && needs(lang, payload[textKey])) jobs.push({ kind: 'text', v: payload[textKey] });
      if (kb) kb.forEach((row, r) => row.forEach((b, c) => { if (b && needs(lang, b.text)) jobs.push({ kind: 'btn', r, c, v: b.text }); }));
      if (!jobs.length) return prev(method, payload, signal);
      const protect = store.protect || [];
      const done = await translateMany(lang, jobs.map(j => j.v), { protect, budgetMs: isAlert ? 3500 : 22000 });
      const np = { ...payload };
      let touched = false;
      jobs.forEach((j, i) => {
        if (done[i] === j.v) return;
        touched = true;
        if (j.kind === 'text') {
          let t = done[i];
          if (isAlert) t = t.slice(0, 200);
          if (isText && t.length > 4096) return; // টেলিগ্রামের সীমা: মূল লেখাই যাবে
          np[textKey] = t;
        } else {
          if (np.reply_markup === payload.reply_markup) np.reply_markup = { ...payload.reply_markup, inline_keyboard: payload.reply_markup.inline_keyboard.map(row => row.map(b => ({ ...b }))) };
          np.reply_markup.inline_keyboard[j.r][j.c].text = done[i].slice(0, 60);
        }
      });
      if (touched && isText && ents && typeof np.text === 'string') {
        const e2 = phEntities(np.text);
        if (e2.length) np.entities = e2; else delete np.entities;
      }
      return prev(method, touched ? np : payload, signal);
    } catch (e) {
      console.error('[translator] skipped, original text sent:', e.message);
      return prev(method, payload, signal);
    }
  }

  // প্রতিটি আপডেটের শুরুতে: কোন ভাষা ও কোন লেখা সুরক্ষিত (ইউজারের নিজের)
  function middleware(ctx, next) {
    const m = (ctx.update && (ctx.update.message || ctx.update.edited_message || ctx.update.channel_post)) || null; // বাটন-চাপার ক্ষেত্রে বার্তাটি বটেরই নিজের লেখা, তাই সুরক্ষিত নয়
    const protect = [];
    const add = v => { if (typeof v === 'string' && v.trim().length >= 2) protect.push(v.trim()); };
    if (m) { add(m.text); add(m.caption); }
    if (ctx.from) { add(ctx.from.first_name); add(ctx.from.last_name); add([ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ')); add(ctx.from.username); }
    if (ctx.chat) add(ctx.chat.title);
    let lang = DEFAULT_LANG;
    try {
      const chatType = ctx.chat && ctx.chat.type;
      if (chatType === 'private' && ctx.from) lang = getUserLang(ctx.from.id);
      else if (ctx.chat) lang = getGroupLang(ctx.chat.id) || (ctx.callbackQuery && ctx.from ? getUserLang(ctx.from.id) : DEFAULT_LANG);
    } catch (e) { /* ডিফল্ট ভাষা */ }
    return als.run({ lang, protect }, next);
  }

  function install(bot) {
    bot.use(middleware);
    bot.api.config.use(transform);
  }
  return { install, middleware, transform, translateMany, translateOne, needs, raw, chatLang, cache, userStrings };
}
module.exports = createTranslator;
Object.assign(module.exports, { raw });
