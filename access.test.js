'use strict';
try { require.resolve('grammy'); } catch (e) {
  const Module = require('module'); const orig = Module._resolveFilename; const fake = require.resolve('./_grammy-stub.js');
  Module._resolveFilename = function (r, ...a) { return r === 'grammy' ? fake : orig.call(this, r, ...a); };
}
const test = require('node:test');
const assert = require('node:assert/strict');
const createAccess = require('../access');
const createPermissions = require('../permissions');
const createStudio = require('../studio');
const { t } = require('../i18n');

const OWNER = '7926785649';
function setup(over = {}) {
  const h = { commands: {}, callbacks: [], on: {} };
  const bot = { command(n, f) { for (const x of [].concat(n)) h.commands[x] = f; }, callbackQuery(re, f) { h.callbacks.push([re, f]); }, on(ev, f) { (h.on[ev] ||= []).push(f); }, use() {} };
  const db = { users: {}, groups: {}, forceJoin: { enabled: true, channels: [{ id: -1001, title: 'Chan', link: 'https://t.me/chan' }] }, x: { groups: {}, global: {} }, ...over };
  const permissions = createPermissions({ ownerId: OWNER, isAdminId: id => Boolean(db.access && db.access.admins && db.access.admins[id]) });
  const pending = new Map();
  const joined = new Set();
  const extra = { checkMembership: async (_api, uid) => joined.has(String(uid)) ? { ok: true, missing: [], errors: [] } : { ok: false, missing: db.forceJoin.channels, errors: [] }, notifyOwner: async () => {}, fjPanel: () => ({ text: '', kb: {} }) };
  const saved = []; const sa = async () => { saved.push(1); };
  const studio = { askContent() {}, purposes: {} };
  const access = createAccess({ bot, db, saveDb: sa, pending, keyOf: c => `${c.chat.id}:${c.from.id}`, isPrivate: c => c.chat.type === 'private', isGroup: c => c.chat.type === 'supergroup', permissions, extra, studio, getBotInfo: () => ({ id: 9, username: 'testbot' }) });
  access.install();
  const calls = [];
  const api = { raw: { sendInvoice: async p => { calls.push(['invoice', p]); }, answerPreCheckoutQuery: async p => { calls.push(['pre', p]); } }, sendMessage: async () => ({}) };
  const mk = (from, chat, msg = {}) => { const replies = []; return { replies, ctx: { from, chat, api, message: { message_id: 1, ...msg }, msg: { message_id: 1, ...msg }, reply: async (tx, o) => { replies.push([tx, o]); return { message_id: 2 }; }, answerCallbackQuery: async () => {} } }; };
  const run = async (ctx) => { let passed = false; await access.gate(ctx, async () => { passed = true; }); return passed; };
  return { h, db, access, joined, calls, mk, run, pending };
}
const priv = { id: 5, type: 'private' }, grp = { id: -100, type: 'supergroup', title: 'G' };
const user = { id: 5, first_name: 'রহিম' };

