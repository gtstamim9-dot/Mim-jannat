'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const createIdentity = require('../identity');
const createPermissions = require('../permissions');
const { renderTemplate } = require('../moderation-utils');
const OWNER = '7926785649';
const chat = { id: -100123, type: 'supergroup', title: 'GTS TareK' };
const anonMsg = extra => ({ message_id: 5, chat, from: { id: 1087968824, is_bot: true, first_name: 'Group' }, sender_chat: { id: chat.id, type: 'supergroup' }, text: '/set', ...extra });
const mkCtx = (msg, admins) => ({ chat, update: { message: msg }, api: { getChatAdministrators: async () => admins } });
const creatorAnon = { status: 'creator', is_anonymous: true, user: { id: Number(OWNER), is_bot: false, first_name: 'Tarek' } };

test('anonymous creator who is the only anonymous admin is resolved to the real user (Bot Creator + Group Creator)', async () => {
  const id = createIdentity(), perm = createPermissions({ ownerId: OWNER });
  const ctx = mkCtx(anonMsg(), [creatorAnon, { status: 'administrator', is_anonymous: false, user: { id: 5, is_bot: false, first_name: 'Admin' } }]);
  let nexted = false;
  await id.middleware(ctx, async () => { nexted = true; });
  assert.ok(nexted);
  assert.equal(ctx.update.message.from.id, Number(OWNER));
  assert.equal(ctx.update.message.sender_chat, undefined);
  assert.ok(perm.isOwnerId(ctx.update.message.from.id));
  const r = await perm.verifyGroupCreator(ctx.api, chat.id, ctx.update.message.from.id);
  assert.equal(r.allowed, true);
});

test('two anonymous admins and no matching signature -> nothing is guessed (fail closed)', async () => {
  const id = createIdentity();
  const ctx = mkCtx(anonMsg(), [creatorAnon, { status: 'administrator', is_anonymous: true, custom_title: 'mod', user: { id: 9, is_bot: false, first_name: 'Mod' } }]);
  await id.middleware(ctx, async () => {});
  assert.equal(String(ctx.update.message.from.id), '1087968824');
});

test('two anonymous admins: custom title signature picks exactly one', async () => {
  const id = createIdentity();
  const ctx = mkCtx(anonMsg({ author_signature: 'Owner' }), [{ ...creatorAnon, custom_title: 'Owner' }, { status: 'administrator', is_anonymous: true, custom_title: 'mod', user: { id: 9, is_bot: false, first_name: 'Mod' } }]);
  await id.middleware(ctx, async () => {});
  assert.equal(ctx.update.message.from.id, Number(OWNER));
});

test('normal member message and private chat are untouched', async () => {
  const id = createIdentity();
  const msg = { message_id: 1, chat, from: { id: 42, is_bot: false, first_name: 'X' }, text: 'hi' };
  const ctx = mkCtx(msg, []);
  await id.middleware(ctx, async () => {});
  assert.equal(ctx.update.message.from.id, 42);
});

test('welcome template supports {mention} {fullname} {username} with real mention link', () => {
  const u = { id: 77, first_name: 'Rafi', last_name: 'Khan', username: 'rafi' };
  const out = renderTemplate('স্বাগতম {mention} | {fullname} | {username}', [u], chat, true);
  assert.match(out, /tg:\/\/user\?id=77/);
  assert.match(out, /Rafi Khan \| @rafi/);
});
