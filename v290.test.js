'use strict';
try { require.resolve('grammy'); } catch (e) {
  const Module = require('module'); const orig = Module._resolveFilename; const fake = require.resolve('./_grammy-stub.js');
  Module._resolveFilename = function (r, ...a) { return r === 'grammy' ? fake : orig.call(this, r, ...a); };
}
const test = require('node:test');
const assert = require('node:assert/strict');
const createStudio = require('../studio');
const createRoles = require('../roles');
const createPermissions = require('../permissions');
const access = require('../access');
const { salamReply } = require('../salam');
const OWNER = '7926785649';

test('/baton: text first, then button name -> link -> color -> more? -> destination -> preview/send', async () => {
  const h = { commands: {}, callbacks: [], on: [] };
  const bot = { command: (n, f) => [].concat(n).forEach(x => { h.commands[x] ||= f; }), callbackQuery: (re, f) => h.callbacks.push([re, f]), on: (e, f) => h.on.push([e, f]), use() {} };
  const db = { groups: {}, groupSettings: {} };
  const pending = new Map();
  const deps = { bot, db, saveDb: async () => {}, pending, keyOf: c => `${c.chat.id}:${c.from.id}`, isOwner: () => true, isPrivate: c => c.chat.type === 'private', isGroup: c => c.chat.type !== 'private', permissions: createPermissions({ ownerId: '1' }), getBotInfo: () => null };
  const studio = createStudio({ ...deps, premium: { cfgFor: () => ({ moderation: {}, filters: [] }) }, extra: { groupSettingRaw: () => true, globalEnabled: () => true, resolveDestination: async () => ({ ok: true, chat: { id: -9, title: 'Grp' } }) }, collectMs: 5 });
  studio.install();
  const out = [];
  const api = { sendMessage: async (c, t, o) => { out.push({ t, o }); return { message_id: out.length }; }, copyMessage: async () => ({ message_id: 1 }) };
  const base = { chat: { id: 1, type: 'private' }, from: { id: 1, first_name: 'Boss' }, api, reply: async (t, o) => { out.push({ t, o }); }, answerCallbackQuery: async () => {}, editMessageText: async () => {}, editMessageReplyMarkup: async () => {} };
  const press = data => { const [re, f] = h.callbacks.find(([re]) => re.test(data)); return f({ ...base, match: data.match(re) }); };
  const say = (text, id) => h.on[0][1]({ ...base, message: { text, message_id: id, chat: base.chat }, msg: { message_id: id } }, async () => {});
  await h.commands.baton({ ...base, msg: { text: '/baton' } });
  assert.match(out[0].t, /নিচে বাটন দিতে চান/);
  await say('**স্টাইল** লেখা', 2);
  await new Promise(r => setTimeout(r, 30));
  assert.match(out[out.length - 1].t, /বাটনের নাম কী হবে/);   // সরাসরি নামের ধাপ
  await say('Join', 3);
  assert.match(out[out.length - 1].t, /লিংক/);
  await say('https://t.me/abc', 4);
  const colorMsg = out[out.length - 1];
  assert.match(colorMsg.t, /কালার/);
  assert.equal(colorMsg.o.reply_markup.inline_keyboard[0].length + colorMsg.o.reply_markup.inline_keyboard[1].length, 4 );
  await press('x:bcol:0:success');
  assert.match(out[out.length - 1].t, /আরেকটি বাটন/);
  await press('x:badd:0'); await say('Web', 5); await say('https://a.com', 6); await press('x:bcol:0:default');
  await press('x:bdone:0');
  assert.match(out[out.length - 1].t, /কোথায় পাঠাবো/);
  const flow = pending.get('1:1');
  assert.equal(flow.buttons.length, 2);
  assert.equal(flow.buttons[0][0].style, 'success');
  assert.equal(flow.buttons[1][0].style, undefined);
  assert.equal(flow.parts[0].text, '**স্টাইল** লেখা');          // লেখা হুবহু
});

