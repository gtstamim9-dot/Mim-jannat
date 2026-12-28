'use strict';
try { require.resolve('grammy'); } catch (e) {
  const Module = require('module'); const orig = Module._resolveFilename; const fake = require.resolve('./_grammy-stub.js');
  Module._resolveFilename = function (r, ...a) { return r === 'grammy' ? fake : orig.call(this, r, ...a); };
}
const test = require('node:test');
const assert = require('node:assert/strict');
const createStudio = require('../studio');
const createPremium = require('../premium');
const createPermissions = require('../permissions');
const { render, parseButtons, ruleScore, sendSpec } = createStudio;

const user = { id: 7, first_name: 'রহিম', last_name: 'উদ্দিন', username: 'rahim' };

test('placeholders keep formatting offsets and mention the member', () => {
  const src = '{mention} এখানে লিংক নিষেধ';
  const bold = { type: 'bold', offset: src.indexOf('লিংক'), length: 4 };
  const r = render(src, [bold], { users: [user], chat: { title: 'G' } });
  assert.equal(r.text, 'রহিম উদ্দিন এখানে লিংক নিষেধ');
  const b = r.entities.find(e => e.type === 'bold');
  assert.equal(r.text.slice(b.offset, b.offset + b.length), 'লিংক');
  assert.equal(r.entities.find(e => e.type === 'text_link').url, 'tg://user?id=7');
  assert.equal(render('(নেম) [ফুল নেম] {username} <গ্রুপ>', [], { users: [user], chat: { title: 'G' } }).text, 'রহিম রহিম উদ্দিন @rahim G');
});

test('keyword inside a long message matches', () => {
  assert.ok(ruleScore({ trigger: 'দেন', mode: 'contains' }, 'ভাই আমাকে একটা পেসেট ফাইল দেন প্লিজ'));
  assert.ok(ruleScore({ trigger: 'ইনবক্স', mode: 'contains' }, 'ইনবক্সে আসেন'));
  assert.equal(ruleScore({ trigger: 'দেন', mode: 'exact' }, 'ফাইল দেন'), 0);
  assert.equal(ruleScore({ trigger: 'hi', mode: 'contains' }, 'this is it'), 0);
});

test('button lines', () => {
  const rows = parseButtons('Join | t.me/abc | নীল && Web | https://a.com\nSupport | @support');
  assert.equal(rows.length, 2); assert.equal(rows[0].length, 2); assert.equal(rows[0][0].style, 'primary');
  assert.equal(parseButtons('ভুল লেখা'), null);
});

test('album stays one album; buttons follow it', async () => {
  const calls = [];
  const api = { sendMediaGroup: async (_c, m) => { calls.push(['album', m]); return [{ message_id: 1 }]; }, sendMessage: async (_c, t, o) => { calls.push(['msg', t, o]); return { message_id: 2 }; } };
  const part = (i, text) => ({ type: 'photo', fileId: 'f' + i, groupId: 'a', text, entities: [], messageId: i });
  await sendSpec(api, 1, { parts: [part(1, 'লেখা'), part(2, ''), part(3, '')], buttons: [[{ label: 'x', url: 'https://a.com' }]] });
  assert.equal(calls[0][1].length, 3); assert.equal(calls[0][1][0].caption, 'লেখা');
  assert.ok(calls[1][2].reply_markup);
});

test('menu flow: toggle link deletion, compose a keyword reply with a button, then it fires', async () => {
  const h = { commands: {}, callbacks: [], on: [] };
  const bot = { command: (n, f) => [].concat(n).forEach(x => { h.commands[x] ||= f; }), callbackQuery: (re, f) => h.callbacks.push([re, f]), on: (e, f) => h.on.push([e, f]), use() {} };
  const db = { groups: { '-100': { title: 'G' } }, groupSettings: {} };
  const pending = new Map(), permissions = createPermissions({ ownerId: '1' });
  const deps = { bot, db, saveDb: async () => {}, pending, keyOf: c => `${c.chat.id}:${c.from.id}`, isOwner: c => c.from.id === 1, isPrivate: c => c.chat.type === 'private', isGroup: c => c.chat.type !== 'private', permissions, getBotInfo: () => null };
  const studioBot = { command() {}, callbackQuery() {}, on() {}, use() {} };
  const premium = createPremium({ ...deps, bot: studioBot, extra: {} });
  const studio = createStudio({ ...deps, premium, extra: { groupSettingRaw: () => true, globalEnabled: () => true }, collectMs: 5 });
  studio.install();
  const sent = [];
  const api = { getChatAdministrators: async () => [{ status: 'creator', user: { id: 1 } }], sendMessage: async (c, t, o) => { sent.push({ t, o }); return { message_id: sent.length }; } };
  const base = { chat: { id: 1, type: 'private' }, from: { id: 1, first_name: 'Boss' }, api, reply: async t => { sent.push({ t }); }, answerCallbackQuery: async () => {}, editMessageText: async () => {}, editMessageReplyMarkup: async () => {} };
  const press = data => { const [re, f] = h.callbacks.find(([re]) => re.test(data)); return f({ ...base, match: data.match(re) }); };
  const say = (text, id = 1) => h.on[0][1]({ ...base, message: { text, message_id: id, chat: base.chat }, msg: { message_id: id } }, async () => {});

  await press('x:t:-100:links');
  assert.equal(db.premium.groups['-100'].moderation.links, true);
  await press('x:t:-100:links');
  assert.equal(db.premium.groups['-100'].moderation.links, false);

  await press('x:ra:-100'); await say('দেন'); await press('x:mode:0:contains');
  await say('{mention} অপেক্ষা করুন', 2);
  await new Promise(r => setTimeout(r, 30));
  // বাটন যোগ: নাম → লিংক → কালার → আরও বাটন? → শেষ
  await press('x:badd:0'); await say('চ্যানেল', 3);
  await say('ভুল লিংক', 4);                         // ভুল লিংক নেওয়া হয় না, একই ধাপে থাকে
  assert.equal(pending.get('1:1').step, 'burl');
  await say('t.me/abc', 5); await press('x:bcol:0:primary'); await press('x:bdone:0');
  assert.equal(db.x.groups['-100'].rules.length, 1);
  assert.equal(db.x.groups['-100'].rules[0].spec.buttons[0][0].style, 'primary');

  sent.length = 0;
  const ctx = { chat: { id: -100, type: 'supergroup' }, from: user, api, msg: { message_id: 9 } };
  assert.equal(await studio.tryRule(ctx, 'ভাই ফাইলটা দেন তো'), true);
  assert.equal(sent[0].t, 'রহিম উদ্দিন অপেক্ষা করুন');
  assert.equal(sent[0].o.reply_parameters.message_id, 9);
  assert.equal(sent[0].o.reply_markup.inline_keyboard[0][0].url, 'https://t.me/abc');

  sent.length = 0;
  await studio.notice({ chat: ctx.chat, from: user, api }, 'link');
  assert.match(sent[0].t, /রহিম উদ্দিন, এই গ্রুপে লিংক/);
});
