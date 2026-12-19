'use strict';
// Permanent memory for hosts with a temporary disk (e.g. Render Free).
// The whole database is copied to the Bot Creator's private chat as bot-data.json.gz (and pinned). When the bot starts with an
// empty disk, it downloads the pinned file and restores everything: settings, Force Join channels, filters, warnings, schedules, AI memory.
//
// v3.1.0 নিরাপত্তা:
//  • Restore ব্যর্থ হলে (নেটওয়ার্ক/Telegram সমস্যা) বট আর খালি ডেটা দিয়ে পুরোনো Backup-কে ঢেকে দেয় না — Backup "লক" থাকে।
//    (আগে একবার Restore ব্যর্থ হলেই খালি ডেটা নতুন Backup হয়ে আসল Backup-এর জায়গা নিত → সব সেটিং ডিফল্টে ফিরে যেত।)
//  • সেটিং বদলালে Backup ৩ সেকেন্ডে যায় (আগে ১৫ সেকেন্ড; Render Restart-এর ঠিক আগের পরিবর্তন হারাত); AI কথোপকথন আগের মতো ধীরে।
//  • আগের Backup মেসেজটি আরও এক ধাপ রাখা হয় (Unpin করে), যাতে হাতে Restore করা যায়।
const crypto = require('crypto');
const zlib = require('zlib');
const { InputFile } = require('grammy');

const MIN_INTERVAL_MS = 60 * 1000;  // কথোপকথনের মতো ছোট পরিবর্তনে সর্বোচ্চ মিনিটে একবার
const FIRST_DELAY_MS = 15 * 1000;
const URGENT_DELAY_MS = 3 * 1000;   // সেটিং/ওয়েলকাম/চ্যানেল ইত্যাদি পরিবর্তনে দ্রুত Backup
const FILE_NAME = 'bot-data.json.gz';       // gzip: ~10x smaller, so it stays far below Telegram's 20 MB bot download limit
const LEGACY_FILE_NAME = 'bot-data.json';   // older backups (plain JSON) can still be restored
const WARN_BYTES = 15 * 1024 * 1024;        // getFile cannot download files above 20 MB, so warn early

