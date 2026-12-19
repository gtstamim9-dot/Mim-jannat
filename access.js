'use strict';
// v2.7 — অ্যাক্সেস ও মনিটাইজেশন মডিউল (শুধু নতুন কোড; পুরোনো ফিচার/ডেটা অক্ষত):
//  • ফ্রি / পেইড (Telegram Stars) মোড — একটি অন করলে অন্যটি অফ; দাম ১–৩৫০০০ Stars, ঐচ্ছিক মেয়াদ
//  • চ্যানেল Join যাচাই: ইনবক্সে ও গ্রুপ-ম্যানেজমেন্টে; গ্রুপের সাধারণ সদস্য সবকিছু ফ্রি ও Join ছাড়া
//  • VIP (ফ্রি পাস), Bot Admin (Creator-এর মতো অ্যাক্সেস), পেমেন্ট ইতিহাস ও Refund
//  • ইউজারের ভাষা, গ্রুপের এক/একাধিক ভাষা, /start ওয়েলকাম (ছবি + লেখা + বাটন) এডিটর
const { InlineKeyboard } = require('grammy');
const { LANGS, LANG_CODES, DEFAULT_LANG, t, isLang } = require('./i18n');
const { sendSpec } = require('./studio');
const { nameOf: aiLangName } = require('./ailang');

const MAX_STARS = 35000;
const MAX_GROUP_LANGS = 3;
const MAX_TRIAL_DAYS = 365;
const DAY = 24 * 3600 * 1000;
const DAY_STEPS = [0, 7, 30, 90, 365]; // 0 = আজীবন
const ANON_ADMIN_BOT_ID = '1087968824';
const noop = () => {};

// ইনবক্সে যেসব কমান্ড সবার জন্য খোলা (বাকি সব কমান্ডে Join/পেমেন্ট লাগে)। Owner-only কমান্ডের উত্তর নিজ নিজ হ্যান্ডলার দেয়।
const OPEN_PRIVATE_COMMANDS = new Set(['start', 'help', 'id', 'privacy', 'forget', 'lang', 'language', 'plan', 'myplan', 'pay', 'cancel', 'setup',
  'admin', 'all', 'channels', 'backup', 'health', 'access', 'startmsg', 'welcomestart', 'refund', 'stickers']);
// গ্রুপে শুধু এই "ম্যানেজমেন্ট টুল" কমান্ডে অ্যাক্সেস যাচাই হয়; সাধারণ সদস্যের কথা/কমান্ড সবসময় ফ্রি।
const GROUP_PREMIUM_COMMANDS = new Set(['set', 'menu', 'welcome', 'list', 'del', 'settings', 'panel', 'premium', 'schedule', 'template', 'pmsg', 'send', 'baton']);
const OPEN_CALLBACK_RE = /^(fj:|acc:|lang:|st:|gl:|ac:|help:|adm:|x:cancel|welcome:)/;
// শুধু Bot Creator (Bot Admin নয়) যেসব কাজ করতে পারেন: টাকা-পয়সা ও অ্যাডমিন নিয়ন্ত্রণ।
const OWNER_ONLY_ACTS = new Set(['mode', 'mp', 'mk', 'price', 'days', 'aifree', 'ainj', 'adm', 'admadd', 'admdel', 'admfull', 'rf', 'rfy', 'test', 'trial', 'tdays']);

