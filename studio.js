'use strict';
const { raw: rawRun } = require('./rawctx');
// v2.6 — কন্ট্রোল মেনু (/set), মেসেজ কম্পোজার (হুবহু ফরম্যাট + অ্যালবাম + বাটন), কীওয়ার্ড রিপ্লাই,
// ডিলিট-পরবর্তী কাস্টম নোটিশ, ওয়েলকাম/বিদায়, রিঅ্যাকশন ও কিউট স্টিকার।
const { InlineKeyboard } = require('grammy');
const wc = require('./welcomecore'); // v3.2.0: ওয়েলকাম/বিদায়ের একটাই সেভ-করা জায়গা

const COLLECT_MS = 2000; // অ্যালবাম / পরপর পাঠানো মেসেজ একসাথে ধরার সময়
const DEL_STEPS = [0, 30, 60, 300, 3600];
const CATS = { profanity: '🤬 গালি', link: '🔗 লিংক', spam: '🚫 স্প্যাম', keyword: '🗑 কীওয়ার্ড' };
const DEFAULT_NOTICE = {
  profanity: '⚠️ {mention}, এই গ্রুপে গালি দেওয়া নিষেধ। 🌸',
  link: '⚠️ {mention}, এই গ্রুপে লিংক দেওয়া নিষেধ। 🌸',
  spam: '⚠️ {mention}, এই গ্রুপে স্প্যাম করা নিষেধ। 🌸',
  keyword: '⚠️ {mention}, এই গ্রুপে এই ধরনের কথা বলা নিষেধ। 🌸'
};

// v3.3: সহজ ব্যাখ্যাসহ তালিকা — {…} অংশগুলো মনোস্পেস হয়ে যায়, ট্যাপ করলেই কপি
const PH_GUIDE = '📋 মেসেজে ব্যবহার করতে পারেন (ট্যাপ করলেই কপি হবে):\n\n{mention} — নতুন সদস্যকে মেনশন\n{name} — প্রথম নাম\n{fullname} — পুরো নাম\n{username} — ইউজারনেম\n{group} — গ্রুপের নাম';

// ---------- placeholders (ফরম্যাটিং অক্ষত রেখে) ----------
const PH_WORDS = 'mention|full ?name|user ?name|name|group|মেনশন|ফুল ?নে[ম]|ইউজার ?নে[ম]|নে[ম]|নাম|গ্রুপ|শিরোনাম';
const PH_RE = () => new RegExp('[{\\[(（【<]\\s*(' + PH_WORDS + ')\\s*[}\\])）】>]', 'giu');
function phKey(word) {
  const w = word.toLowerCase().replace(/\s+/g, '').normalize('NFC');
  if (w === 'mention' || w === 'মেনশন') return 'mention';
  if (w === 'fullname' || w.startsWith('ফুল')) return 'fullname';
  if (w === 'username' || w.startsWith('ইউজার')) return 'username';
  if (w === 'group' || w === 'গ্রুপ' || w === 'শিরোনাম') return 'group';
  return 'name';
}
const fullName = u => [u.first_name, u.last_name].filter(Boolean).join(' ') || 'বন্ধু';

function render(text, entities, vars) {
  const src = String(text || '');
  let ents = (entities || []).map(e => ({ ...e }));
  if (!vars) return { text: src, entities: ents };
  const users = vars.users || [];
  const matches = [...src.matchAll(PH_RE())];
  let out = src, added = [];
  // পেছন থেকে বদলালে আগের অবস্থানগুলো ঠিক থাকে
  for (const m of matches.reverse()) {
    const key = phKey(m[1]), start = m.index, end = start + m[0].length;
    let value = '', links = [];
    if (key === 'group') value = (vars.chat && vars.chat.title) || '';
    else users.forEach((u, i) => {
      if (i) value += ', ';
      const v = key === 'name' ? (u.first_name || fullName(u)) : key === 'username' && u.username ? '@' + u.username : fullName(u);
      if ((key === 'mention' || (key === 'username' && !u.username)) && u.id) links.push({ type: 'text_link', offset: value.length, length: v.length, url: `tg://user?id=${u.id}` });
      value += v;
    });
    const delta = value.length - m[0].length;
    const shift = list => list.map(e => {
      let s = e.offset, t = e.offset + e.length;
      if (s >= end) { s += delta; t += delta; }
      else if (t >= end) t += delta;
      else if (t > start) t = Math.min(t, start + value.length);
      return { ...e, offset: s, length: t - s };
    });
    ents = shift(ents); added = shift(added);
    added.push(...links.map(l => ({ ...l, offset: l.offset + start })));
    out = out.slice(0, start) + value + out.slice(end);
  }
  return { text: out, entities: [...ents, ...added].filter(e => e.length > 0).sort((a, b) => a.offset - b.offset) };
}

// ---------- message capture / send ----------
function capture(msg) {
  const base = { messageId: msg.message_id, fromChatId: msg.chat.id, groupId: msg.media_group_id || null };
  if (msg.text !== undefined) return { ...base, type: 'text', text: msg.text, entities: msg.entities || [], lpo: msg.link_preview_options };
  const cap = { text: msg.caption || '', entities: msg.caption_entities || [], above: Boolean(msg.show_caption_above_media), spoiler: Boolean(msg.has_media_spoiler) };
  if (msg.photo) return { ...base, ...cap, type: 'photo', fileId: msg.photo[msg.photo.length - 1].file_id };
  for (const type of ['animation', 'video', 'document', 'audio', 'voice', 'sticker', 'video_note']) {
    if (msg[type]) return { ...base, ...cap, type, fileId: msg[type].file_id };
  }
  return { ...base, type: 'copy' };
}
const METHOD = { photo: 'sendPhoto', video: 'sendVideo', animation: 'sendAnimation', document: 'sendDocument', audio: 'sendAudio', voice: 'sendVoice', sticker: 'sendSticker', video_note: 'sendVideoNote' };
const ALBUM = new Set(['photo', 'video', 'document', 'audio']);

function keyboard(buttons, withStyle = true) {
  const rows = (buttons || []).map(row => row.map(b => (b.cb ? { text: b.label, callback_data: b.cb } : { text: b.label, url: b.url, ...(withStyle && b.style ? { style: b.style } : {}) })));
  return rows.length ? { inline_keyboard: rows } : undefined;
}