module.exports = function createBackup({ bot, db, ownerId, token }) {
  const api = bot.api;
  let timer = null, timerAt = 0, dirty = false, lastAt = 0, lastHash = '', busy = false, lastError = '';
  let ready = false;       // Restore-এর চেষ্টা শেষ হওয়ার আগে কোনো Backup যায় না
  let lockedReason = '';   // খালি নয় হলে Backup বন্ধ (পুরোনো ভালো Backup রক্ষার জন্য)

  const snapshot = () => JSON.stringify(db);
  const hashOf = () => { const { backupMsgId, prevBackupMsgId, backupAt, ...rest } = db; return crypto.createHash('sha1').update(JSON.stringify(rest)).digest('hex'); };

  async function parseDoc(doc) {
    const f = await api.getFile(doc.file_id);
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${f.file_path}`, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`Backup ডাউনলোড ব্যর্থ (HTTP ${res.status})`);
    const raw = Buffer.from(await res.arrayBuffer());
    const gz = raw.length > 2 && raw[0] === 0x1f && raw[1] === 0x8b; // ফাইলের নাম নয়, ভেতরের ধরন দেখে চেনা
    const data = JSON.parse((gz ? zlib.gunzipSync(raw) : raw).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Backup ফাইল সঠিক নয়');
    return data;
  }

  // none: true = সত্যিই কোনো Backup নেই (নতুন বট); none ছাড়া ব্যর্থ = অস্থায়ী সমস্যা, আবার চেষ্টা করা উচিত
  async function restore() {
    try {
      const chat = await api.getChat(ownerId);
      const doc = chat && chat.pinned_message && chat.pinned_message.document;
      if (!doc || ![FILE_NAME, LEGACY_FILE_NAME].includes(doc.file_name)) return { ok: false, none: true, reason: 'পিন করা কোনো Backup পাওয়া যায়নি' };
      return { ok: true, data: await parseDoc(doc) };
    } catch (e) { console.error('Backup restore failed:', e.message); return { ok: false, reason: e.message }; }
  }
  // Owner নিজে Backup ফাইল পাঠালে (/restore)
  async function restoreFromDocument(doc) {
    try {
      if (!doc || !doc.file_id) return { ok: false, reason: 'ফাইল পাওয়া যায়নি' };
      return { ok: true, data: await parseDoc(doc) };
    } catch (e) { return { ok: false, reason: e.message }; }
  }

  async function flush(force) {
    if (busy) return false;
    if (lockedReason) return false;
    if (!ready && !force) return false;
    if (!force && !dirty) return false;
    busy = true;
    try {
      const h = hashOf();
      if (!force && h === lastHash) { dirty = false; return false; }
      const caption = `🗂 MIM JANNAT — স্বয়ংক্রিয় Backup\n${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })} (বাংলাদেশ সময়)\nএই ফাইলটি মুছবেন না — বট রিস্টার্ট হলে এখান থেকেই সব ডেটা ফিরে আসে।`;
      const old = db.backupMsgId, older = db.prevBackupMsgId;
      const payload = zlib.gzipSync(Buffer.from(snapshot(), 'utf8'));
      if (payload.length > WARN_BYTES) await api.sendMessage(ownerId, `⚠️ Backup ফাইল ${(payload.length / 1048576).toFixed(1)} MB হয়েছে। Telegram ২০ MB-র বেশি ফাইল ডাউনলোড করতে দেয় না, তাই সীমা পার হলে স্বয়ংক্রিয় Restore কাজ করবে না। পুরোনো AI স্মৃতি পরিষ্কার করুন বা Persistent Disk নিন।`).catch(() => {});
      const sent = await api.sendDocument(ownerId, new InputFile(payload, FILE_NAME), { caption, disable_notification: true });
      await api.pinChatMessage(ownerId, sent.message_id, { disable_notification: true }).catch(e => console.error('Backup pin failed:', e.message));
      db.backupMsgId = sent.message_id; db.backupAt = Date.now();
      if (old && old !== sent.message_id) {
        // আগেরটি Unpin হয়ে একধাপ পুরোনো কপি হিসেবে থাকে; তার আগেরটি মুছে যায় (চ্যাট পরিচ্ছন্ন থাকে)
        await api.unpinChatMessage(ownerId, { message_id: old }).catch(() => {});
        db.prevBackupMsgId = old;
        if (older && older !== old && older !== sent.message_id) await api.deleteMessage(ownerId, older).catch(() => {});
      }
      lastHash = h; lastAt = Date.now(); dirty = false; lastError = '';
      return true;
    } catch (e) { lastError = e.message; console.error('Backup failed:', e.message); return false; }
    finally { busy = false; }
  }

  function schedule(urgent) {
    const wait = urgent ? URGENT_DELAY_MS : Math.max(FIRST_DELAY_MS, lastAt + MIN_INTERVAL_MS - Date.now());
    const at = Date.now() + wait;
    if (timer) { if (at >= timerAt - 500) return; clearTimeout(timer); timer = null; } // দ্রুতটি এলে আগের ধীর টাইমার সরে যায়
    timerAt = at;
    timer = setTimeout(async () => { timer = null; await flush(false); if (dirty && ready && !lockedReason) schedule(false); }, wait);
    timer.unref?.();
  }
  function markDirty(urgent = false) {
    dirty = true;
    if (!ready || lockedReason) return; // Restore শেষ না হওয়া পর্যন্ত বা লক থাকলে শুধু মনে রাখে
    schedule(Boolean(urgent));
  }
  // Restore-এর চেষ্টা শেষ — এখন থেকে Backup যাবে
  function start() { ready = true; if (dirty && !lockedReason) schedule(false); }
  function lock(reason) { lockedReason = String(reason || 'locked'); if (timer) { clearTimeout(timer); timer = null; } }
  function unlock() { lockedReason = ''; if (dirty && ready) schedule(false); }
  const isLocked = () => lockedReason;

  const status = () => lockedReason
    ? `⚠️ Backup বন্ধ রাখা হয়েছে (${lockedReason}) — পুরোনো Backup রক্ষার জন্য। /restore দিন।`
    : lastAt ? `শেষ Backup: ${new Date(lastAt).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })}` : `Backup এখনো হয়নি${lastError ? ' (ত্রুটি: ' + lastError + ')' : ''}`;
  return { restore, restoreFromDocument, flush, markDirty, start, lock, unlock, isLocked, status };
};