test('free trial: only in paid mode, only while ON and unexpired; free mode is always free', () => {
  const db = {}; const a = access.normalize(db);
  assert.equal(a.trial.on, false); assert.equal(a.trial.days, 3);
  const base = { kind: 'premium', mode: 'paid', aiFree: false, aiNeedsJoin: true, fjActive: false, staff: false, vip: false, paid: false, joined: true };
  assert.equal(access.decide({ ...base }), 'need_pay');
  assert.equal(access.decide({ ...base, trial: true }), 'ok');
  assert.equal(access.decide({ ...base, mode: 'free' }), 'ok');
  assert.equal(access.decide({ ...base, trial: true, fjActive: true, joined: false }), 'need_join'); // ট্রায়ালেও চ্যানেল Join লাগে
  assert.equal(access.parseDays('৭'), 7); assert.equal(access.parseDays('0'), null); assert.equal(access.parseDays('366'), null); assert.equal(access.parseDays('abc'), null);
  db.access.trial = { on: true, days: 999 }; assert.equal(access.normalize(db).trial.days, 3);
});

test('roles: Bot Creator who is also the group Creator is never told "not the Bot Creator"', async () => {
  const perms = createPermissions({ ownerId: OWNER, isAdminId: () => false, isAdminFull: () => false });
  const roles = createRoles({ permissions: perms });
  const mk = (st, extra = {}) => ({ from: { id: Number(OWNER) }, chat: { id: -5, type: 'supergroup' }, api: { getChatMember: async () => ({ status: st }), getChatAdministrators: async () => [] }, msg: {}, ...extra });
  const both = await roles.noteFor(mk('creator'), 'GTS Tarek');
  assert.match(both, /Bot Creator/); assert.match(both, /এই গ্রুপের Creator/); assert.doesNotMatch(both, /Bot Creator নন/);
  const adm = await roles.noteFor(mk('administrator'), 'GTS Tarek'); assert.doesNotMatch(adm, /Bot Creator নন/);
  const mem = await roles.noteFor(mk('member'), 'GTS Tarek'); assert.doesNotMatch(mem, /Bot Creator নন/);
  const d = await roles.describe(mk('creator')); assert.match(d.text, /Bot Creator/); assert.match(d.text, /গ্রুপের Creator/);
  // অন্য কেউ গ্রুপ Creator হলে আগের মতোই "Bot Creator নন"
  const other = { from: { id: 100 }, chat: { id: -5, type: 'supergroup' }, api: { getChatMember: async () => ({ status: 'creator' }) }, msg: {} };
  assert.match(await roles.noteFor(other, 'GTS Tarek'), /Bot Creator নন/);
});

test('roles: Anonymous Admin is identified only when Telegram\'s own admin list makes it certain', async () => {
  const perms = createPermissions({ ownerId: OWNER, isAdminId: () => false, isAdminFull: () => false });
  const mkApi = admins => ({ getChatAdministrators: async () => admins, getChatMember: async () => ({ status: 'member' }) });
  const anonCtx = (admins, extra = {}) => ({ from: { id: 1087968824 }, chat: { id: -7, type: 'supergroup' }, api: mkApi(admins), msg: { sender_chat: { id: -7 }, ...extra } });
  let roles = createRoles({ permissions: perms });
  let r = await roles.roleOf(anonCtx([{ status: 'creator', is_anonymous: true, user: { id: Number(OWNER) } }, { status: 'administrator', is_anonymous: false, user: { id: 5 } }]));
  assert.equal(r.bot, 'creator'); assert.equal(r.group, 'creator'); assert.equal(r.viaAnonymous, true);
  roles = createRoles({ permissions: perms });
  r = await roles.roleOf(anonCtx([{ status: 'creator', is_anonymous: true, user: { id: Number(OWNER) } }, { status: 'administrator', is_anonymous: true, user: { id: 5 } }]));
  assert.equal(r.bot, null); assert.equal(r.group, 'anonymous');           // দুইজন anonymous — আন্দাজ নয়
  roles = createRoles({ permissions: perms });
  r = await roles.roleOf(anonCtx([{ status: 'creator', is_anonymous: true, custom_title: 'Boss', user: { id: Number(OWNER) } }, { status: 'administrator', is_anonymous: true, custom_title: 'Mod', user: { id: 5 } }], { author_signature: 'Boss' }));
  assert.equal(r.bot, 'creator');                                          // টাইটেল মিললে নিশ্চিত
});

test('salam: complete, correct reply in every supported language', () => {
  for (const g of ['assalamualaikum', 'aslamualaikum', 'আসসালামু আলাইকুম', 'আস সালামু আলাইকুম', 'السَّلَامُ عَلَيْكُمْ', 'سلام علیکم', 'अस्सलाम अलैकुम']) assert.ok(salamReply(g), g);
  for (const n of ['wa alaikum assalam', 'আলাইকুমুস সালাম', 'व अलैकुमुस्सलाम', 'hello']) assert.equal(salamReply(n), null, n);
});