const sendSpec = (...args) => rawRun(() => sendSpecInner(...args)); // ইউজারের নিজের মেসেজ: কখনো অনুবাদ হয় না
async function sendSpecInner(api, chatId, spec, { vars = null, replyTo = null } = {}) {
  const units = [];
  for (const p of spec.parts) {
    const last = units[units.length - 1];
    if (p.groupId && ALBUM.has(p.type) && last && last[0].groupId === p.groupId) last.push(p); else units.push([p]);
  }
  const ids = [];
  let buttonsPlaced = !(spec.buttons && spec.buttons.length);
  for (let i = 0; i < units.length; i++) {
    const unit = units[i], p = unit[0];
    const opts = {};
    if (i === 0 && replyTo) opts.reply_parameters = { message_id: replyTo, allow_sending_without_reply: true };
    if (unit.length > 1) {
      const media = unit.map(x => {
        const r = render(x.text, x.entities, vars);
        return { type: x.type, media: x.fileId, ...(r.text ? { caption: r.text, caption_entities: r.entities } : {}), ...(x.above ? { show_caption_above_media: true } : {}), ...(x.spoiler ? { has_spoiler: true } : {}) };
      });
      const sent = await api.sendMediaGroup(chatId, media, opts);
      ids.push(...[].concat(sent || []).map(m => m.message_id));
      continue;
    }
    const isLast = i === units.length - 1;
    const send = async withStyle => {
      const o = { ...opts };
      if (isLast && !buttonsPlaced) o.reply_markup = keyboard(spec.buttons, withStyle);
      if (p.type === 'text') {
        const r = render(p.text, p.entities, vars);
        return api.sendMessage(chatId, r.text, { ...o, entities: r.entities, ...(p.lpo ? { link_preview_options: p.lpo } : {}) });
      }
      if (p.type === 'copy') return api.copyMessage(chatId, p.fromChatId, p.messageId, o);
      if (p.type !== 'sticker' && p.type !== 'video_note') {
        const r = render(p.text, p.entities, vars);
        if (r.text) { o.caption = r.text; o.caption_entities = r.entities; }
        if (p.above) o.show_caption_above_media = true;
        if (p.spoiler) o.has_spoiler = true;
      }
      return api[METHOD[p.type]](chatId, p.fileId, o);
    };
    let sent;
    try { sent = await send(true); }
    catch (e) {
      if (!(isLast && (spec.buttons || []).flat().some(b => b.style) && e.error_code === 400)) throw e;
      sent = await send(false);
    }
    if (isLast) buttonsPlaced = true;
    if (sent) ids.push(sent.message_id);
  }
  // Telegram অ্যালবামের নিচে বাটন দেয় না, তাই বাটন আলাদা ছোট মেসেজে যায়
  if (!buttonsPlaced) {
    const sent = await api.sendMessage(chatId, '👇', { reply_markup: keyboard(spec.buttons) });
    if (sent) ids.push(sent.message_id);
  }
  return ids;
}