// ---------- pure helpers (টেস্টযোগ্য) ----------
function normalize(db) {
  const a = db.access = db.access && typeof db.access === 'object' && !Array.isArray(db.access) ? db.access : {};
  if (a.mode !== 'paid') a.mode = 'free';
  a.stars = Number.isInteger(a.stars) && a.stars >= 0 ? Math.min(a.stars, MAX_STARS) : 0;
  a.days = DAY_STEPS.includes(a.days) ? a.days : 0;
  if (typeof a.aiFree !== 'boolean') a.aiFree = true;
  if (typeof a.aiNeedsJoin !== 'boolean') a.aiNeedsJoin = true;
  if (typeof a.adminFull !== 'boolean') a.adminFull = false; // v2.8: Bot Admin ডিফল্টে সীমিত
  for (const k of ['admins', 'vip', 'vipNames', 'paid', 'userLang', 'welcomed', 'groupLangs', 'trialStart', 'aiLang']) if (!a[k] || typeof a[k] !== 'object' || Array.isArray(a[k])) a[k] = {};
  // v2.9: নতুন ইউজারের ফ্রি ট্রায়াল (শুধু পেইড মোডে কাজ করে; ডিফল্ট বন্ধ — আগের আচরণ বদলায় না)
  a.trial = { on: false, days: 3, ...(a.trial && typeof a.trial === 'object' && !Array.isArray(a.trial) ? a.trial : {}) };
  a.trial.on = a.trial.on === true;
  if (!Number.isInteger(a.trial.days) || a.trial.days < 1 || a.trial.days > MAX_TRIAL_DAYS) a.trial.days = 3;
  if (!Array.isArray(a.payments)) a.payments = [];
  a.revenue = { stars: 0, count: 0, refundedStars: 0, refundedCount: 0, ...(a.revenue && typeof a.revenue === 'object' ? a.revenue : {}) };
  if (!Number.isInteger(a.seq)) a.seq = 0;
  a.startMsg = { on: true, spec: null, ...(a.startMsg && typeof a.startMsg === 'object' ? a.startMsg : {}) };
  return a;
}
// পেইড মোড তখনই কার্যকর যখন দাম সেট করা আছে।
const effectiveMode = a => (a.mode === 'paid' && a.stars > 0 ? 'paid' : 'free');
const paidValid = (rec, now = Date.now()) => Boolean(rec && !rec.refunded && (!rec.until || rec.until > now));
function decide(o) {
  if (o.kind === 'open' || o.staff) return 'ok';
  const needJoin = o.fjActive && (o.kind === 'ai' ? o.aiNeedsJoin : true);
  const needPay = o.mode === 'paid' && !(o.kind === 'ai' && o.aiFree);
  if (needJoin && !o.joined) return 'need_join';
  if (needPay && !o.vip && !o.paid && !o.trial) return 'need_pay';
  return 'ok';
}
const DIGITS = { '০': 0, '১': 1, '২': 2, '৩': 3, '৪': 4, '৫': 5, '৬': 6, '৭': 7, '৮': 8, '৯': 9, '٠': 0, '١': 1, '٢': 2, '٣': 3, '٤': 4, '٥': 5, '٦': 6, '٧': 7, '٨': 8, '٩': 9, '۰': 0, '۱': 1, '۲': 2, '۳': 3, '۴': 4, '۵': 5, '۶': 6, '۷': 7, '۸': 8, '۹': 9 };
function parseStars(input) {
  const s = String(input == null ? '' : input).replace(/[০-৯٠-٩۰-۹]/g, ch => String(DIGITS[ch])).replace(/[\s,،_]/g, '');
  if (!/^\d{1,6}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MAX_STARS ? n : null;
}
function parseDays(input) {
  const s = String(input == null ? '' : input).replace(/[০-৯٠-٩۰-۹]/g, ch => String(DIGITS[ch])).replace(/[\s,،_]/g, '');
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MAX_TRIAL_DAYS ? n : null;
}
function languageDirective({ scope, lang, langs, mode }) {
  if (scope === 'private') {
    if (!lang || !isLang(lang)) return '';
    return `ভাষার নির্দেশ: এই ব্যবহারকারীর পছন্দের ভাষা ${LANGS[lang].ai}। তোমার সব কথাবার্তা সবসময় সেই ভাষাতেই হবে — ব্যবহারকারী অন্য ভাষায় লিখলেও। শুধু ব্যবহারকারী স্পষ্টভাবে "এখন থেকে এই ভাষায় কথা বলো" বললে (সেই নির্দেশ আলাদাভাবে দেওয়া থাকলে) তখনই ভাষা বদলাবে। তোমার স্বভাব ও ব্যক্তিত্ব আগের মতোই থাকবে।`;
  }
  const list = (Array.isArray(langs) ? langs : []).filter(isLang);
  if (!list.length) return '';
  const names = list.map(c => LANGS[c].ai);
  if (list.length === 1) return `ভাষার নির্দেশ (সর্বোচ্চ অগ্রাধিকার): এই গ্রুপে সবসময় শুধু ${names[0]} ভাষায় উত্তর দেবে — ব্যবহারকারী অন্য ভাষায় লিখলেও। তোমার স্বভাব ও ব্যক্তিত্ব আগের মতোই থাকবে।`;
  if (mode === 'match') return `ভাষার নির্দেশ (সর্বোচ্চ অগ্রাধিকার): ব্যবহারকারী যে ভাষায় লিখেছে তা যদি [${names.join(', ')}]-এর একটি হয় তবে সেই ভাষায় উত্তর দেবে, নইলে ${names[0]} ভাষায়।`;
  return `ভাষার নির্দেশ (সর্বোচ্চ অগ্রাধিকার): প্রতিটি উত্তর নিচের সব ভাষায় লিখবে — প্রতিটি ভাষার জন্য আলাদা ছোট অনুচ্ছেদ, এই ক্রমে: ${names.join(' → ')}। সব অনুচ্ছেদে একই কথা সংক্ষেপে থাকবে।`;
}
const fmtDate = ms => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka' });
const onoff = v => (v ? 'ON ✅' : 'OFF ⛔');
const short = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

module.exports = function createAccess(deps) {
  const { bot, db, saveDb, pending, keyOf, isPrivate, isGroup, permissions, extra, studio, getBotInfo } = deps;
  const A = () => normalize(db); // db.access সবসময় নতুন করে পড়া হয় (Backup থেকে Restore হলেও ঠিক থাকে)
  A();
  const persist = () => saveDb().then(() => true, e => { console.error('[access] save failed:', e.message); return false; });
  const isStaff = id => id != null && permissions.isStaffId(id);
  const isStrictOwner = id => id != null && permissions.isOwnerId(id);
  const isExempt = id => id != null && (permissions.isStaffId(id) || permissions.isLimitedAdminId(id)); // Join/payment থেকে ছাড়: Creator + Bot Admin (সীমিত বা পূর্ণ)
  const fjActive = () => Boolean(db.forceJoin && db.forceJoin.enabled && db.forceJoin.channels.length);
  const hasLang = id => Boolean(A().userLang[String(id)]);
  const userLang = id => { const l = A().userLang[String(id)]; return isLang(l) ? l : DEFAULT_LANG; };
  const botUser = () => { const b = getBotInfo(); return b ? b.username : ''; };
  const botLink = payload => `https://t.me/${botUser()}${payload ? `?start=${payload}` : ''}`;
  const labelOf = u => [u && u.first_name, u && u.last_name].filter(Boolean).join(' ') || (u && u.name) || String(u && u.id || '');

  // ---------- VIP / Paid ----------
  function isVip(user) {
    const a = A(), id = String(user.id);
    if (a.vip[id]) return true;
    const un = String(user.username || '').toLowerCase();
    if (un && a.vipNames[un]) { // @username দিয়ে দেওয়া VIP — ব্যবহারকারী প্রথম এলে numeric ID-তে বদলে যায়
      a.vip[id] = { at: Date.now(), name: labelOf(user), username: un, by: a.vipNames[un].by };
      delete a.vipNames[un]; persist();
      return true;
    }
    return false;
  }
  const hasPaid = id => paidValid(A().paid[String(id)]);
  // v2.9: নতুন ইউজারের ফ্রি ট্রায়াল — শুধু পেইড মোডে ও ট্রায়াল ON থাকলে। শুরুর সময় = ইউজারের প্রথম আসার সময়।
  function trialStartOf(uid) {
    const a = A(), id = String(uid);
    if (a.trialStart[id]) return a.trialStart[id];
    const rec = db.users && db.users[id];
    const start = rec && Number.isFinite(rec.firstSeen) ? rec.firstSeen : Date.now();
    a.trialStart[id] = start; persist();
    return start;
  }
  function trialLeftMs(uid) {
    const a = A();
    if (effectiveMode(a) !== 'paid' || !a.trial.on) return 0;
    return Math.max(0, trialStartOf(uid) + a.trial.days * DAY - Date.now());
  }
  const trialDaysLeft = uid => { const ms = trialLeftMs(uid); return ms > 0 ? Math.ceil(ms / DAY) : 0; };
  const untilText = (lang, rec) => (rec && rec.until ? fmtDate(rec.until) : t(lang, 'until_life'));
  const validityText = (lang, days) => (days ? t(lang, 'validity_days', { days }) : t(lang, 'validity_life'));

  // ---------- classification of every update ----------
  function commandTarget(text) {
    const m = /^\/([A-Za-z0-9_]+)(?:@([A-Za-z0-9_]+))?(?:\s|$)/.exec(text || '');
    return m ? { cmd: m[1].toLowerCase(), bot: m[2] ? m[2].toLowerCase() : null } : null;
  }
  function classify(ctx) {
    if (ctx.callbackQuery) return OPEN_CALLBACK_RE.test(String(ctx.callbackQuery.data || '')) ? 'open' : 'premium';
    const m = ctx.message;
    if (!m) return 'open';
    if (m.new_chat_members || m.left_chat_member || m.successful_payment) return 'open';
    const text = m.text || m.caption || '';
    const c = commandTarget(text);
    const bi = getBotInfo();
    const forMe = c && (!c.bot || (bi && c.bot === bi.username.toLowerCase()));
    if (isPrivate(ctx)) {
      if (c) return OPEN_PRIVATE_COMMANDS.has(c.cmd) ? 'open' : 'premium';
      return pending.get(keyOf(ctx)) ? 'premium' : 'ai';
    }
    if (isGroup(ctx)) {
      if (forMe) return GROUP_PREMIUM_COMMANDS.has(c.cmd) ? 'premium' : 'open';
      if (c) return 'open';
      return pending.get(keyOf(ctx)) ? 'premium' : 'open'; // গ্রুপের সাধারণ সদস্য: সব ফ্রি, Join ছাড়াই
    }
    return 'open';
  }
  async function evaluate(ctx, kind) {
    const a = A(), u = ctx.from;
    const staff = isExempt(u.id);
    if (kind === 'open' || staff) return { decision: 'ok', staff };
    const vip = isVip(u), paid = hasPaid(u.id);
    const trial = !vip && !paid && trialLeftMs(u.id) > 0;
    let res = null, joined = true;
    const active = fjActive();
    if (active && (kind !== 'ai' || a.aiNeedsJoin)) { res = await extra.checkMembership(ctx.api, u.id); joined = res.ok; }
    const decision = decide({ kind, mode: effectiveMode(a), aiFree: a.aiFree, aiNeedsJoin: a.aiNeedsJoin, fjActive: active, staff, vip, paid, trial, joined });
    return { decision, res, vip, paid, trial, staff };
  }

  // ---------- prompts ----------
  function joinCard(lang, res) {
    const list = res && (res.missing.length ? res.missing : (res.errors.length ? res.errors : db.forceJoin.channels)) || db.forceJoin.channels;
    const lines = [t(lang, 'join_title')];
    if (res && res.missing.length) lines.push('', t(lang, 'join_missing'), ...res.missing.map(c => `• ${c.title}`));
    if (res && res.errors.length) lines.push('', t(lang, 'join_error'), ...res.errors.map(c => `• ${c.title}`));
    lines.push('', t(lang, 'join_after'));
    const kb = new InlineKeyboard();
    for (const ch of list) if (ch.link) kb.url(`📢 ${ch.title}`.slice(0, 60), ch.link).row();
    kb.text(t(lang, 'btn_verify'), 'fj:verify');
    return { text: lines.join('\n'), kb };
  }
  function payCard(lang) {
    const a = A();
    let text = t(lang, 'pay_title', { stars: a.stars, validity: validityText(lang, a.days) });
    if (a.aiFree) text += '\n\n' + t(lang, 'pay_ai_free');
    return { text, kb: new InlineKeyboard().text(t(lang, 'pay_btn', { stars: a.stars }), 'acc:pay') };
  }
  const throttle = new Map();
  const throttled = (key, ms) => { const now = Date.now(); if (now - (throttle.get(key) || 0) < ms) return true; throttle.set(key, now); if (throttle.size > 5000) for (const [k, v] of throttle) if (now - v > 600000) throttle.delete(k); return false; };

  async function deny(ctx, ev) {
    const lang = userLang(ctx.from.id), a = A();
    const needJoin = ev.decision === 'need_join';
    if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery({ text: (needJoin ? t(lang, 'join_fail_alert') : t(lang, 'plan_unpaid', { stars: a.stars })).slice(0, 190), show_alert: true }).catch(noop);
      if (!isPrivate(ctx) || throttled(`p:${ctx.from.id}`, 8000)) return;
    } else if (isPrivate(ctx) && throttled(`p:${ctx.from.id}`, 5000)) return;
    const card = needJoin ? joinCard(lang, ev.res) : payCard(lang);
    if (isPrivate(ctx)) return ctx.reply(card.text, { reply_markup: card.kb }).catch(e => console.error('[access] prompt failed:', e.message));
    // গ্রুপে ম্যানেজমেন্ট কমান্ড: গ্রুপে ছোট নোটিশ + ইনবক্সের লিংক (Join বাটন সহ)
    if (throttled(`g:${ctx.chat.id}:${ctx.from.id}`, 30000)) return;
    const kb = needJoin ? card.kb : new InlineKeyboard();
    kb.row().url(t(lang, 'btn_open_bot'), botLink('access'));
    const text = needJoin ? card.text + '\n\n' + t(lang, 'group_locked') : t(lang, 'group_locked');
    return ctx.reply(text, { reply_markup: kb, reply_parameters: { message_id: ctx.msg.message_id, allow_sending_without_reply: true } }).catch(e => console.error('[access] group prompt failed:', e.message));
  }
  async function gate(ctx, next) {
    const from = ctx.from;
    if (!from || from.is_bot || isExempt(from.id)) return next();
    if (String(from.id) === ANON_ADMIN_BOT_ID || ctx.msg?.sender_chat) return next();
    const kind = classify(ctx);
    if (kind === 'open') return next();
    const ev = await evaluate(ctx, kind);
    if (ev.decision === 'ok') return next();
    return deny(ctx, ev);
  }
  // features.js-এর ✅ Verify সফল হলে: পেইড মোডে বাকি থাকলে পেমেন্ট কার্ড দেখায়
  async function afterVerify(ctx) {
    if (!isPrivate(ctx) || isExempt(ctx.from.id)) return false;
    const lang = userLang(ctx.from.id);
    const ev = await evaluate(ctx, 'premium');
    const card = ev.decision === 'need_pay' ? payCard(lang) : null;
    const text = card ? `${t(lang, 'verified_pay')}\n\n${card.text}` : t(lang, 'verified_free');
    await ctx.editMessageText(text, card ? { reply_markup: card.kb } : undefined).catch(e => { if (!/not modified/i.test(String(e.description || e.message))) console.error('[access] verify edit:', e.message); });
    return true;
  }

  // ---------- language ----------
  const langKb = () => {
    const kb = new InlineKeyboard();
    LANG_CODES.forEach((c, i) => { kb.text(`${LANGS[c].flag} ${LANGS[c].name}`, `lang:set:${c}`); if (i % 2 === 1) kb.row(); });
    return kb;
  };
  const askLanguage = ctx => ctx.reply(t(userLang(ctx.from.id), 'lang_pick'), { reply_markup: langKb() });
  function groupLangView(chatId, lang) {
    const g = A().groupLangs[String(chatId)] || { langs: [], mode: 'both' };
    const kb = new InlineKeyboard();
    LANG_CODES.forEach((c, i) => { kb.text(`${g.langs.includes(c) ? '✅' : '⬜'} ${LANGS[c].flag} ${LANGS[c].name}`, `gl:t:${chatId}:${c}`); if (i % 2 === 1) kb.row(); });
    kb.row();
    if (g.langs.length > 1) kb.text(g.mode === 'match' ? t(lang, 'group_lang_mode_match') : t(lang, 'group_lang_mode_both'), `gl:m:${chatId}`).row();
    kb.text(t(lang, 'btn_done'), `gl:d:${chatId}`);
    const title = (db.groups[String(chatId)] || {}).title || String(chatId);
    return { text: `${t(lang, 'group_lang_title', { group: title })}\n\n${g.langs.length ? g.langs.map(c => `${LANGS[c].flag} ${LANGS[c].name}`).join(' • ') : t(lang, 'group_lang_none')}`, kb };
  }
  async function canManage(ctx, chatId) {
    const r = await permissions.canManageChat(ctx, chatId);
    return Boolean(r && r.allowed && r.verified);
  }
  function languageDirectiveFor(ctx, convKey) {
    const a = A();
    // v3.0: ব্যবহারকারী নিজে বলেছে "এই ভাষায় কথা বলো" — শুধু AI-র কথার ভাষা বদলায়, বাকি সব বটের ভাষাতেই থাকে।
    const ov = convKey && a.aiLang[convKey];
    if (ov && aiLangName(ov)) return `ভাষার নির্দেশ (সর্বোচ্চ অগ্রাধিকার): ব্যবহারকারী নিজে অনুরোধ করেছেন যেন তুমি এখন থেকে তাঁর সঙ্গে শুধু ${aiLangName(ov)} ভাষায় কথা বলো। এই ব্যবহারকারীর সঙ্গে সব উত্তর ওই ভাষাতেই দেবে (আগের ভাষা-নির্দেশ এর জন্য প্রযোজ্য নয়)। তোমার স্বভাব ও ব্যক্তিত্ব আগের মতোই মিষ্টি থাকবে।`;
    if (isGroup(ctx)) { const g = a.groupLangs[String(ctx.chat.id)]; return g ? languageDirective({ scope: 'group', langs: g.langs, mode: g.mode }) : ''; }
    return languageDirective({ scope: 'private', lang: a.userLang[String(ctx.from.id)] });
  }
  // গ্রুপে বাংলা ডিফল্ট শুভেচ্ছা-উত্তর (Hi/সালাম...) তখনই চলবে যখন গ্রুপের ভাষায় বাংলা আছে বা কোনো ভাষা সেট করা নেই।
  const groupLangList = chatId => { const g = A().groupLangs[String(chatId)]; return g && Array.isArray(g.langs) ? g.langs.slice() : []; };
  const groupAllowsBengaliDefaults = chatId => { const g = A().groupLangs[String(chatId)]; return !g || !g.langs.length || g.langs.includes('bn'); };

  // ---------- /start ওয়েলকাম ----------
  const defaultSpec = lang => ({ parts: [{ type: 'text', text: `${t(lang, 'welcome_title')}\n\n${t(lang, 'welcome_body')}`, entities: [], messageId: 0 }], buttons: [] });
  const navButtons = lang => [[{ label: t(lang, 'btn_help'), cb: 'st:help' }, { label: t(lang, 'btn_lang'), cb: 'lang:open' }], [{ label: t(lang, 'btn_plan'), cb: 'acc:plan' }]];
  function welcomeSpec(lang) {
    const sm = A().startMsg;
    const base = sm.on !== false && sm.spec && Array.isArray(sm.spec.parts) && sm.spec.parts.length ? sm.spec : defaultSpec(lang);
    return { parts: base.parts, buttons: [...(base.buttons || []), ...navButtons(lang)] };
  }
  async function sendStartWelcome(ctx, to = ctx.chat.id) {
    const lang = userLang(ctx.from.id);
    const vars = { users: [ctx.from], chat: { title: deps.botName || 'MIM JANNAT' } };
    try { await sendSpec(ctx.api, to, welcomeSpec(lang), { vars }); }
    catch (e) { // মালিকের সেট করা মেসেজে সমস্যা হলে ডিফল্ট ওয়েলকাম যাবে — ইউজার যেন খালি হাতে না ফেরে
      console.error('[access] custom welcome failed, using default:', e.message);
      await sendSpec(ctx.api, to, { parts: defaultSpec(lang).parts, buttons: navButtons(lang) }, { vars });
    }
  }
  async function sendStatusCard(ctx) {
    const lang = userLang(ctx.from.id);
    const ev = await evaluate(ctx, 'premium');
    if (ev.decision === 'ok') return;
    const card = ev.decision === 'need_join' ? joinCard(lang, ev.res) : payCard(lang);
    await ctx.reply(card.text, { reply_markup: card.kb }).catch(noop);
  }
  async function startCommand(ctx) {
    if (!isPrivate(ctx)) return ctx.reply('আমাকে ব্যক্তিগত চ্যাটে /start দিন। 🌸');
    const id = ctx.from.id;
    if (isExempt(id)) {
      const kb = new InlineKeyboard().text('🛡 Master Panel', 'adm:home').text('💎 Access Panel', 'ac:home').row()
        .text('🏠 Start মেসেজ', 'ac:sm').text('👁 ইউজার-ভিউ Preview', 'ac:smp').row().text('📚 Help', 'help:home').text('👑 Premium', 'help:premium');
      return ctx.reply(`আসসালামু আলাইকুম, ${isStrictOwner(id) ? 'Bot Creator' : 'Bot Admin'}! 🌸\nMIM JANNAT চালু আছে। 👑 GTS Tarek\nনিচের বাটন থেকে প্যানেল খুলুন। 🤍`, { reply_markup: kb });
    }
    if (!hasLang(id)) return askLanguage(ctx); // শুরুতেই ভাষা সেট
    await sendStartWelcome(ctx);
    if (String(ctx.match || '').trim() === 'pay') return payCommand(ctx);
    return sendStatusCard(ctx);
  }

  // ---------- payment ----------
  async function sendInvoice(ctx, chatId = ctx.chat.id, force = false) {
    const a = A(), lang = userLang(ctx.from.id), uid = ctx.from.id;
    if (!force && effectiveMode(a) !== 'paid') return ctx.reply(t(lang, 'pay_not_needed'));
    if (isExempt(uid) && !isStrictOwner(uid)) return ctx.reply(t(lang, 'already_ok'));
    if (!isStrictOwner(uid) && (isVip(ctx.from) || hasPaid(uid))) return ctx.reply(t(lang, 'already_ok'));
    try {
      await ctx.api.raw.sendInvoice({
        chat_id: chatId, title: t(lang, 'pay_invoice_title').slice(0, 32), description: t(lang, 'pay_invoice_desc', { validity: validityText(lang, a.days) }).slice(0, 250),
        payload: `acc:${uid}:${a.stars}:${a.days}`, currency: 'XTR', prices: [{ label: t(lang, 'pay_invoice_title').slice(0, 32), amount: a.stars }]
      });
    } catch (e) {
      console.error('[access] sendInvoice failed:', e.description || e.message);
      await ctx.reply(t(lang, 'pay_failed')).catch(noop);
      extra.notifyOwner && extra.notifyOwner(`⚠️ Stars ইনভয়েস পাঠানো যায়নি (দাম: ⭐ ${a.stars}): ${String(e.description || e.message).slice(0, 200)}\nদাম কমিয়ে দেখুন বা /access থেকে 🧪 টেস্ট করুন।`, 'invoice-fail', 30 * 60 * 1000);
    }
  }
  async function payCommand(ctx) {
    if (!isPrivate(ctx)) return ctx.reply(t(userLang(ctx.from.id), 'group_locked'), { reply_markup: new InlineKeyboard().url(t(userLang(ctx.from.id), 'btn_open_bot'), botLink('pay')) });
    const lang = userLang(ctx.from.id), a = A();
    if (effectiveMode(a) !== 'paid') return ctx.reply(t(lang, 'pay_not_needed'));
    const card = payCard(lang);
    return ctx.reply(card.text, { reply_markup: card.kb });
  }
  async function onPreCheckout(ctx) {
    const q = ctx.preCheckoutQuery, a = A(), lang = userLang(q.from.id);
    const m = /^acc:(\d+):(\d+):(\d+)$/.exec(q.invoice_payload || '');
    let error = null;
    if (!m || q.currency !== 'XTR' || String(q.from.id) !== m[1]) error = t(lang, 'pay_retry');
    else if (effectiveMode(a) !== 'paid' || Number(m[2]) !== a.stars || q.total_amount !== a.stars) error = t(lang, 'pay_retry');
    await ctx.api.raw.answerPreCheckoutQuery(error ? { pre_checkout_query_id: q.id, ok: false, error_message: error } : { pre_checkout_query_id: q.id, ok: true })
      .catch(e => console.error('[access] answerPreCheckoutQuery failed:', e.message));
  }
  async function onPaid(ctx, next) {
    const p = ctx.message.successful_payment;
    const m = /^acc:(\d+):(\d+):(\d+)$/.exec(p.invoice_payload || '');
    if (!m || p.currency !== 'XTR') return next();
    const a = A(), uid = String(ctx.from.id), lang = userLang(uid), now = Date.now();
    if (a.payments.some(x => x.chargeId === p.telegram_payment_charge_id)) return; // একই পেমেন্ট দুইবার নয়
    const days = Number(m[3]), stars = p.total_amount;
    const prev = a.paid[uid];
    const base = prev && !prev.refunded && prev.until && prev.until > now ? prev.until : now; // মেয়াদ থাকতে আবার দিলে বাড়ে
    a.paid[uid] = { at: now, until: days ? base + days * DAY : 0, stars, chargeId: p.telegram_payment_charge_id, count: ((prev && prev.count) || 0) + 1 };
    a.seq += 1;
    a.payments.push({ n: a.seq, chargeId: p.telegram_payment_charge_id, userId: uid, name: labelOf(ctx.from), username: ctx.from.username || '', stars, days, at: now, refunded: false });
    if (a.payments.length > 1500) a.payments = a.payments.slice(-1500);
    a.revenue.stars += stars; a.revenue.count += 1;
    let saved = await persist();
    if (!saved) saved = await persist();
    if (!saved) console.error('[access] CRITICAL: payment could not be saved:', uid, p.telegram_payment_charge_id);
    await ctx.reply(t(lang, 'pay_ok', { until: untilText(lang, a.paid[uid]) })).catch(noop);
    await extra.notifyOwner(`💰 নতুন পেমেন্ট: ⭐ ${stars}\n👤 ${labelOf(ctx.from)}${ctx.from.username ? ' @' + ctx.from.username : ''} (${uid})\nমোট আয়: ⭐ ${a.revenue.stars} (${a.revenue.count}টি)${saved ? '' : '\n⚠️ ডেটা ফাইলে সংরক্ষণ করা যায়নি — Render Logs দেখুন।'}`, `pay:${p.telegram_payment_charge_id}`, 0);
  }
  async function refundPayment(ctx, rec) {
    const a = A();
    try { await ctx.api.raw.refundStarPayment({ user_id: Number(rec.userId), telegram_payment_charge_id: rec.chargeId }); }
    catch (e) { console.error('[access] refund failed:', e.description || e.message); return { ok: false, message: String(e.description || e.message).slice(0, 150) }; }
    rec.refunded = true; rec.refundedAt = Date.now();
    a.revenue.refundedStars += rec.stars; a.revenue.refundedCount += 1;
    const rest = a.payments.filter(x => x.userId === rec.userId && !x.refunded);
    if (a.paid[rec.userId] && (a.paid[rec.userId].chargeId === rec.chargeId || !rest.length)) delete a.paid[rec.userId];
    await persist();
    return { ok: true };
  }

  // ---------- plan ----------
  async function planText(ctx) {
    const a = A(), u = ctx.from, lang = userLang(u.id);
    const lines = [t(lang, 'plan_title'), ''];
    if (isStrictOwner(u.id)) lines.push(t(lang, 'plan_owner'));
    else if (isExempt(u.id)) lines.push(t(lang, 'plan_admin'));
    else if (isVip(u)) lines.push(t(lang, 'plan_vip'));
    else if (hasPaid(u.id)) lines.push(t(lang, 'plan_paid', { until: untilText(lang, a.paid[String(u.id)]) }));
    else {
      if (a.paid[String(u.id)] && !a.paid[String(u.id)].refunded) lines.push(t(lang, 'plan_expired'));
      const left = trialDaysLeft(u.id);
      if (left > 0) lines.push(t(lang, 'plan_trial', { days: left }));
      else lines.push(effectiveMode(a) === 'paid' ? t(lang, 'plan_unpaid', { stars: a.stars }) : t(lang, 'plan_free'));
    }
    if (fjActive() && !isExempt(u.id)) {
      const res = await extra.checkMembership(ctx.api, u.id).catch(() => null);
      if (res) lines.push(t(lang, 'plan_join', { state: res.ok ? t(lang, 'state_ok') : t(lang, 'state_missing') }));
    }
    return lines.join('\n');
  }
  async function planCommand(ctx) {
    if (!isPrivate(ctx)) return ctx.reply('/plan ইনবক্সে দিন। 🌸', { reply_markup: new InlineKeyboard().url('🤖 ইনবক্সে যান', botLink('')) });
    const lang = userLang(ctx.from.id), a = A();
    const kb = new InlineKeyboard();
    if (!isExempt(ctx.from.id) && effectiveMode(a) === 'paid' && !isVip(ctx.from) && !hasPaid(ctx.from.id)) kb.text(t(lang, 'pay_btn', { stars: a.stars }), 'acc:pay').row();
    kb.text(t(lang, 'btn_lang'), 'lang:open');
    return ctx.reply(await planText(ctx), { reply_markup: kb });
  }

  // ---------- Access Panel (/access) ----------
  function panelView() {
    const a = A(), fj = db.forceJoin, paid = effectiveMode(a) === 'paid', now = Date.now();
    const activePaid = Object.values(a.paid).filter(r => paidValid(r, now)).length;
    const text = ['💎 অ্যাক্সেস কন্ট্রোল', '',
      `মোড: ${paid ? `💎 পেইড — ⭐ ${a.stars} Stars • মেয়াদ: ${a.days ? a.days + ' দিন' : 'আজীবন'}` : '🟢 ফ্রি — সবাই ফ্রিতে ব্যবহার করতে পারে'}`,
      `🤖 AI চ্যাট ফ্রি (পেইড মোডেও): ${onoff(a.aiFree)}`,
      `🔒 AI চ্যাটেও চ্যানেল Join লাগবে: ${onoff(a.aiNeedsJoin)}`,
      `🎁 নতুন ইউজার ফ্রি ট্রায়াল (পেইড মোডে): ${a.trial.on ? `ON ✅ — ${a.trial.days} দিন` : 'OFF ⛔'}`,
      `📢 Force Join: ${onoff(fj.enabled)} (${fj.channels.length}টি চ্যানেল)${fj.channels.length ? '' : ' — /channels থেকে যোগ করুন'}`, '',
      `⭐ VIP: ${Object.keys(a.vip).length + Object.keys(a.vipNames).length} • 👮 Bot Admin: ${Object.keys(a.admins).length} • 💎 সক্রিয় পেইড ইউজার: ${activePaid}`,
      `💰 মোট আয়: ⭐ ${a.revenue.stars} (${a.revenue.count}টি) • ↩️ ফেরত: ⭐ ${a.revenue.refundedStars}`, '',
      'নিয়ম:', '• গ্রুপের সাধারণ সদস্য — সব ফিচার ফ্রি, Join/পেমেন্ট ছাড়াই।',
      '• ইনবক্স ও গ্রুপ-ম্যানেজমেন্ট (সেটিংস/প্যানেল/ওয়েলকাম ইত্যাদি) — চ্যানেল Join লাগবে; পেইড মোডে পেমেন্টও।',
      '• VIP: পেমেন্ট লাগে না (চ্যানেল Join লাগে)। Bot Admin/Creator: কিছুই লাগে না।',
      '• ফ্রি মোড চালু থাকলে সবাই আনলিমিটেড ফ্রি। পেইড মোডে 🎁 ট্রায়াল ON থাকলে নতুন ইউজার প্রথম কয়েক দিন পেমেন্ট ছাড়াই ব্যবহার করবে (চ্যানেল Join লাগবে); ট্রায়াল OFF থাকলে শুরু থেকেই পেমেন্ট।', '',
      'Stars পেমেন্ট সরাসরি বটের Stars ব্যালেন্সে জমা হয়; তোলা/ব্যবহারের নিয়ম Telegram-এর।'].join('\n');
    const kb = new InlineKeyboard();
    if (paid) kb.text('🟢 ফ্রি মোড চালু করুন', 'ac:mode:free').row().text('✏️ দাম বদলান', 'ac:mp').text(`⏳ মেয়াদ: ${a.days ? a.days + ' দিন' : 'আজীবন'}`, 'ac:days').row();
    else kb.text('💎 পেইড মোড চালু করুন', 'ac:mp').row();
    kb.text(`🎁 নতুন ইউজার ট্রায়াল: ${a.trial.on ? 'ON' : 'OFF'}`, 'ac:trial').text(`📅 ট্রায়াল: ${a.trial.days} দিন`, 'ac:tdays').row();
    kb.text(`🤖 AI ফ্রি: ${a.aiFree ? 'ON' : 'OFF'}`, 'ac:aifree').text(`🔒 AI-তে Join: ${a.aiNeedsJoin ? 'ON' : 'OFF'}`, 'ac:ainj').row()
      .text('⭐ VIP তালিকা', 'ac:vip').text('👮 Bot Admin', 'ac:adm').row()
      .text('💳 পেমেন্ট ইতিহাস', 'ac:pay:0').text('🏠 Start মেসেজ', 'ac:sm').row()
      .text('📢 Force Join চ্যানেল', 'ac:fj').text('🧪 ইনভয়েস টেস্ট', 'ac:test').row()
      .text('❌ বন্ধ', 'ac:close');
    return { text, kb };
  }
  function vipView() {
    const a = A(), ids = Object.entries(a.vip), names = Object.entries(a.vipNames);
    const lines = [...ids.map(([id, v]) => `⭐ ${short(v.name || v.username || id, 30)}${v.username ? ' @' + v.username : ''} — ${id}`), ...names.map(([n]) => `⏳ @${n} (প্রথমবার আসলে চালু হবে)`)];
    const kb = new InlineKeyboard().text('➕ VIP যোগ করুন', 'ac:vipadd').row();
    ids.slice(0, 20).forEach(([id, v]) => kb.text(`🗑 ${short(v.name || id, 22)}`, `ac:vipdel:${id}`).row());
    names.slice(0, 10).forEach(([n]) => kb.text(`🗑 @${short(n, 22)}`, `ac:vipdeln:${n.slice(0, 40)}`).row());
    kb.text('⬅️ প্যানেল', 'ac:home');
    return { text: `⭐ VIP তালিকা (${ids.length + names.length})\nVIP-কে পেমেন্ট করতে হয় না; পেইড মোডেও ফ্রি। (চ্যানেল Join এখনও লাগবে।)\n\n${lines.join('\n') || 'এখনো কেউ নেই।'}`, kb };
  }
  function adminsView() {
    const a = A(), ids = Object.entries(a.admins);
    const full = a.adminFull === true;
    const kb = new InlineKeyboard().text('➕ Bot Admin যোগ করুন', 'ac:admadd').row()
      .text(full ? '🔓 পূর্ণ ক্ষমতা: ON (বন্ধ করতে চাপুন)' : '🔒 সীমিত ক্ষমতা (পূর্ণ ক্ষমতা চালু করুন)', 'ac:admfull').row();
    ids.slice(0, 20).forEach(([id, v]) => kb.text(`🗑 ${short(v.name || id, 24)}`, `ac:admdel:${id}`).row());
    kb.text('⬅️ প্যানেল', 'ac:home');
    return { text: `👮 Bot Admin (${ids.length})\n${full ? '🔓 পূর্ণ ক্ষমতা চালু: Bot Admin Creator-এর মতো সব ফিচার ব্যবহার করতে পারেন (সব গ্রুপ, Broadcast, Ban, Master Panel...)। শুধু এগুলো পারেন না: Bot Admin যোগ/বাদ, ক্ষমতা বদল, মোড/দাম/মেয়াদ বদলানো, Refund।' : '🔒 সীমিত ক্ষমতা (ডিফল্ট): চ্যানেল Join/পেমেন্ট ছাড়াই বট ব্যবহার করেন এবং শুধু নিজের গ্রুপ পরিচালনা করেন। Creator-এর প্যানেল, Broadcast, সব-গ্রুপ কন্ট্রোল ও /access পান না। দরকার হলে নিচের বাটনে পূর্ণ ক্ষমতা চালু করুন।'}\n\n${ids.map(([id, v]) => `👮 ${short(v.name || id, 30)}${v.username ? ' @' + v.username : ''} — ${id}`).join('\n') || 'এখনো কেউ নেই।'}`, kb };
  }
  function historyView(page, owner) {
    const a = A(), PAGE = 6;
    const all = a.payments.slice().reverse();
    const pages = Math.max(1, Math.ceil(all.length / PAGE));
    page = Math.min(Math.max(0, page), pages - 1);
    const slice = all.slice(page * PAGE, page * PAGE + PAGE);
    const kb = new InlineKeyboard();
    if (owner) slice.filter(p => !p.refunded).forEach(p => kb.text(`↩️ Refund #${p.n}`, `ac:rf:${p.n}`).row());
    if (page > 0) kb.text('⬅️', `ac:pay:${page - 1}`);
    if (page < pages - 1) kb.text('➡️', `ac:pay:${page + 1}`);
    kb.row().text('⬅️ প্যানেল', 'ac:home');
    const lines = slice.map(p => `#${p.n} ${p.refunded ? '↩️' : '✅'} ⭐${p.stars} — ${short(p.name, 22)}${p.username ? ' @' + p.username : ''} (${p.userId})\n   ${fmtDate(p.at)}${p.days ? ` • ${p.days} দিন` : ' • আজীবন'}${p.refunded ? ' • ফেরত' : ''}`);
    return { text: `💳 পেমেন্ট ইতিহাস (পেজ ${page + 1}/${pages})\nমোট আয়: ⭐ ${a.revenue.stars} • ফেরত: ⭐ ${a.revenue.refundedStars}\n\n${lines.join('\n') || 'এখনো কোনো পেমেন্ট নেই।'}`, kb };
  }
  function startMsgView() {
    const sm = A().startMsg;
    const kb = new InlineKeyboard().text(sm.spec ? '✏️ বদলান' : '➕ নতুন সেট করুন', 'ac:sms').text('👁 Preview', 'ac:smp').row();
    if (sm.spec) kb.text(sm.on !== false ? '🔴 কাস্টম বন্ধ (ডিফল্ট চলবে)' : '🟢 কাস্টম চালু', 'ac:smt').row().text('♻️ ডিফল্টে ফেরান', 'ac:smr').row();
    kb.text('⬅️ প্যানেল', 'ac:home');
    return { text: ['🏠 Start (ওয়েলকাম) মেসেজ', `অবস্থা: ${sm.spec ? (sm.on !== false ? 'আপনার সেট করা মেসেজ চলছে ✅' : 'আপনার মেসেজ বন্ধ — ডিফল্ট চলছে') : 'ডিফল্ট প্রফেশনাল মেসেজ চলছে (ইউজারের ভাষায়)'}`, '',
      '✅ ছবি + লেখা + বাটন একসাথে একই মেসেজে যায়। ভিডিও/ফাইলও চলে।',
      '📚 একাধিক ছবি দিলে অ্যালবাম হয় — Telegram অ্যালবামের নিচে বাটন বসায় না, তাই বাটন নিচে আলাদা ছোট মেসেজে যাবে।',
      '🎨 আপনি যেভাবে পাঠাবেন (Bold, Italic, Quote, Emoji, লিংক) হুবহু সেভাবেই যাবে।',
      '🔘 বাটন: "বাটন যোগ" চাপলে বট ধাপে ধাপে বাটনের নাম → লিংক → কালার জিজ্ঞেস করবে।',
      '🧩 ব্যবহার করা যায়: {name} {mention} {fullname} {username}',
      '➕ বট নিজে নিচে যোগ করবে: 📚 ফিচার ও সাহায্য • 🌐 ভাষা • 💎 আমার প্ল্যান — যাতে সবাই সব ফিচার জানতে পারে।',
      '🔒 ওয়েলকামের ঠিক পরেই বট চ্যানেল Join + Verify (পেইড মোডে পেমেন্টও) ধাপটি দেখাবে।',
      '🌐 নতুন ইউজার প্রথমে ভাষা বেছে নেয়, তারপর ওয়েলকাম পায়।'].join('\n'), kb };
  }
  async function showPanel(ctx, view) {
    const v = view || panelView();
    if (ctx.callbackQuery) return ctx.editMessageText(v.text, { reply_markup: v.kb }).catch(e => { if (!/not modified/i.test(String(e.description || e.message))) return ctx.reply(v.text, { reply_markup: v.kb }); });
    return ctx.reply(v.text, { reply_markup: v.kb });
  }
  async function accessCommand(ctx) {
    if (!isStaff(ctx.from.id)) return ctx.reply('এই কমান্ড শুধু Bot Creator/Bot Admin-এর জন্য।');
    if (!isPrivate(ctx)) return ctx.reply('/access বটের ইনবক্সে দিন।');
    pending.delete(keyOf(ctx));
    return showPanel(ctx);
  }
  async function startMsgCommand(ctx) {
    if (!isStaff(ctx.from.id) || !isPrivate(ctx)) return ctx.reply('এই কমান্ড শুধু Bot Creator/Bot Admin-এর ইনবক্সে।');
    return showPanel(ctx, startMsgView());
  }
  async function refundCommand(ctx) {
    if (!isStrictOwner(ctx.from.id) || !isPrivate(ctx)) return ctx.reply('এই কমান্ড শুধু Bot Creator-এর ইনবক্সে।');
    const id = String(ctx.match || '').trim().replace(/^@/, '');
    const a = A();
    if (!/^\d{3,15}$/.test(id)) return ctx.reply('ব্যবহার: /refund <ইউজারের numeric ID>\nপেমেন্ট ইতিহাস দেখতে /access → 💳');
    const rec = a.payments.slice().reverse().find(p => p.userId === id && !p.refunded);
    if (!rec) return ctx.reply('এই ইউজারের কোনো ফেরতযোগ্য পেমেন্ট পাওয়া যায়নি।');
    const r = await refundPayment(ctx, rec);
    return ctx.reply(r.ok ? `✅ ⭐ ${rec.stars} ফেরত দেওয়া হয়েছে এবং ইউজারের পেইড অ্যাক্সেস বাতিল।` : `❌ ফেরত দেওয়া যায়নি: ${r.message}`);
  }
  const resolveKnownUser = input => {
    const s = String(input || '').trim();
    if (/^\d{3,15}$/.test(s)) return { id: s, known: db.users && db.users[s] };
    const un = s.replace(/^@/, '').toLowerCase();
    if (/^[a-z0-9_]{4,32}$/.test(un)) {
      const hit = Object.entries(db.users || {}).find(([, u]) => (u.username || '').toLowerCase() === un);
      return hit ? { id: hit[0], known: hit[1] } : { id: null, username: un };
    }
    return null;
  };

  // ---------- install ----------
  function install() {
    bot.command('start', startCommand);
    bot.command(['lang', 'language'], async ctx => {
      if (isGroup(ctx)) {
        if (!await canManage(ctx, ctx.chat.id)) return ctx.reply(t(userLang(ctx.from.id), 'group_lang_denied'));
        const v = groupLangView(ctx.chat.id, userLang(ctx.from.id));
        return ctx.reply(v.text, { reply_markup: v.kb });
      }
      if (!isPrivate(ctx)) return;
      return askLanguage(ctx);
    });
    bot.command(['plan', 'myplan'], planCommand);
    bot.command('pay', payCommand);
    bot.command('access', accessCommand);
    bot.command(['startmsg', 'welcomestart'], startMsgCommand);
    bot.command('refund', refundCommand);

    bot.callbackQuery(/^lang:(open|set)(?::(\w+))?$/, async ctx => {
      const id = ctx.from.id;
      if (ctx.match[1] === 'open') { await ctx.answerCallbackQuery().catch(noop); return askLanguage(ctx); }
      const code = ctx.match[2];
      if (!isLang(code)) return ctx.answerCallbackQuery({ text: '?', show_alert: true });
      const a = A(), first = !a.welcomed[String(id)];
      a.userLang[String(id)] = code;
      delete a.aiLang[`private:${id}`]; // নতুন করে ভাষা বাছলে AI-র আলাদা ভাষা-অনুরোধ মুছে যায়
      if (first && !isExempt(id)) a.welcomed[String(id)] = Date.now();
      await persist();
      await ctx.answerCallbackQuery({ text: t(code, 'lang_saved', { lang: LANGS[code].name }).slice(0, 190) }).catch(noop);
      await ctx.editMessageText(t(code, 'lang_saved', { lang: `${LANGS[code].flag} ${LANGS[code].name}` })).catch(noop);
      if (deps.applyMenu && isPrivate(ctx) && !isStrictOwner(id)) deps.applyMenu(id, code).catch(e => console.error('[access] command menu:', e.message));
      if (first && isPrivate(ctx) && !isExempt(id)) { await sendStartWelcome(ctx); await sendStatusCard(ctx); }
    });
    bot.callbackQuery('st:help', async ctx => { await ctx.answerCallbackQuery().catch(noop); return deps.openHelp ? deps.openHelp(ctx) : undefined; });
    bot.callbackQuery(/^acc:(pay|plan)$/, async ctx => {
      await ctx.answerCallbackQuery().catch(noop);
      if (ctx.match[1] === 'plan') return planCommand(ctx);
      if (!isPrivate(ctx)) return;
      return sendInvoice(ctx);
    });

    // গ্রুপের ভাষা
    bot.callbackQuery(/^gl:([otmd]):(-?\d+)(?::(\w+))?$/, async ctx => {
      const [, act, chatIdStr, code] = ctx.match, chatId = Number(chatIdStr), lang = userLang(ctx.from.id);
      if (!await canManage(ctx, chatId)) return ctx.answerCallbackQuery({ text: t(lang, 'group_lang_denied'), show_alert: true });
      const a = A(), key = String(chatId);
      const g = a.groupLangs[key] = a.groupLangs[key] || { langs: [], mode: 'both' };
      if (act === 'd') { await ctx.answerCallbackQuery().catch(noop); return ctx.deleteMessage().catch(noop); }
      if (act === 't') {
        if (!isLang(code)) return ctx.answerCallbackQuery();
        if (g.langs.includes(code)) g.langs = g.langs.filter(c => c !== code);
        else if (g.langs.length >= MAX_GROUP_LANGS) return ctx.answerCallbackQuery({ text: t(lang, 'group_lang_max'), show_alert: true });
        else g.langs.push(code);
      } else if (act === 'm') g.mode = g.mode === 'match' ? 'both' : 'match';
      await persist();
      await ctx.answerCallbackQuery().catch(noop);
      const v = groupLangView(chatId, lang);
      if (act === 'o') return ctx.reply(v.text, { reply_markup: v.kb });
      return ctx.editMessageText(v.text, { reply_markup: v.kb }).catch(e => { if (!/not modified/i.test(String(e.description || e.message))) console.error('[access] lang edit:', e.message); });
    });

    // Stars পেমেন্ট
    bot.on('pre_checkout_query', onPreCheckout);
    bot.on('message:successful_payment', onPaid);

    // Access Panel বাটন (প্রতিবার সার্ভারে যাচাই)
    bot.callbackQuery(/^ac:(\w+)(?::(.+))?$/, async ctx => {
      const [, act, arg] = ctx.match;
      const uid = ctx.from.id;
      if (!isStaff(uid) || !isPrivate(ctx)) return ctx.answerCallbackQuery({ text: '🚫 শুধু Bot Creator/Bot Admin।', show_alert: true });
      if (OWNER_ONLY_ACTS.has(act) && !isStrictOwner(uid)) return ctx.answerCallbackQuery({ text: '🚫 এটি শুধু Bot Creator করতে পারেন।', show_alert: true });
      const a = A(), k = keyOf(ctx);
      const done = (text, alert) => ctx.answerCallbackQuery(text ? { text, show_alert: Boolean(alert) } : undefined).catch(noop);
      if (act === 'close') { await done(); return ctx.deleteMessage().catch(noop); }
      if (act === 'home') { pending.delete(k); await done(); return showPanel(ctx); }
      if (act === 'mode' && arg === 'free') { a.mode = 'free'; await persist(); await done('🟢 ফ্রি মোড চালু — পেইড বন্ধ'); return showPanel(ctx); }
      if (act === 'mp') {
        await done();
        pending.set(k, { type: 'acc_price', userId: uid });
        const kb = new InlineKeyboard();
        if (a.stars > 0) kb.text(`✅ বর্তমান দাম রাখুন (⭐ ${a.stars})`, 'ac:mk').row();
        kb.text('❌ বাতিল', 'ac:home');
        return ctx.reply(`💎 কত Stars দিয়ে পেইড করতে চান?\n১ থেকে ${MAX_STARS} এর মধ্যে একটি সংখ্যা লিখে পাঠান (যেমন: 500)।\n\nপেইড মোড চালু করলে ফ্রি মোড নিজে থেকে বন্ধ হয়ে যাবে।`, { reply_markup: kb });
      }
      if (act === 'mk') { if (a.stars < 1) return done('আগে দাম সেট করুন।', true); a.mode = 'paid'; pending.delete(k); await persist(); await done('💎 পেইড মোড চালু'); return showPanel(ctx); }
      if (act === 'days') { a.days = DAY_STEPS[(DAY_STEPS.indexOf(a.days) + 1) % DAY_STEPS.length]; await persist(); await done(); return showPanel(ctx); }
      if (act === 'trial') { a.trial.on = !a.trial.on; await persist(); await done(a.trial.on ? `🎁 নতুন ইউজার ট্রায়াল চালু (${a.trial.days} দিন)` : '🎁 ট্রায়াল বন্ধ'); return showPanel(ctx); }
      if (act === 'tdays') {
        await done();
        pending.set(k, { type: 'acc_trialdays', userId: uid });
        return ctx.reply(`🎁 নতুন ইউজাররা কত দিন ফ্রি পাবে?\n১ থেকে ${MAX_TRIAL_DAYS} এর মধ্যে একটি সংখ্যা লিখে পাঠান (যেমন: 7)।\n\nনোট: এই ট্রায়াল শুধু 💎 পেইড মোডে কাজ করে। ফ্রি মোডে সবাই আনলিমিটেড ফ্রি।`, { reply_markup: new InlineKeyboard().text('❌ বাতিল', 'ac:home') });
      }
      if (act === 'aifree') { a.aiFree = !a.aiFree; await persist(); await done(); return showPanel(ctx); }
      if (act === 'ainj') { a.aiNeedsJoin = !a.aiNeedsJoin; await persist(); await done(); return showPanel(ctx); }
      if (act === 'test') {
        await done();
        if (a.stars < 1) return ctx.reply('আগে 💎 পেইড মোড চালু করে দাম সেট করুন।');
        return ctx.reply('🧪 নিচে ইউজার যে ইনভয়েস দেখবে সেটি আসছে। শুধু দেখে বন্ধ করে দিলে কিছু কাটবে না। পেমেন্ট করলে সত্যিকারের Stars কাটবে — /refund দিয়ে ফেরত নেওয়া যায়।').then(() => sendInvoice(ctx, ctx.chat.id, true));
      }
      if (act === 'vip') { await done(); return showPanel(ctx, vipView()); }
      if (act === 'vipadd') { await done(); pending.set(k, { type: 'acc_vip', userId: uid }); return ctx.reply('⭐ VIP করতে ইউজারের numeric Telegram ID অথবা @username পাঠান।\n(@username এখনো বটে না এলেও চলবে — তিনি প্রথম বার এলেই VIP চালু হবে।)\nবাতিল: /cancel'); }
      if (act === 'vipdel') { delete a.vip[arg]; await persist(); await done('মুছে ফেলা হয়েছে'); return showPanel(ctx, vipView()); }
      if (act === 'vipdeln') { delete a.vipNames[arg]; await persist(); await done('মুছে ফেলা হয়েছে'); return showPanel(ctx, vipView()); }
      if (act === 'adm') { await done(); return showPanel(ctx, adminsView()); }
      if (act === 'admfull') { a.adminFull = !(a.adminFull === true); await persist(); await done(a.adminFull ? '🔓 Bot Admin-দের পূর্ণ ক্ষমতা চালু' : '🔒 Bot Admin এখন সীমিত'); return showPanel(ctx, adminsView()); }
      if (act === 'admadd') { await done(); pending.set(k, { type: 'acc_admin', userId: uid }); return ctx.reply('👮 Bot Admin করতে ইউজারের numeric Telegram ID পাঠান (বটের ইউজার হলে @username-ও চলবে)।\n⚠️ Bot Admin প্রায় সব ক্ষমতা পায় — শুধু বিশ্বস্ত কাউকে দিন।\nবাতিল: /cancel'); }
      if (act === 'admdel') { const old = a.admins[arg]; delete a.admins[arg]; await persist(); await done('Bot Admin সরানো হয়েছে'); if (old) ctx.api.sendMessage(Number(arg), 'ℹ️ আপনার Bot Admin অ্যাক্সেস সরিয়ে নেওয়া হয়েছে।').catch(noop); return showPanel(ctx, adminsView()); }
      if (act === 'pay') { await done(); return showPanel(ctx, historyView(Number(arg) || 0, isStrictOwner(uid))); }
      if (act === 'rf') {
        const rec = a.payments.find(p => String(p.n) === String(arg));
        if (!rec || rec.refunded) return done('এই পেমেন্ট ফেরতযোগ্য নয়।', true);
        await done();
        return ctx.reply(`↩️ নিশ্চিত?\n#${rec.n} — ⭐ ${rec.stars} (${rec.name}, ${rec.userId})\nফেরত দিলে ইউজারের পেইড অ্যাক্সেস বাতিল হবে।`, { reply_markup: new InlineKeyboard().text('✅ হ্যাঁ, ফেরত দিন', `ac:rfy:${rec.n}`).text('❌ না', 'ac:home') });
      }
      if (act === 'rfy') {
        const rec = a.payments.find(p => String(p.n) === String(arg));
        if (!rec || rec.refunded) return done('এই পেমেন্ট ফেরতযোগ্য নয়।', true);
        const r = await refundPayment(ctx, rec);
        await done(r.ok ? '✅ ফেরত দেওয়া হয়েছে' : '❌ ' + r.message, !r.ok);
        return ctx.editMessageText(r.ok ? `✅ #${rec.n} ফেরত দেওয়া হয়েছে (⭐ ${rec.stars})।` : `❌ ফেরত দেওয়া যায়নি: ${r.message}`).catch(noop);
      }
      if (act === 'fj') { await done(); const v = extra.fjPanel(); return ctx.reply(v.text, { reply_markup: v.kb }); }
      if (act === 'sm') { await done(); return showPanel(ctx, startMsgView()); }
      if (act === 'sms') { await done(); return studio.askContent(ctx, { purpose: 'startmsg' }, '🏠 Start (ওয়েলকাম) মেসেজ সেট করছেন।'); }
      if (act === 'smp') {
        await done();
        try { await sendStartWelcome(ctx); } catch (e) { console.error('[access] preview failed:', e.message); await ctx.reply('⚠️ Preview পাঠানো যায়নি: ' + String(e.description || e.message).slice(0, 150)); }
        return;
      }
      if (act === 'smt') { a.startMsg.on = a.startMsg.on === false; await persist(); await done(); return showPanel(ctx, startMsgView()); }
      if (act === 'smr') { a.startMsg.spec = null; a.startMsg.on = true; await persist(); await done('ডিফল্টে ফেরানো হয়েছে'); return showPanel(ctx, startMsgView()); }
      return done('অজানা বাটন।');
    });

    // স্টুডিও কম্পোজারের "startmsg" উদ্দেশ্য: মেসেজ সেভ করে
    if (studio.purposes) studio.purposes.startmsg = async (ctx, flow, spec) => {
      if (!isStaff(ctx.from.id)) { pending.delete(keyOf(ctx)); return ctx.reply('🚫 অনুমতি নেই।'); }
      const a = A();
      a.startMsg = { on: true, spec: { parts: spec.parts, buttons: spec.buttons || [] } };
      pending.delete(keyOf(ctx));
      if (!await persist()) return ctx.reply('❌ সংরক্ষণ করা যায়নি। Server log দেখুন।');
      await ctx.reply('✅ সেভ হয়েছে। নিচে ইউজার যেভাবে দেখবে সেভাবে Preview:');
      try { await sendStartWelcome(ctx); } catch (e) { await ctx.reply('⚠️ Preview পাঠানো যায়নি: ' + String(e.description || e.message).slice(0, 150)); }
      return ctx.reply('সব ঠিক থাকলে কাজ শেষ। বদলাতে চাইলে /startmsg', { reply_markup: new InlineKeyboard().text('⬅️ Start মেসেজ মেনু', 'ac:sm') });
    };

    // টেক্সট ইনপুট ফ্লো: দাম / VIP / Bot Admin
    bot.on('message', async (ctx, next) => {
      const flow = pending.get(keyOf(ctx));
      const text = ctx.message.text || '';
      if (!flow || !String(flow.type).startsWith('acc_') || text.startsWith('/')) return next();
      if (!isStaff(ctx.from.id) || !isPrivate(ctx)) { pending.delete(keyOf(ctx)); return; }
      const a = A(), k = keyOf(ctx);
      if (flow.type === 'acc_price') {
        if (!isStrictOwner(ctx.from.id)) { pending.delete(k); return ctx.reply('🚫 শুধু Bot Creator।'); }
        const n = parseStars(text);
        if (n === null) return ctx.reply(`⚠️ ১ থেকে ${MAX_STARS} এর মধ্যে একটি পূর্ণ সংখ্যা লিখুন (যেমন: 500)।`);
        a.stars = n; a.mode = 'paid'; pending.delete(k);
        if (!await persist()) return ctx.reply('❌ সংরক্ষণ করা যায়নি। Server log দেখুন।');
        await ctx.reply(`✅ পেইড মোড চালু! দাম: ⭐ ${n} Stars।\nফ্রি মোড এখন বন্ধ। ইউজার ইনবক্সে ব্যবহার করতে গেলে সরাসরি Stars দিয়ে পেমেন্ট করতে বলা হবে।\n💡 "🧪 ইনভয়েস টেস্ট" দিয়ে একবার দেখে নিন — Telegram এই দাম গ্রহণ না করলে সেখানেই ত্রুটি দেখাবে।`);
        return showPanel(ctx);
      }
      if (flow.type === 'acc_trialdays') {
        if (!isStrictOwner(ctx.from.id)) { pending.delete(k); return ctx.reply('🚫 শুধু Bot Creator।'); }
        const n = parseDays(text);
        if (n === null) return ctx.reply(`⚠️ ১ থেকে ${MAX_TRIAL_DAYS} এর মধ্যে একটি পূর্ণ সংখ্যা লিখুন (যেমন: 7)।`);
        a.trial.days = n; a.trial.on = true; pending.delete(k);
        if (!await persist()) return ctx.reply('❌ সংরক্ষণ করা যায়নি। Server log দেখুন।');
        await ctx.reply(`✅ নতুন ইউজাররা ${n} দিন ফ্রি পাবে (ট্রায়াল চালু)।\nপেইড মোড চালু থাকলে তবেই এটি কাজ করবে। বন্ধ করতে /access → 🎁 বাটন।`);
        return showPanel(ctx);
      }
      const target = resolveKnownUser(text);
      if (!target) return ctx.reply('সঠিক numeric ID অথবা @username দিন।');
      if (flow.type === 'acc_vip') {
        pending.delete(k);
        if (target.id) { a.vip[target.id] = { at: Date.now(), by: String(ctx.from.id), name: (target.known && target.known.name) || '', username: (target.known && target.known.username) || '' }; }
        else a.vipNames[target.username] = { at: Date.now(), by: String(ctx.from.id) };
        await persist();
        await ctx.reply(target.id ? `✅ ${target.id} এখন VIP — পেমেন্ট লাগবে না।` : `✅ @${target.username} VIP হিসেবে রাখা হলো; তিনি বটে প্রথম বার এলেই চালু হবে।`);
        return showPanel(ctx, vipView());
      }
      if (flow.type === 'acc_admin') {
        if (!isStrictOwner(ctx.from.id)) { pending.delete(k); return ctx.reply('🚫 শুধু Bot Creator।'); }
        if (!target.id) return ctx.reply('Bot Admin করতে হলে ইউজারকে আগে বটে /start দিতে হবে (নিরাপত্তার জন্য শুধু numeric ID বা পরিচিত ইউজার)। numeric ID পাঠাতে পারেন।');
        if (isStrictOwner(target.id)) return ctx.reply('👑 ইনি তো Bot Creator-ই।');
        pending.delete(k);
        a.admins[target.id] = { at: Date.now(), by: String(ctx.from.id), name: (target.known && target.known.name) || '', username: (target.known && target.known.username) || '' };
        await persist();
        ctx.api.sendMessage(Number(target.id), '👮 আপনাকে MIM JANNAT-এর Bot Admin করা হয়েছে। /start দিয়ে প্যানেল খুলুন।').catch(noop);
        await ctx.reply(`✅ ${target.id} এখন Bot Admin।`);
        return showPanel(ctx, adminsView());
      }
      return next();
    });
  }

  // বট নতুন গ্রুপে যুক্ত হলে: শুভেচ্ছা + ভাষা বাটন; যুক্তকারী চ্যানেলে Join না করলে Join কার্ড
  async function onBotAdded(ctx) {
    const chatId = ctx.chat.id, adder = ctx.from, lang = adder ? userLang(adder.id) : DEFAULT_LANG;
    const kb = new InlineKeyboard().text(t(lang, 'btn_set_group_lang'), `gl:o:${chatId}`);
    await ctx.api.sendMessage(chatId, 'আসসালামু আলাইকুম! 🌸\nআমি MIM JANNAT। /help দিয়ে আমার কমান্ডগুলো জানতে পারেন। 🤍\n\n⚙️ সেটআপ: আমাকে Admin বানান (Delete messages ও Restrict members সহ), তারপর /setup দিন।\n🌐 আমি কোন ভাষায় কথা বলব — নিচের বাটন থেকে বেছে নিন (শুধু গ্রুপ Creator পারবেন)।', { reply_markup: kb })
      .catch(e => console.error('Bot join welcome:', e.message));
    if (!adder || adder.is_bot || isExempt(adder.id) || !fjActive()) return;
    try {
      const res = await extra.checkMembership(ctx.api, adder.id, true);
      if (res.ok) return;
      const card = joinCard(lang, res);
      await ctx.api.sendMessage(chatId, t(lang, 'added_join', { name: labelOf(adder) }) + '\n\n' + card.text.split('\n').slice(1).join('\n'), { reply_markup: card.kb });
    } catch (e) { console.error('[access] adder join check failed:', e.message); }
  }

  const setAiLang = (key, lang) => { const a = A(); if (lang) a.aiLang[key] = lang; else delete a.aiLang[key]; return persist(); };
  const groupLang = chatId => groupLangList(chatId)[0] || null;
  return { install, gate, afterVerify, onBotAdded, languageDirectiveFor, setAiLang, groupLang, groupAllowsBengaliDefaults, groupLangList, sendStartWelcome, isVip, hasPaid, userLang };
};
Object.assign(module.exports, { normalize, decide, parseStars, parseDays, languageDirective, effectiveMode, paidValid, MAX_STARS, OPEN_PRIVATE_COMMANDS, GROUP_PREMIUM_COMMANDS });