test('stars parsing: 1..35000, Bengali digits, rejects junk', () => {
  assert.equal(createAccess.parseStars('৫০০'), 500);
  assert.equal(createAccess.parseStars('35,000'), 35000);
  assert.equal(createAccess.parseStars('35001'), null);
  assert.equal(createAccess.parseStars('0'), null);
  assert.equal(createAccess.parseStars('abc'), null);
});
test('decide(): join first, then pay; ai free; VIP/staff', () => {
  const base = { kind: 'premium', mode: 'paid', aiFree: true, aiNeedsJoin: true, fjActive: true, staff: false, vip: false, paid: false, joined: false };
  const d = createAccess.decide;
  assert.equal(d(base), 'need_join');
  assert.equal(d({ ...base, joined: true }), 'need_pay');
  assert.equal(d({ ...base, joined: true, vip: true }), 'ok');
  assert.equal(d({ ...base, joined: true, paid: true }), 'ok');
  assert.equal(d({ ...base, kind: 'ai', joined: true }), 'ok');
  assert.equal(d({ ...base, kind: 'ai', joined: true, aiFree: false }), 'need_pay');
  assert.equal(d({ ...base, mode: 'free', joined: true }), 'ok');
  assert.equal(d({ ...base, staff: true }), 'ok');
});
test('group members are never gated; group management commands are', async () => {
  const s = setup();
  assert.equal(await s.run(s.mk(user, grp, { text: 'hello' }).ctx), true);
  assert.equal(await s.run(s.mk(user, grp, { text: '/help' }).ctx), true);
  const m = s.mk(user, grp, { text: '/settings' });
  assert.equal(await s.run(m.ctx), false);
  assert.ok(m.replies[0][0].includes('Join') || m.replies[0][0].includes('ইনবক্স'));
});
test('private: free mode needs only channel join; open commands pass', async () => {
  const s = setup();
  assert.equal(await s.run(s.mk(user, priv, { text: '/start' }).ctx), true);
  const m = s.mk(user, priv, { text: 'hi' });
  assert.equal(await s.run(m.ctx), false);
  s.joined.add('5');
  assert.equal(await s.run(s.mk(user, priv, { text: 'hi' }).ctx), true);
  assert.equal(await s.run(s.mk(user, priv, { text: '/panel' }).ctx), true);
});
test('paid mode: AI chat free, features need Stars; payment grants access; VIP and Bot Admin bypass', async () => {
  const s = setup({ access: { mode: 'paid', stars: 100 } });
  s.joined.add('5');
  assert.equal(await s.run(s.mk(user, priv, { text: 'hi' }).ctx), true);
  const m = s.mk(user, priv, { text: '/panel' });
  assert.equal(await s.run(m.ctx), false);
  assert.ok(m.replies[0][0].includes('100'));
  // invoice
  const cb = s.h.callbacks.find(([re]) => re instanceof RegExp && re.test('acc:pay'));
  const c = s.mk(user, priv); c.ctx.callbackQuery = { data: 'acc:pay' }; c.ctx.match = ['acc:pay', 'pay'];
  await cb[1](c.ctx);
  assert.equal(s.calls[0][1].currency, 'XTR'); assert.equal(s.calls[0][1].prices[0].amount, 100);
  // pre-checkout: ok, then wrong price rejected
  const pre = s.h.on.pre_checkout_query[0];
  await pre({ preCheckoutQuery: { id: 'q', from: user, currency: 'XTR', total_amount: 100, invoice_payload: s.calls[0][1].payload }, api: { raw: { answerPreCheckoutQuery: async p => s.calls.push(['pre', p]) } } });
  assert.equal(s.calls.at(-1)[1].ok, true);
  await pre({ preCheckoutQuery: { id: 'q2', from: user, currency: 'XTR', total_amount: 50, invoice_payload: 'acc:5:50:0' }, api: { raw: { answerPreCheckoutQuery: async p => s.calls.push(['pre', p]) } } });
  assert.equal(s.calls.at(-1)[1].ok, false);
  // successful payment
  const pay = s.mk(user, priv, { successful_payment: { currency: 'XTR', total_amount: 100, invoice_payload: s.calls[0][1].payload, telegram_payment_charge_id: 'ch1' } });
  await s.h.on['message:successful_payment'][0](pay.ctx, async () => {});
  assert.equal(s.db.access.revenue.stars, 100);
  assert.equal(await s.run(s.mk(user, priv, { text: '/panel' }).ctx), true);
  await s.h.on['message:successful_payment'][0](pay.ctx, async () => {}); // duplicate ignored
  assert.equal(s.db.access.revenue.count, 1);
  // VIP by username, then admin
  const other = { id: 8, first_name: 'V', username: 'Vip_Guy' };
  s.joined.add('8'); s.db.access.vipNames.vip_guy = { at: 1 };
  assert.equal(await s.run(s.mk(other, { id: 8, type: 'private' }, { text: '/panel' }).ctx), true);
  assert.ok(s.db.access.vip['8']);
  s.db.access.admins['9'] = { at: 1 };
  assert.equal(await s.run(s.mk({ id: 9, first_name: 'A' }, { id: 9, type: 'private' }, { text: '/panel' }).ctx), true);
});
test('expired payment is not valid; refunded is not valid', () => {
  assert.equal(createAccess.paidValid({ until: Date.now() - 1 }), false);
  assert.equal(createAccess.paidValid({ until: 0 }), true);
  assert.equal(createAccess.paidValid({ until: 0, refunded: true }), false);
});
test('language directives', () => {
  const d = createAccess.languageDirective;
  assert.equal(d({ scope: 'private' }), '');
  assert.ok(d({ scope: 'private', lang: 'ur' }).includes('Urdu'));
  assert.equal(d({ scope: 'group', langs: [] }), '');
  assert.ok(d({ scope: 'group', langs: ['bn', 'en'], mode: 'both' }).includes('Bengali (Bangla) → English'));
  assert.ok(d({ scope: 'group', langs: ['en'] }).includes('শুধু English'));
});
test('Bot Admin is LIMITED by default and becomes staff only when the Creator switches Full Access on', async () => {
  let full = false;
  const p = createPermissions({ ownerId: OWNER, isAdminId: id => id === '42', isAdminFull: () => full });
  assert.equal(p.isOwnerId(42), false);
  assert.equal(p.isStaffId(42), false); assert.equal(p.isLimitedAdminId(42), true);
  const lim = await p.canManageChat({ from: { id: 42 }, api: { getChatAdministrators: async () => [{ status: 'creator', user: { id: 7 } }] } }, -1);
  assert.equal(lim.allowed, false); // সীমিত Admin অন্যের গ্রুপ পরিচালনা করতে পারে না
  full = true;
  assert.equal(p.isStaffId(42), true); assert.equal(p.isLimitedAdminId(42), false);
  const r = await p.canManageChat({ from: { id: 42 }, api: { getChatAdministrators: async () => [{ status: 'creator', user: { id: 7 } }] } }, -1);
  assert.equal(r.allowed, false); // v3.3: Full Access Admin-ও অন্যের গ্রুপের সেটিংস বদলাতে পারে না
  assert.equal(p.isStaffId(OWNER), true); assert.equal(p.isOwnerId(OWNER), true);
});
test('welcome spec keeps owner photo+buttons and appends nav buttons', async () => {
  const s = setup();
  s.db.access = { startMsg: { on: true, spec: { parts: [{ type: 'photo', fileId: 'F', text: 'hi {name}', entities: [], messageId: 1 }], buttons: [[{ label: 'Site', url: 'https://x.io' }]] } } };
  const sent = [];
  const api = { sendPhoto: async (...a) => { sent.push(a); return { message_id: 1 }; }, sendMessage: async (...a) => { sent.push(a); return { message_id: 1 }; } };
  const c = s.mk(user, priv); c.ctx.api = api;
  await s.access.sendStartWelcome(c.ctx);
  assert.equal(sent.length, 1);
  const kb = sent[0][2].reply_markup.inline_keyboard.flat();
  assert.ok(kb.some(b => b.url === 'https://x.io') && kb.some(b => b.callback_data === 'st:help'));
  assert.equal(sent[0][2].caption, 'hi রহিম');
});
test('keyword delete matches inside long messages, per group and global', () => {
  const db = { x: { groups: {}, global: {} }, groups: {}, premium: { groups: {}, schedules: [], templates: {} } };
  const st = createStudio({ bot: { command() {}, callbackQuery() {}, on() {} }, db, saveDb: async () => {}, pending: new Map(), keyOf: () => 'k', isOwner: () => false, isPrivate: () => false, isGroup: () => true, permissions: {}, premium: {}, extra: {} });
  db.x.groups['-1'] = { delWords: [{ id: 'a', trigger: 'ইনবক্স, inbox' }] };
  assert.equal(st.keywordHit(-1, 'ভাই অনেক বড় একটা কথা ইনবক্সে আসেন প্লিজ'), true);
  assert.equal(st.keywordHit(-1, 'normal text'), false);
  assert.equal(st.keywordHit(-2, 'ইনবক্স'), false);
  db.x.global = { delWords: [{ id: 'b', trigger: 'whatsapp' }] };
  assert.equal(st.keywordHit(-2, 'add me on WhatsApp'), true);
});
test('i18n falls back and substitutes', () => {
  assert.ok(t('hi', 'pay_btn', { stars: 7 }).includes('7'));
  assert.equal(t('xx', 'lang_saved', { lang: 'A' }).includes('A'), true);
});
