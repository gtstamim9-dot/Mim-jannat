'use strict';
// v3.1.0 — ডেটার কাঠামো ঠিক রাখা।
// Backup থেকে ফিরিয়ে আনা ডেটা (বিশেষ করে পুরোনো ভার্সনের Backup) কোনো অংশ ছাড়া হলেও বট যেন কখনো ভেঙে না পড়ে।
// মডিউলগুলো চালু হওয়ার সময় নিজেদের অংশ বানিয়ে নেয়; কিন্তু Restore তার পরে হয়, তাই Restore-এর পর এটি আবার সব অংশ পূরণ করে দেয়।
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

function ensureShape(db) {
  for (const k of ['customReplies', 'conversations', 'convTimes', 'users', 'groups', 'groupSettings', 'forceJoin', 'globalSettings', 'welcomeSrc', 'mem', 'x', 'premium']) {
    if (!isObj(db[k])) db[k] = {};
  }
  if (!isObj(db.welcome)) db.welcome = {};
  if (typeof db.welcome.enabled !== 'boolean') db.welcome.enabled = true;
  if (typeof db.welcome.text !== 'string' || !db.welcome.text) db.welcome.text = 'আসসালামু আলাইকুম! 🌸\nআমাদের গ্রুপে তোমাকে স্বাগতম। সবার সঙ্গে সুন্দরভাবে কথা বলো এবং আনন্দে থাকো।';
  if (typeof db.forceJoin.enabled !== 'boolean') db.forceJoin.enabled = true;
  if (!Array.isArray(db.forceJoin.channels)) db.forceJoin.channels = [];
  if (!isObj(db.x.groups)) db.x.groups = {};
  if (!isObj(db.x.global)) db.x.global = {};
  if (!Array.isArray(db.x.packs)) db.x.packs = [];
  if (!isObj(db.premium.groups)) db.premium.groups = {};
  if (!Array.isArray(db.premium.schedules)) db.premium.schedules = [];
  if (!isObj(db.premium.templates)) db.premium.templates = {};
  if (!Array.isArray(db.botPhotos)) db.botPhotos = [];
  // Restore হওয়া কাজ "পাঠানো হচ্ছে" অবস্থায় আটকে থাকলে আবার না পাঠিয়ে নিরাপদে "অনিশ্চিত" চিহ্নিত হয়
  for (const job of db.premium.schedules) {
    if (job && job.status === 'sending') { job.status = 'uncertain'; job.lastError = 'Process stopped while delivery was in progress; manual review required.'; }
  }
  return db;
}

// ডেটার সংক্ষিপ্ত সারাংশ (Restore নিশ্চিত করার আগে Owner-কে দেখানোর জন্য)
function summarize(data) {
  const n = v => (isObj(v) ? Object.keys(v).length : Array.isArray(v) ? v.length : 0);
  return {
    users: n(data && data.users), groups: n(data && data.groups),
    conversations: n(data && data.conversations), memories: n(data && data.mem),
    channels: n(data && data.forceJoin && data.forceJoin.channels), photos: n(data && data.botPhotos),
    savedAt: data && data.backupAt ? Number(data.backupAt) : 0
  };
}

module.exports = { ensureShape, summarize };