// ধাপে ধাপে বাটন যোগ (নাম → লিংক → কালার): লিংক যাচাই ও কালারের নাম
function normUrl(raw) {
  let url = String(raw || '').trim();
  if (/^@[A-Za-z0-9_]{4,}$/.test(url)) url = 'https://t.me/' + url.slice(1);
  else if (/^t\.me\//i.test(url)) url = 'https://' + url;
  return /^(https?:\/\/\S+\.\S+|tg:\/\/\S+)$/i.test(url) ? url : null;
}
const BTN_STYLE = { primary: 'primary', success: 'success', danger: 'danger' }; // 'default' = কোনো রঙ নয়
const BTN_COLOR_NAME = { primary: '🔵 নীল', success: '🟢 সবুজ', danger: '🔴 লাল' };

// "নাম | লিংক | রঙ"  — প্রতি লাইনে একটি সারি, একই সারিতে দুটি বাটন হলে &&
const COLORS = { 'নীল': 'primary', blue: 'primary', 'সবুজ': 'success', green: 'success', 'লাল': 'danger', red: 'danger' };
function parseButtons(text) {
  const rows = [];
  for (const line of String(text || '').split('\n').map(s => s.trim()).filter(Boolean)) {
    const row = [];
    for (const chunk of line.split('&&')) {
      const [label, rawUrl, color] = chunk.split('|').map(s => (s || '').trim());
      if (!label || !rawUrl) return null;
      let url = rawUrl;
      if (/^@[A-Za-z0-9_]{4,}$/.test(url)) url = 'https://t.me/' + url.slice(1);
      else if (/^t\.me\//i.test(url)) url = 'https://' + url;
      if (!/^(https?:\/\/\S+\.\S+|tg:\/\/\S+)$/i.test(url)) return null;
      row.push({ label: label.slice(0, 64), url, ...(COLORS[(color || '').toLowerCase()] ? { style: COLORS[color.toLowerCase()] } : {}) });
    }
    rows.push(row);
  }
  return rows.length ? rows : null;
}

// ---------- keyword matching ----------
const norm = s => String(s || '').normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
const loose = s => norm(s).replace(/[.,!?;:।॥'"’…~-]+/g, ' ').replace(/\s+/g, ' ').trim();
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function ruleScore(rule, text) {
  let best = 0;
  for (const t of String(rule.trigger).split(/[|,\n]/).map(loose).filter(Boolean)) {
    let hit;
    if (rule.mode === 'exact') hit = loose(text) === t;
    else if (/^[a-z0-9 ]{1,3}$/.test(t)) hit = new RegExp(`(^|[^a-z0-9])${escapeRe(t)}($|[^a-z0-9])`).test(norm(text));
    else hit = loose(text).includes(t);
    if (hit) best = Math.max(best, t.length + (rule.mode === 'exact' ? 10000 : 0));
  }
  return best;
}

// ---------- reactions ----------
const MOODS = [
  [/(আলহামদুলিল্লাহ|মাশা ?আল্লাহ|সুবহান|ইনশা ?আল্লাহ|সালাম|জুম্মা|রমজান|ঈদ|দোয়া|alhamdulillah|mashallah)/i, ['❤', '🙏', '🥰']],
  [/(ধন্যবাদ|থ্যাং|thank|জাযাকাল্লাহ)/i, ['🙏', '🤗']],
  [/(কষ্ট|মন খারাপ|কান্না|অসুস্থ|ইন্নালিল্লাহ|মারা গে|sad|😢|😭|💔)/i, ['😢', '🙏']],
  [/(হাহা|হিহি|মজা|lol|haha|😂|🤣)/i, ['🤣', '😁']],
  [/(অভিনন্দন|জন্মদিন|পাস করেছি|congrat|happy birthday|🎉)/i, ['🎉', '👏']],
  [/(ভালোবাসি|সুন্দর|কিউট|love|cute|nice|❤|😍|🥰)/i, ['🥰', '😍', '❤']]
];
function smartReaction(msg, random = Math.random) {
  const text = `${msg.text || msg.caption || ''} ${(msg.sticker && msg.sticker.emoji) || ''}`;
  const pick = a => a[Math.floor(random() * a.length)];
  for (const [re, set] of MOODS) if (re.test(text)) return pick(set);
  if (msg.photo) return pick(['😍', '🔥', '🥰']);
  return random() < 0.2 ? pick(['❤', '👍', '🥰']) : null; // সাধারণ মেসেজে মাঝে মাঝে
}

module.exports = function createStudio(deps) {
  const { bot, db, saveDb, pending, keyOf, isOwner, isPrivate, isGroup, permissions, premium, extra } = deps;
  const collectMs = deps.collectMs ?? COLLECT_MS;
  db.x = db.x && typeof db.x === 'object' ? db.x : {};
  db.x.groups = db.x.groups || {};
  db.x.global = db.x.global || {};
  db.x.packs = Array.isArray(db.x.packs) ? db.x.packs : [];
  const noop = () => {};
  const persist = () => saveDb().then(() => true, e => { console.error('[studio] save failed:', e.message); return false; });
  const fill = o => {
    o.rules = Array.isArray(o.rules) ? o.rules : [];
    o.delWords = Array.isArray(o.delWords) ? o.delWords : []; // v2.7: এই শব্দ থাকলেই মেসেজ ডিলিট
    o.notices = o.notices || {};
    o.welcome = o.welcome || { on: true, del: 0, spec: null };
    o.bye = o.bye || { on: true, del: 0, spec: null };
    if (!Number.isInteger(o.noticeDel)) o.noticeDel = 30;
    if (!o.allOffV28) { o.chatAll = false; o.allOffV28 = true; } // v2.8 একবারের মাইগ্রেশন: আগের "সব মেসেজে উত্তর" বন্ধ; Creator চাইলে আবার চালু করতে পারবেন
    return o;
  };
  const conf = scope => fill(scope === 'g' ? db.x.global : (db.x.groups[String(scope)] ||= {}));
  const titleOf = s => s === 'g' ? '🌐 সব জায়গার ডিফল্ট' : ((db.groups || {})[String(s)] || {}).title || String(s);
  const allowed = async (ctx, scope) => {
    if (scope === 'g') return isOwner(ctx); // সব-গ্রুপের ডিফল্ট: শুধু Bot Creator
    const r = await permissions.canManageChat(ctx, scope);
    return Boolean(r.allowed && r.verified);
  };
  const chatAll = chatId => conf(chatId).chatAll === true; // v2.8: ডিফল্ট বন্ধ — গ্রুপে শুধু Creator-এর সেট করা মেসেজে উত্তর
  const purposes = {};

  // ---------- menus ----------
  const on = v => v ? '✅' : '⛔';
  const delLabel = s => s ? (s >= 60 ? `${s / 60} মিনিট` : `${s} সে.`) : 'মুছবে না';
  function mainView(s) {
    const c = conf(s), kb = new InlineKeyboard();
    let text = `⚙️ কন্ট্রোল মেনু — ${titleOf(s)}\n`;
    if (s !== 'g') {
      const p = premium.cfgFor(s), m = p.moderation;
      text += '\n✅ = চালু (ডিলিট করবে) • ⛔ = বন্ধ\nনোট: Bot Owner ও Group Creator-এর মেসেজ কখনো ডিলিট হয় না। Admin-দের লিংক ও নিজের চ্যানেলের পোস্টের লিংকও ডিলিট হয় না।';
      kb.text(`🤬 গালি ${on(m.badWords)}`, `x:t:${s}:words`).text(`🔗 লিংক ${on(m.links)}`, `x:t:${s}:links`).text(`🚫 স্প্যাম ${on(m.spam)}`, `x:t:${s}:spam`).row()
        .text(`👮 অ্যাডমিনেরটাও ডিলিট ${on(!p.adminExempt)}`, `x:t:${s}:admins`).row()
        .text(`🔔 ডিলিটের পর মেনশন মেসেজ ${on(p.notices)}`, `x:nv:${s}`).row()
        .text(`💬 সব মেসেজে উত্তর ${on(chatAll(s))}`, `x:t:${s}:all`).text(`❤️ রিঅ্যাক্ট ${on(extra.groupSettingRaw(s, 'react'))}`, `x:t:${s}:react`).row();
    }
    kb.text('➕ কীওয়ার্ড রিপ্লাই', `x:ra:${s}`).text(`📋 তালিকা (${c.rules.length})`, `x:rl:${s}`).row()
      .text(`🗑 কীওয়ার্ড ডিলিট (${c.delWords.length})`, `x:fwl:${s}`).row()
      .text('🌸 ওয়েলকাম', `x:w:${s}:welcome`).text('👋 বিদায়', `x:w:${s}:bye`).row()
      .text('❌ বন্ধ করুন', `x:close:${s}`);
    if (s !== 'g') kb.row().text('⚙️ গ্রুপের সব সেটিংস', `gs:h:${s}`);
    return { text, kb };
  }
  // v2.8: "মেসেজ ডিলিটের পর ইউজারকে মেনশন করে জানানো" — আলাদা, সহজে খুঁজে পাওয়া মেনু।
  function noticeView(s) {
    const c = conf(s), kb = new InlineKeyboard(), p = s === 'g' ? null : premium.cfgFor(s);
    const rows = ['profanity', 'link', 'spam', 'keyword'].map(cat => `${CATS[cat]}: ${c.notices[cat] ? '✏️ আপনার সেট করা' : '⚪ ডিফল্ট'}`);
    let text = `🔔 ডিলিটের পর মেনশন মেসেজ — ${titleOf(s)}\n\nকারো মেসেজ অটো ডিলিট হলে বট ওই ব্যক্তিকে মেনশন করে একটি মেসেজ দেয়।\n• ডিফল্ট মেসেজ আগে থেকেই সেট আছে।\n• চাইলে প্রতিটি ধরনের জন্য নিজের মেসেজ সেট করতে পারেন।\n• মেনশন ({mention}) না লিখলেও শুরুতে নিজে থেকে মেনশন বসবে।\n\n${rows.join('\n')}\n\nব্যবহার করতে পারেন: {mention} {name} {fullname} {username} {group}`;
    if (p) kb.text(`🔔 নোটিশ ${p.notices ? '✅ চালু (বন্ধ করুন)' : '⛔ বন্ধ (চালু করুন)'}`, `x:nt:${s}`).row();
    kb.text('✍️ গালি', `x:n:${s}:profanity`).text('✍️ লিংক', `x:n:${s}:link`).row()
      .text('✍️ স্প্যাম', `x:n:${s}:spam`).text('✍️ কীওয়ার্ড', `x:n:${s}:keyword`).row()
      .text(`⏱ নোটিশ মুছবে: ${delLabel(c.noticeDel)}`, `x:ndv:${s}`).row()
      .text('⬅️ মেনু', `x:m:${s}`);
    return { text, kb };
  }
  // ওয়েলকাম/বিদায় মেনু — /welcome, /settings ও /premium — তিন জায়গা থেকেই এই একই মেনু খোলে (একই ডেটা)
  function greetView(s, kind, opts = {}) {
    const label = kind === 'welcome' ? '🌸 ওয়েলকাম মেসেজ' : '👋 বিদায় মেসেজ';
    const d = wc.describe(db, s, kind), back = opts.back || `x:m:${s}`;
    const kb = new InlineKeyboard().text(d.own ? '✏️ বদলান' : '➕ নিজের মেসেজ সেট করুন', `x:ws:${s}:${kind}`);
    if (d.spec || kind === 'welcome') kb.text('👁 Preview', `x:wp:${s}:${kind}`);
    kb.row();
    if (d.spec || kind === 'welcome') kb.text(d.on ? '🔴 বন্ধ করুন' : '🟢 চালু করুন', `x:wt:${s}:${kind}`).text(`⏱ ${delLabel(d.del)}`, `x:wd:${s}:${kind}`).row();
    if (d.own) kb.text('♻️ ডিফল্টে ফেরান', `x:wx:${s}:${kind}`).row();
    kb.text('⬅️ ফিরে যান', back);
    const cur = wc.firstText(d.spec || (kind === 'welcome' ? wc.defaultWelcomeSpec(db) : null));
    const shown = cur ? `\n\nবর্তমান মেসেজ:\n${cur.slice(0, 600)}${cur.length > 600 ? '…' : ''}` : '';
    const status = d.src === 'none' ? 'কোনো বিদায় মেসেজ সেট নেই' : `${d.on ? 'চালু ✅' : 'বন্ধ ⛔'} — ${d.label}`;
    return { text: `${label} — ${titleOf(s)}\nঅবস্থা: ${status}${shown}\n\n${PH_GUIDE}\n\nছবি/অ্যালবাম, ফরম্যাটিং ও বাটন — সব যেভাবে দেবেন সেভাবেই যাবে। এখানে যা সেভ করবেন সেটাই /settings ও /premium-এ দেখাবে এবং নতুন সদস্য এলে সেটাই যাবে।`, kb };
  }
  // Preview ও আসল পাঠানো একই স্পেক ব্যবহার করে — তাই Preview যা দেখায়, নতুন সদস্য এলে হুবহু তা-ই যায়
  async function greetSpec(chatId, kind) {
    const e = wc.effective(db, chatId, kind);
    if (e.spec) return e.spec;
    if (kind !== 'welcome') return null;
    let text;
    if (wc.isBuiltinDefault(db) && typeof deps.translateFor === 'function') { try { text = await deps.translateFor(chatId, wc.BUILTIN_WELCOME); } catch (err) { text = undefined; } }
    return wc.defaultWelcomeSpec(db, text);
  }
  async function previewGreet(ctx, scope, kind) {
    const spec = await greetSpec(scope, kind);
    if (!spec) { await ctx.reply('এখনো কোনো মেসেজ সেট করা নেই। ➕ চেপে সেট করুন।'); return false; }
    try { await sendSpec(ctx.api, ctx.chat.id, spec, { vars: { users: [ctx.from], chat: { title: scope === 'g' ? 'আপনার গ্রুপ' : titleOf(scope) } } }); return true; }
    catch (e) { console.error('[studio] greet preview failed:', e.message); await ctx.reply('⚠️ Preview পাঠানো যায়নি: ' + String(e.description || e.message).slice(0, 150)); return false; }
  }
  function rulesView(s) {
    const rules = conf(s).rules, kb = new InlineKeyboard();
    const lines = rules.slice(0, 40).map((r, i) => `${i + 1}. ${r.mode === 'exact' ? '🎯' : '📌'} ${r.trigger.slice(0, 40)} → ${(r.spec.parts.find(p => p.text) || {}).text?.slice(0, 40) || '(মিডিয়া)'}`);
    rules.slice(0, 40).forEach((r, i) => { kb.text(`🗑 ${i + 1}`, `x:rd:${s}:${r.id}`); if (i % 4 === 3) kb.row(); });
    kb.row().text('➕ নতুন', `x:ra:${s}`).text('⬅️ মেনু', `x:m:${s}`);
    return { text: `📋 কীওয়ার্ড রিপ্লাই — ${titleOf(s)}\n📌 লেখার ভেতরে থাকলেই • 🎯 হুবহু\n\n${lines.join('\n') || 'এখনো কিছু নেই।'}`, kb };
  }
  function delWordsView(s) {
    const words = conf(s).delWords, kb = new InlineKeyboard();
    const lines = words.slice(0, 40).map((w, i) => `${i + 1}. ${w.trigger.slice(0, 50)}`);
    words.slice(0, 40).forEach((w, i) => { kb.text(`🗑 ${i + 1}`, `x:fwd:${s}:${w.id}`); if (i % 4 === 3) kb.row(); });
    kb.row().text('➕ নতুন শব্দ', `x:fwa:${s}`).text('⬅️ মেনু', `x:m:${s}`);
    return { text: `🗑 কীওয়ার্ড ডিলিট — ${titleOf(s)}\nনিচের কোনো শব্দ/কথা কারো মেসেজের ভেতরে (বড় মেসেজ হলেও) থাকলে বট পুরো মেসেজটি ডিলিট করে দেবে এবং আপনার সেট করা রিপ্লাই দেবে (✍️ কীওয়ার্ডের রিপ্লাই)।\nBot Owner, Group Creator ও (ডিফল্টে) Admin-দের মেসেজ ডিলিট হয় না।\n${s === 'g' ? '🌐 এই তালিকা সব গ্রুপে কাজ করবে।\n' : ''}\n${lines.join('\n') || 'এখনো কোনো শব্দ নেই।'}`, kb };
  }
  async function picker(ctx) {
    const kb = new InlineKeyboard();
    let n = 0;
    for (const [id, g] of Object.entries(db.groups || {})) {
      if (g.active === false || n >= 60 || !await allowed(ctx, id)) continue;
      kb.text(`👥 ${String(g.title || id).slice(0, 40)}`, `x:m:${id}`).row(); n++;
    }
    if (isOwner(ctx)) kb.text('🌐 সব জায়গার ডিফল্ট (ইনবক্স সহ)', 'x:m:g');
    if (!n && !isOwner(ctx)) return ctx.reply('আপনার তৈরি কোনো গ্রুপ পাওয়া যায়নি। বটকে গ্রুপে Admin করে সেখানে একটি মেসেজ দিন, তারপর আবার /set দিন। 🌸');
    return ctx.reply('কোন গ্রুপের সেটিং করবেন? 🌸', { reply_markup: kb });
  }
  async function openMenu(ctx) {
    if (isPrivate(ctx)) return picker(ctx);
    if (!await allowed(ctx, ctx.chat.id)) return ctx.reply('এই মেনু শুধু Bot Creator বা এই গ্রুপের Creator-এর জন্য। (Anonymous Admin থাকলে সেটি বন্ধ করুন) 🌸');
    const v = mainView(ctx.chat.id);
    return ctx.reply(v.text, { reply_markup: v.kb });
  }

  // ---------- composer ----------
  const cancelKb = () => new InlineKeyboard().text('❌ বাতিল', 'x:cancel:0');
  const askContent = (ctx, flow, title) => {
    pending.set(keyOf(ctx), { type: 'x_compose', step: 'content', parts: [], buttons: [], userId: ctx.from.id, ...flow });
    const guide = ['welcome', 'bye'].includes(flow.purpose) ? `\n\n${PH_GUIDE}` : '';
    return ctx.reply(`${title}\n\n${flow.prompt || 'এখন মেসেজটি যেভাবে পাঠাতে চান ঠিক সেভাবেই পাঠান (লেখা, ছবি, কয়েকটি ছবির অ্যালবাম, ভিডিও, ফাইল, স্টিকার)।'}${guide}\n\nবাতিল: /cancel`, { reply_markup: cancelKb() });
  };
  // বাটনের ধাপ ১: নাম
  const askLabel = (api, chatId, flow, intro) => api.sendMessage(chatId, `${intro ? intro + '\n\n' : ''}🔘 বাটনের নাম কী হবে? নাম লিখে পাঠান।`, { reply_markup: cancelKb() });
  const colorKb = () => new InlineKeyboard().text('🔵 নীল', 'x:bcol:0:primary').text('🟢 সবুজ', 'x:bcol:0:success').row().text('🔴 লাল', 'x:bcol:0:danger').text('⚪ ডিফল্ট', 'x:bcol:0:default').row().text('❌ বাতিল', 'x:cancel:0');
  const askButtons = (api, chatId, flow) => api.sendMessage(chatId,
    `📥 মেসেজ পেয়েছি (${flow.parts.length}টি অংশ${flow.buttons.length ? `, বাটন ${flow.buttons.flat().length}টি` : ''})।\nনিচে বাটন যোগ করবেন, নাকি পরের ধাপে যাবেন?`,
    { reply_markup: new InlineKeyboard().text('➕ বাটন যোগ', 'x:badd:0').text('➡️ পরের ধাপ', 'x:next:0').row().text('❌ বাতিল', 'x:cancel:0') });

  async function preview(ctx, spec, withVars) {
    try { await sendSpec(ctx.api, ctx.chat.id, spec, { vars: withVars ? { users: [ctx.from], chat: { title: ctx.chat.title || 'আপনার গ্রুপ' } } : null }); return true; }
    catch (e) { console.error('[studio] preview failed:', e.message); await ctx.reply('⚠️ Preview পাঠানো যায়নি: ' + String(e.description || e.message).slice(0, 150)); return false; }
  }
  const specOf = flow => ({ parts: flow.parts.slice().sort((a, b) => a.messageId - b.messageId), buttons: flow.buttons });

  async function finish(ctx, flow) {
    const k = keyOf(ctx), spec = specOf(flow);
    if (flow.purpose === 'send') {
      flow.step = 'dest'; pending.set(k, flow);
      return ctx.reply('কোথায় পাঠাবো? গ্রুপ বা চ্যানেলের @username / numeric ID পাঠান, অথবা চ্যানেলের একটি পোস্ট এখানে Forward করুন।\n(বটকে সেখানে Admin থাকতে হবে)', { reply_markup: cancelKb() });
    }
    if (flow.purpose === 'bc') {
      if (!await preview(ctx, spec)) return;
      flow.step = 'confirm'; pending.set(k, flow);
      return ctx.reply('👆 এই মেসেজটি কোথায় পাঠাবো?', { reply_markup: new InlineKeyboard().text('👤 শুধু ইউজারদের ইনবক্সে', 'x:bc:0:users').row().text('👥 শুধু সব গ্রুপে', 'x:bc:0:groups').row().text('📢 দুটোতেই', 'x:bc:0:both').row().text('❌ বাতিল', 'x:cancel:0') });
    }
    if (purposes[flow.purpose]) return purposes[flow.purpose](ctx, flow, spec); // v2.7: অন্য মডিউলের নিজস্ব উদ্দেশ্য (যেমন startmsg)
    if (!await allowed(ctx, flow.scope)) { pending.delete(k); return ctx.reply('🚫 অনুমতি নেই।'); }
    const c = conf(flow.scope);
    if (flow.purpose === 'rule') c.rules.push({ id: Date.now().toString(36), trigger: flow.trigger, mode: flow.mode, spec });
    else if (flow.purpose === 'notice') { c.notices[flow.cat] = spec; if (flow.scope !== 'g') premium.cfgFor(flow.scope).notices = true; }
    else if (flow.purpose === 'welcome' || flow.purpose === 'bye') wc.setSpec(db, flow.scope, flow.purpose, spec); // ওয়েলকাম/বিদায়: একটাই সেভ-করা জায়গা
    pending.delete(k);
    if (!await persist()) return ctx.reply('❌ সংরক্ষণ করা যায়নি। Server log দেখুন।');
    if (flow.purpose === 'welcome' || flow.purpose === 'bye') await previewGreet(ctx, flow.scope, flow.purpose); else await preview(ctx, spec, true);
    const kb = new InlineKeyboard();
    if (flow.purpose === 'welcome' || flow.purpose === 'bye') kb.text(flow.purpose === 'welcome' ? '🌸 ওয়েলকাম মেনু' : '👋 বিদায় মেনু', `x:w:${flow.scope}:${flow.purpose}`).row();
    return ctx.reply('✅ সেভ হয়েছে। উপরে Preview দেখুন। এটাই এখন থেকে সব মেনুতে ও নতুন সদস্যের কাছে যাবে, যতক্ষণ আপনি নিজে না বদলান।', { reply_markup: kb.text('⬅️ মেনু', `x:m:${flow.scope}`) });
  }

  async function deliver(ctx, flow) {
    if (!isOwner(ctx) && !await extra.canSendTo(ctx.api, flow.dest, ctx.from.id)) return ctx.reply('শুধু নিজের তৈরি গ্রুপ/চ্যানেলে পাঠানো যাবে।');
    try { await sendSpec(ctx.api, flow.dest, specOf(flow)); pending.delete(keyOf(ctx)); return ctx.reply(`✅ পাঠানো হয়েছে → ${flow.destTitle}`); }
    catch (e) { console.error('[studio] send failed:', e.message); return ctx.reply('পাঠানো যায়নি: ' + String(e.description || e.message).slice(0, 150) + '\nবট ওখানে Admin ও পোস্ট করার অনুমতি আছে কি না দেখুন।'); }
  }

  // ---------- install ----------
  function install() {
    bot.command(['set', 'menu'], openMenu);
    bot.command('welcome', async ctx => {
      if (isPrivate(ctx)) return picker(ctx);
      if (!await allowed(ctx, ctx.chat.id)) return openMenu(ctx);
      const v = greetView(ctx.chat.id, 'welcome'); return ctx.reply(v.text, { reply_markup: v.kb });
    });
    bot.command(['list', 'del'], async ctx => {
      if (isPrivate(ctx)) return picker(ctx);
      if (!await allowed(ctx, ctx.chat.id)) return openMenu(ctx);
      // পুরোনো /set দিয়ে বানানো রিপ্লাইগুলো নতুন তালিকায় নিয়ে আসা
      const old = (db.customReplies || {})[String(ctx.chat.id)] || [];
      if (old.length) {
        conf(ctx.chat.id).rules.push(...old.map((x, i) => ({ id: 'o' + Date.now().toString(36) + i, trigger: x.trigger, mode: 'exact', spec: { parts: [{ type: 'text', text: x.reply, entities: [], messageId: i }], buttons: [] } })));
        db.customReplies[String(ctx.chat.id)] = []; await persist();
      }
      const v = rulesView(ctx.chat.id); return ctx.reply(v.text, { reply_markup: v.kb });
    });
    bot.command(['send', 'baton', 'pmsg'], ctx => {
      if (!isPrivate(ctx)) return ctx.reply('এই কমান্ডটি বটের ইনবক্সে ব্যবহার করুন। 🌸');
      if (/^\/baton\b/i.test(ctx.msg.text || '')) return askContent(ctx, { purpose: 'send', direct: true, prompt: 'যে লেখা বা মেসেজের নিচে বাটন দিতে চান সেটি পাঠান। আপনি যেভাবে, যে স্টাইলে সাজিয়ে দেবেন হুবহু সেভাবেই নেবো।' }, '🔘 বাটনসহ পোস্ট');
      return askContent(ctx, { purpose: 'send' }, '📤 নতুন পোস্ট');
    });
    bot.command(['All', 'all', 'ALL'], ctx => (isOwner(ctx) && isPrivate(ctx)) ? askContent(ctx, { purpose: 'bc' }, '📢 সবার কাছে Broadcast') : ctx.reply('এই কমান্ড শুধু Bot Creator-এর ইনবক্সে।'));
    bot.command('stickers', async ctx => {
      if (!isOwner(ctx)) return ctx.reply('এই কমান্ড শুধু Bot Creator-এর জন্য।');
      if (/clear/i.test(ctx.match || '')) { db.x.packs = []; await persist(); return ctx.reply('✅ স্টিকার প্যাক তালিকা খালি করা হয়েছে।'); }
      if (!isPrivate(ctx)) return ctx.reply('বটের ইনবক্সে দিন।');
      pending.set(keyOf(ctx), { type: 'x_pack' });
      return ctx.reply(`আপনার পছন্দের কিউট প্যাক থেকে একটি করে স্টিকার পাঠান। (এখন ${db.x.packs.length}টি প্যাক)\nশেষ হলে /cancel • সব মুছতে /stickers clear`);
    });

    bot.callbackQuery(/^x:([a-z]+):(-?\d+|g)(?::(\w+))?$/, async ctx => {
      const [, act, scope, arg] = ctx.match;
      const k = keyOf(ctx), flow = pending.get(k);
      const answer = (text, alert) => ctx.answerCallbackQuery(text ? { text, show_alert: alert } : undefined).catch(noop);
      const edit = v => ctx.editMessageText(v.text, { reply_markup: v.kb }).catch(e => { if (!/not modified/i.test(e.description || e.message)) console.error('[studio] edit:', e.message); });
      // কম্পোজারের বাটন (নিজের চলমান কাজ)
      if (['cancel', 'badd', 'bcol', 'bdone', 'next', 'mode', 'now', 'later', 'bc'].includes(act)) {
        if (act === 'cancel') { pending.delete(k); await answer('বাতিল'); return ctx.editMessageText('❌ বাতিল করা হয়েছে।').catch(noop); }
        if (!flow || flow.type !== 'x_compose') return answer('এই ধাপের মেয়াদ শেষ, আবার শুরু করুন।', true);
        await answer();
        await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(noop);
        if (act === 'badd') { flow.step = 'blabel'; pending.set(k, flow); return askLabel(ctx.api, ctx.chat.id, flow); }
        if (act === 'bcol') {
          if (flow.step !== 'bcolor' || !flow.btnLabel || !flow.btnUrl) return ctx.reply('এই ধাপের মেয়াদ শেষ, আবার শুরু করুন।');
          const style = BTN_STYLE[arg];
          flow.buttons.push([{ label: flow.btnLabel, url: flow.btnUrl, ...(style ? { style } : {}) }]);
          flow.btnLabel = flow.btnUrl = null; flow.step = 'bmore'; pending.set(k, flow);
          return ctx.reply(`✅ বাটন যোগ হয়েছে (মোট ${flow.buttons.flat().length}টি, রঙ: ${style ? BTN_COLOR_NAME[style] : '⚪ ডিফল্ট'})।\n\nআরেকটি বাটন যোগ করতে চান?`, { reply_markup: new InlineKeyboard().text('➕ হ্যাঁ, আরেকটি', 'x:badd:0').text('➡️ না, পরের ধাপে', 'x:bdone:0').row().text('❌ বাতিল', 'x:cancel:0') });
        }
        if (act === 'bdone') return finish(ctx, flow);
        if (act === 'next') return finish(ctx, flow);
        if (act === 'mode') { flow.mode = arg; flow.step = 'content'; pending.set(k, flow); return ctx.reply(`"${flow.trigger}" পেলে কী রিপ্লাই দেবো? মেসেজটি পাঠান (ছবি/ফরম্যাটিং সহ যেমন খুশি)।\n{mention} {name} {fullname} {username} ব্যবহার করতে পারেন।`, { reply_markup: cancelKb() }); }
        if (act === 'bc') {
          if (!isOwner(ctx)) return;
          pending.delete(k);
          if (!extra.broadcast(ctx.api, { id: `x${Date.now()}`, spec: specOf(flow), buttons: [], ownerChatId: ctx.chat.id, target: arg || 'both' })) return ctx.reply('আরেকটি Broadcast চলছে, শেষ হলে আবার দিন।');
          return;
        }
        if (act === 'now') return deliver(ctx, flow);
        flow.step = 'time'; pending.set(k, flow);
        return ctx.reply('কখন পাঠাবো? বাংলাদেশ সময়ে লিখুন: YYYY-MM-DD HH:mm');
      }
      if (!await allowed(ctx, scope)) return answer('🚫 আপনার অনুমতি নেই।', true);
      const c = conf(scope);
      if (act === 'close') { await answer(); return ctx.deleteMessage().catch(noop); }
      if (act === 'm') { await answer(); return edit(mainView(scope)); }
      if (act === 't' && scope !== 'g') {
        const p = premium.cfgFor(scope), m = p.moderation;
        const offFilters = cat => p.filters.forEach(f => { if (require('./moderation-utils').categoryOf(f.value) === cat) f.enabled = false; });
        const onFilters = cat => p.filters.forEach(f => { if (require('./moderation-utils').categoryOf(f.value) === cat) f.enabled = true; });
        if (arg === 'words') { m.badWords = !m.badWords; (m.badWords ? onFilters : offFilters)('profanity'); }
        else if (arg === 'links') { m.links = !m.links; m.suspicious = m.links; (m.links ? onFilters : offFilters)('link'); }
        else if (arg === 'spam') { m.spam = !m.spam; m.flood = m.spam; }
        else if (arg === 'admins') p.adminExempt = !p.adminExempt;
        else if (arg === 'notices') p.notices = !p.notices;
        else if (arg === 'all') c.chatAll = !chatAll(scope);
        else if (arg === 'react') { db.groupSettings[scope] ||= {}; db.groupSettings[scope].react = !extra.groupSettingRaw(scope, 'react'); }
        await persist();
        const needsDelete = ['words', 'links', 'spam'].includes(arg);
        let warn = '';
        if (needsDelete && deps.getBotInfo()) {
          const me = await ctx.api.getChatMember(scope, deps.getBotInfo().id).catch(() => null);
          if (!me || !(me.status === 'administrator' && me.can_delete_messages)) warn = '⚠️ বটকে গ্রুপে Admin করে "Delete messages" অনুমতি দিন, না হলে ডিলিট হবে না।';
        }
        await answer(warn || 'সেভ হয়েছে ✅', Boolean(warn));
        return edit(mainView(scope));
      }
      await answer();
      if (act === 'nv') return edit(noticeView(scope));
      if (act === 'nt' && scope !== 'g') { const pc = premium.cfgFor(scope); pc.notices = !pc.notices; await persist(); return edit(noticeView(scope)); }
      if (act === 'ndv') { c.noticeDel = DEL_STEPS[(DEL_STEPS.indexOf(c.noticeDel) + 1) % DEL_STEPS.length]; await persist(); return edit(noticeView(scope)); }
      if (act === 'nd') { c.noticeDel = DEL_STEPS[(DEL_STEPS.indexOf(c.noticeDel) + 1) % DEL_STEPS.length]; await persist(); return edit(mainView(scope)); }
      if (act === 'n') {
        const kb = new InlineKeyboard().text('✏️ নতুন লিখুন', `x:ns:${scope}:${arg}`).text('♻️ ডিফল্ট', `x:nr:${scope}:${arg}`).row().text('⬅️ ফিরে যান', `x:nv:${scope}`);
        const cur = c.notices[arg]?.parts.find(p => p.text)?.text || (c.notices[arg] ? '(মিডিয়া)' : DEFAULT_NOTICE[arg]);
        return edit({ text: `${CATS[arg]} ডিলিট করার পর রিপ্লাই:\n\n${cur}\n\nব্যবহার করতে পারেন: {mention} {name} {fullname} {username} {group}`, kb });
      }
      if (act === 'ns') return askContent(ctx, { purpose: 'notice', scope, cat: arg }, `${CATS[arg]} ডিলিটের পর কী বলবো? যেমন: {mention} এই গ্রুপে এটা একদম নিষেধ।`);
      if (act === 'nr') { delete c.notices[arg]; await persist(); return edit(noticeView(scope)); }
      if (act === 'ra') { pending.set(k, { type: 'x_compose', step: 'trigger', purpose: 'rule', scope, parts: [], buttons: [], userId: ctx.from.id }); return ctx.reply('কোন লেখা থাকলে রিপ্লাই দেবো? সেটি পাঠান। যেমন: দেন\nএকাধিক হলে কমা দিন: ইনবক্স, inbox', { reply_markup: cancelKb() }); }
      if (act === 'rl') return edit(rulesView(scope));
      if (act === 'fwl') return edit(delWordsView(scope));
      if (act === 'fwa') { pending.set(k, { type: 'x_compose', step: 'fw', purpose: 'fw', scope, parts: [], buttons: [], userId: ctx.from.id }); return ctx.reply('যে শব্দ বা কথা থাকলে মেসেজ ডিলিট হবে সেটি পাঠান। যেমন: ইনবক্স\nএকাধিক হলে কমা বা | দিয়ে আলাদা করুন: ইনবক্স, inbox, whatsapp\n(শব্দের অংশ হিসেবে থাকলেও ধরবে — যেমন "ইনবক্সে")', { reply_markup: cancelKb() }); }
      if (act === 'fwd') { c.delWords = c.delWords.filter(w => w.id !== arg); await persist(); return edit(delWordsView(scope)); }
      if (act === 'rd') { c.rules = c.rules.filter(r => r.id !== arg); await persist(); return edit(rulesView(scope)); }
      if (!['welcome', 'bye'].includes(arg)) return;
      if (act === 'ws') return askContent(ctx, { purpose: arg, scope }, `${arg === 'welcome' ? '🌸 ওয়েলকাম' : '👋 বিদায়'} মেসেজ সেট করছেন।`);
      if (act === 'wp') { if (await previewGreet(ctx, scope, arg)) await ctx.reply(PH_GUIDE); return; }
      if (act === 'wt') wc.toggle(db, scope, arg);
      else if (act === 'wd') wc.cycleDel(db, scope, arg);
      else if (act === 'wx') wc.reset(db, scope, arg);
      if (act !== 'w') { if (!await persist()) return ctx.answerCallbackQuery({ text: '⚠️ সংরক্ষণ করা যায়নি। Render Logs দেখুন।', show_alert: true }).catch(noop); }
      return edit(greetView(scope, arg, { back: `x:m:${scope}` }));
    });

    bot.on('message', async (ctx, next) => {
      const k = keyOf(ctx), flow = pending.get(k), msg = ctx.message;
      if (!flow || !String(flow.type).startsWith('x_') || (msg.text || '').startsWith('/')) return next();
      if (flow.type === 'x_pack') {
        const name = msg.sticker && msg.sticker.set_name;
        if (!name) return ctx.reply('একটি প্যাকের স্টিকার পাঠান। শেষ হলে /cancel');
        if (!db.x.packs.includes(name)) { db.x.packs.push(name); db.x.packs = db.x.packs.slice(-20); await persist(); }
        return ctx.reply(`✅ প্যাক যোগ হয়েছে (মোট ${db.x.packs.length}টি)। আরেকটি পাঠান বা /cancel`);
      }
      if (flow.step === 'fw') {
        const t = (msg.text || '').trim();
        if (!t) return ctx.reply('লেখা হিসেবে পাঠান।');
        if (!await allowed(ctx, flow.scope)) { pending.delete(k); return ctx.reply('🚫 অনুমতি নেই।'); }
        const cfg = conf(flow.scope);
        if (cfg.delWords.length >= 200) return ctx.reply('সর্বোচ্চ ২০০টি শব্দ রাখা যায়।');
        cfg.delWords.push({ id: Date.now().toString(36) + cfg.delWords.length, trigger: t.slice(0, 200) });
        pending.delete(k);
        if (!await persist()) return ctx.reply('❌ সংরক্ষণ করা যায়নি। Server log দেখুন।');
        let warn = '';
        if (flow.scope !== 'g' && deps.getBotInfo()) {
          const me = await ctx.api.getChatMember(flow.scope, deps.getBotInfo().id).catch(() => null);
          if (!me || !(me.status === 'administrator' && me.can_delete_messages)) warn = '\n⚠️ বটকে গ্রুপে Admin করে "Delete messages" অনুমতি দিন, না হলে ডিলিট হবে না।';
        }
        const v = delWordsView(flow.scope);
        return ctx.reply(`✅ যোগ হয়েছে: ${t.slice(0, 60)}${warn}`, { reply_markup: v.kb });
      }
      if (flow.step === 'trigger') {
        const t = (msg.text || '').trim();
        if (!t) return ctx.reply('লেখা হিসেবে পাঠান।');
        flow.trigger = t.slice(0, 200); flow.step = 'mode'; pending.set(k, flow);
        return ctx.reply('কীভাবে মিলবে?', { reply_markup: new InlineKeyboard().text('📌 লেখার ভেতরে থাকলেই', `x:mode:0:contains`).row().text('🎯 শুধু হুবহু হলে', `x:mode:0:exact`) });
      }
      if (flow.step === 'blabel') {
        const label = (msg.text || '').trim();
        if (!label) return ctx.reply('বাটনের নাম লেখা হিসেবে পাঠান।');
        flow.btnLabel = label.slice(0, 64); flow.step = 'burl'; pending.set(k, flow);
        return ctx.reply('🔗 এখন বাটনে ক্লিক করলে যে লিংকে যাবে সেই লিংকটি পাঠান।\n(https:// অথবা t.me/ লিংক)', { reply_markup: cancelKb() });
      }
      if (flow.step === 'burl') {
        const url = normUrl(msg.text);
        if (!url) return ctx.reply('সঠিক লিংক দিন। https:// অথবা t.me/ দিয়ে শুরু হওয়া লিংক পাঠান।');
        flow.btnUrl = url; flow.step = 'bcolor'; pending.set(k, flow);
        return ctx.reply(`🎨 বাটনের কালার কী হবে? (বাটন: ${flow.btnLabel})`, { reply_markup: colorKb() });
      }
      if (flow.step === 'content') {
        if (flow.parts.length >= 10) return;
        flow.parts.push(capture(msg)); pending.set(k, flow);
        clearTimeout(flow.timer);
        const chatId = ctx.chat.id, api = ctx.api;
        flow.timer = setTimeout(() => {
          if (pending.get(k) !== flow || flow.step !== 'content') return;
          let next;
          if (flow.direct) { flow.step = 'blabel'; pending.set(k, flow); next = askLabel(api, chatId, flow, `📥 মেসেজ পেয়েছি (${flow.parts.length}টি অংশ)।`); }
          else next = askButtons(api, chatId, flow);
          next.catch(e => console.error('[studio]', e.message));
        }, collectMs);
        flow.timer.unref?.();
        return;
      }
      if (flow.step === 'dest') {
        const origin = msg.forward_origin;
        const input = origin && origin.type === 'channel' ? String(origin.chat.id) : (msg.text || '').trim();
        const r = await extra.resolveDestination(ctx.api, input, ctx.from.id);
        if (!r.ok) return ctx.reply(r.message);
        flow.dest = r.chat.id; flow.destTitle = r.chat.title || input; flow.step = 'confirm'; pending.set(k, flow);
        if (!await preview(ctx, specOf(flow))) return;
        return ctx.reply(`👆 এভাবেই যাবে → ${flow.destTitle}`, { reply_markup: new InlineKeyboard().text('✅ এখনই পাঠাও', 'x:now:0').text('⏰ পরে পাঠাও', 'x:later:0').row().text('❌ বাতিল', 'x:cancel:0') });
      }
      if (flow.step === 'time') {
        const m = (msg.text || '').trim().match(/^(\d{4})-(\d\d?)-(\d\d?) (\d\d?):(\d\d)$/);
        const at = m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 6, +m[5]) : NaN;
        if (!(at > Date.now() + 30000) || +m[2] > 12 || +m[3] > 31 || +m[4] > 23 || +m[5] > 59) return ctx.reply('ভবিষ্যতের সঠিক সময় দিন: YYYY-MM-DD HH:mm');
        const spec = specOf(flow);
        db.premium.schedules.push({ id: `${Date.now()}_${ctx.from.id}`, chatId: String(flow.dest), text: spec.parts.find(p => p.text)?.text || '(মিডিয়া পোস্ট)', spec, at, nextAt: at, createdBy: String(ctx.from.id), status: 'pending', attempts: 0 });
        pending.delete(k); await persist();
        return ctx.reply('⏰ শিডিউল সেভ হয়েছে। দেখতে বা মুছতে /schedule দিন।');
      }
      return ctx.reply('উপরের বাটন থেকে বেছে নিন, অথবা /cancel দিন।');
    });
  }

  // ---------- runtime hooks ----------
  const autoDelete = (api, chatId, ids, seconds) => {
    if (!seconds) return;
    setTimeout(() => ids.forEach(id => api.deleteMessage(chatId, id).catch(noop)), seconds * 1000).unref?.();
  };
  const reasonCat = r => r === 'keyword' ? 'keyword' : ['link', 'suspicious_link'].includes(r) ? 'link' : r === 'profanity' || r === 'custom_filter' ? 'profanity' : ['flood', 'repeated_message'].includes(r) ? 'spam' : null;
  async function notice(ctx, reason) {
    const cat = reasonCat(reason);
    if (!cat) return false;
    const c = conf(ctx.chat.id);
    let spec = c.notices[cat] || db.x.global.notices?.[cat];
    if (!spec) { // বটের নিজের ডিফল্ট নোটিশ: গ্রুপের ভাষায় (অনুবাদ নিজে নিজে)
      let txt = DEFAULT_NOTICE[cat];
      if (deps.translateFor) { try { txt = await deps.translateFor(ctx.chat.id, txt); } catch (e) { /* বাংলাই যাবে */ } }
      spec = { parts: [{ type: 'text', text: txt, entities: [] }], buttons: [] };
    }
    const hasUser = spec.parts.some(p => [...String(p.text || '').matchAll(PH_RE())].some(m => phKey(m[1]) !== 'group'));
    if (!hasUser && spec.parts[0].type !== 'sticker') { // নাম না লিখলেও শুরুতে মেনশন থাকবে
      const [first, ...rest] = spec.parts, prefix = '{mention} ';
      spec = { ...spec, parts: [{ ...first, text: prefix + (first.text || ''), entities: (first.entities || []).map(e => ({ ...e, offset: e.offset + prefix.length })) }, ...rest] };
    }
    const ids = await sendSpec(ctx.api, ctx.chat.id, spec, { vars: { users: [ctx.from], chat: ctx.chat } });
    autoDelete(ctx.api, ctx.chat.id, ids, c.noticeDel);
    return true;
  }
  // কোনো ডিলিট-শব্দ (এই গ্রুপের বা সব-গ্রুপের) মেসেজে আছে কি না — premium.js-এর Moderation থেকে ডাকা হয়
  function keywordHit(chatId, text) {
    if (!text) return false;
    for (const s of [chatId, 'g']) {
      const words = (s === 'g' ? db.x.global : db.x.groups[String(s)] || {}).delWords;
      if (Array.isArray(words) && words.some(w => ruleScore({ trigger: w.trigger, mode: 'contains' }, text) > 0)) return true;
    }
    return false;
  }
  async function tryRule(ctx, text) {
    if (!text) return false;
    const scopes = isGroup(ctx) ? [ctx.chat.id, 'g'] : ['g'];
    for (const s of scopes) {
      let best = null, score = 0;
      for (const r of conf(s).rules) { const n = ruleScore(r, text); if (n > score) { best = r; score = n; } }
      if (best) {
        await sendSpec(ctx.api, ctx.chat.id, best.spec, { vars: { users: [ctx.from], chat: ctx.chat }, replyTo: ctx.msg.message_id });
        return true;
      }
    }
    return false;
  }
  async function greet(ctx, kind, users) {
    const e = wc.effective(db, ctx.chat.id, kind);
    if (!e.spec && kind !== 'welcome') return false; // বিদায়: কিছু সেট না থাকলে চুপ
    if (!e.on) return true;
    if (kind === 'welcome' && !extra.globalEnabled('welcome')) return true; // Bot Creator সবার জন্য বন্ধ রাখলে
    const spec = await greetSpec(ctx.chat.id, kind);
    if (!spec) return false;
    const ids = await sendSpec(ctx.api, ctx.chat.id, spec, { vars: { users, chat: ctx.chat } });
    autoDelete(ctx.api, ctx.chat.id, ids, e.del);
    return true;
  }

  return { PH_GUIDE, install, notice, tryRule, greet, greetView, previewGreet, chatAll, openMenu, keywordHit, askContent, preview, specOf, purposes };
};
Object.assign(module.exports, { render, capture, sendSpec, parseButtons, ruleScore, smartReaction });
