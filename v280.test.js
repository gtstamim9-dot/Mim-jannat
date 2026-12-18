'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { salamReply } = require('../salam');
const createRoles = require('../roles');
const createPermissions = require('../permissions');
const OWNER = '7926785649';

test('salam is answered in the same language; other greetings get no default reply', () => {
  assert.match(salamReply('আসসালামু আলাইকুম'), /ওয়া আলাইকুমুস সালাম ওয়া রাহমাতুল্লাহি ওয়া বারাকাতুহ/);
  assert.match(salamReply('Assalamu alaikum'), /Wa alaikumus salam wa rahmatullahi wa barakatuh/);
  assert.match(salamReply('السلام عليكم'), /وعليكم السلام ورحمة الله وبركاته/);
  assert.match(salamReply('السلام علیکم'), /وعلیکم السلام ورحمۃ اللہ وبرکاتہ/);
  assert.match(salamReply('अस्सलामु अलैकुम'), /व अलैकुमुस्सलाम व रहमतुल्लाहि व बरकातुहू/);
  for (const t of ['hi', 'কেমন আছো', 'good morning', 'ধন্যবাদ', 'ওয়ালাইকুম আসসালাম']) assert.equal(salamReply(t), null);
  assert.equal(salamReply('assalamualaikum', ['bn']), null);        // গ্রুপে শুধু বাংলা চালু থাকলে ইংরেজি সালামে উত্তর নয়
  assert.match(salamReply('আসসালামু আলাইকুম', ['bn']), /ওয়া আলাইকুমুস সালাম/);
  assert.equal(salamReply('আসসালামু আলাইকুম আপনারা সবাই কেমন আছেন আজকে এই গ্রুপে'), null); // লম্বা মেসেজ নয়
});

test('roles: Bot Creator, Group Creator, Admin and Member are told apart (verified through Telegram)', async () => {
  const perms = createPermissions({ ownerId: OWNER, isAdminId: id => id === '55', isAdminFull: () => false });
  const roles = createRoles({ permissions: perms });
  const status = { 100: 'creator', 101: 'administrator', 102: 'member' };
  const api = { getChatMember: async (c, u) => ({ status: status[u] || 'left' }) };
  const mk = (id, extra = {}) => ({ from: { id }, chat: { id: -5, type: 'supergroup' }, api, msg: {}, ...extra });
  assert.equal((await roles.roleOf(mk(Number(OWNER)))).bot, 'creator');
  assert.equal((await roles.roleOf(mk(100))).group, 'creator');
  assert.equal((await roles.roleOf(mk(100))).bot, null);
  assert.equal((await roles.roleOf(mk(101))).group, 'admin');
  assert.equal((await roles.roleOf(mk(102))).group, 'member');
  assert.equal((await roles.roleOf(mk(55))).bot, 'admin_limited');
  assert.equal((await roles.roleOf(mk(1087968824))).group, 'anonymous'); // Anonymous Admin-কে কখনো আন্দাজে Creator ধরা হয় না
  const priv = await roles.roleOf({ from: { id: Number(OWNER) }, chat: { id: 1, type: 'private' }, api });
  assert.deepEqual(priv, { bot: 'creator', group: null });
  const note = await roles.noteFor(mk(100), 'GTS Tarek');
  assert.ok(note.includes('গ্রুপের Creator') && !note.includes('তোমার Bot Creator GTS Tarek নিজে'));
  assert.ok((await roles.noteFor(mk(Number(OWNER)), 'GTS Tarek')).includes('তোমার Bot Creator GTS Tarek নিজে'));
});

test('group: "reply to every message" is OFF by default; notice menu is easy to find, toggle and customise', async () => {
  try { require.resolve('grammy'); } catch (e) {
    const Module = require('module'); const orig = Module._resolveFilename; const fake = require.resolve('./_grammy-stub.js');
    Module._resolveFilename = function (r, ...a) { return r === 'grammy' ? fake : orig.call(this, r, ...a); };
  }
  const createStudio = require('../studio'), createPremium = require('../premium');
  const h = { callbacks: [], on: [] };
  const bot = { command() {}, callbackQuery: (re, f) => h.callbacks.push([re, f]), on: (e, f) => h.on.push([e, f]), use() {} };
  const db = { groups: { '-100': { title: 'G' } }, groupSettings: {} };
  const permissions = createPermissions({ ownerId: '1' });
  const deps = { bot, db, saveDb: async () => {}, pending: new Map(), keyOf: c => `${c.chat.id}:${c.from.id}`, isOwner: c => c.from.id === 1, isPrivate: c => c.chat.type === 'private', isGroup: c => c.chat.type !== 'private', permissions, getBotInfo: () => null };
  const premium = createPremium({ ...deps, bot: { command() {}, callbackQuery() {}, on() {}, use() {} }, extra: {} });
  const studio = createStudio({ ...deps, premium, extra: { groupSettingRaw: () => true, globalEnabled: () => true }, collectMs: 5 });
  studio.install();
  assert.equal(studio.chatAll(-100), false);
  const edits = [];
  const base = { chat: { id: 1, type: 'private' }, from: { id: 1, first_name: 'Boss' }, api: {}, reply: async () => {}, answerCallbackQuery: async () => {}, editMessageText: async (t, o) => { edits.push({ t, o }); }, editMessageReplyMarkup: async () => {} };
  const press = data => { const [re, f] = h.callbacks.find(([re]) => re.test(data)); return f({ ...base, match: data.match(re) }); };
  await press('x:m:-100');
  const main = edits.pop();
  assert.ok(main.o.reply_markup.inline_keyboard.flat().some(b => b.callback_data === 'x:nv:-100'));
  await press('x:nv:-100');
  const nv = edits.pop();
  assert.ok(nv.t.includes('ডিলিটের পর মেনশন মেসেজ') && nv.t.includes('{mention}') && nv.t.includes('ডিফল্ট'));
  const before = premium.cfgFor('-100').notices;
  await press('x:nt:-100');
  assert.equal(premium.cfgFor('-100').notices, !before);
  await press('x:n:-100:link');
  assert.ok(edits.pop().o.reply_markup.inline_keyboard.flat().some(b => b.callback_data === 'x:ns:-100:link'));
});
