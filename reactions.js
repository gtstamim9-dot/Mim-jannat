'use strict';
// v3.1.0 — রিঅ্যাকশন।
//  • গ্রুপ ও চ্যানেলে প্রতিটি মেসেজে রিঅ্যাক্ট (ON/OFF করা যায়: গ্রুপে /react on|off বা /settings, চ্যানেলে পোস্টে /react on|off)।
//  • ইনবক্সে (প্রাইভেট) কিছু কিছু মেসেজে: ভাব মিললে সবসময়, নইলে মাঝে মাঝে।
//  • ইমোজি লেখার ভাব বা মিডিয়ার ধরন অনুযায়ী বাছা হয়; পরপর একই ইমোজি এড়ানো হয়।
//  • সব ইমোজি Telegram-এর অনুমোদিত রিঅ্যাকশন তালিকার ভেতরে।
const { moodOf } = require('./stickers');

const MOODS = [
  [/(আলহামদুলিল্লাহ|মাশা ?আল্লাহ|সুবহান|ইনশা ?আল্লাহ|সালাম|জুম্মা|রমজান|ঈদ|দোয়া|আমিন|alhamdulillah|mashallah|assalam|salam)/i, ['❤', '🙏', '🥰']],
  [/(ধন্যবাদ|থ্যাং|thank|জাযাকাল্লাহ|শুকরিয়া)/i, ['🙏', '🤗', '❤']],
  [/(কষ্ট|মন খারাপ|কান্না|অসুস্থ|ইন্নালিল্লাহ|মারা গে|মৃত্যু|sad|😢|😭|💔)/i, ['😢', '🙏']],
  [/(হাহা|হিহি|মজা|হাসি|lol|haha|😂|🤣)/i, ['🤣', '😁']],
  [/(অভিনন্দন|জন্মদিন|পাস করেছি|congrat|happy birthday|🎉)/i, ['🎉', '👏', '🤩']],
  [/(ভালোবাসি|ভালবাসি|সুন্দর|কিউট|love|cute|nice|❤|😍|🥰|প্রিয়)/i, ['🥰', '😍', '❤', '😘']],
  [/(শুভ ?(সকাল|রাত্রি|সন্ধ্যা|দুপুর)|good ?(morning|night|evening)|গুড ?(মর্নিং|নাইট))/i, ['❤', '🥰', '🤗']]
];
const STICKER_MOOD = {
  love: ['❤', '🥰', '😍', '😘'], cute: ['🥰', '😍', '🤗'], happy: ['👍', '🎉', '🔥', '🤩'], laugh: ['🤣', '😁'],
  shy: ['🙈', '🥰'], surprise: ['😱', '🤯', '🤔'], sleepy: ['😴'], pray: ['🙏', '❤'], wave: ['🤝', '👍', '❤'],
  angry: ['😢', '🤔'], sad: ['😢', '🙏'], annoyed: ['🤔'], unknown: ['❤', '👍', '🥰']
};
const MEDIA = [
  ['photo', ['😍', '🔥', '🥰', '🤩', '👍']], ['video', ['🔥', '🤩', '👍', '😍']], ['video_note', ['🥰', '👍', '❤']],
  ['voice', ['🥰', '👍', '❤']], ['audio', ['👍', '🔥', '❤']], ['animation', ['😁', '🔥', '🤣']],
  ['document', ['👍', '👌', '🙏']], ['poll', ['👍', '🤔']], ['location', ['👀', '👍']], ['contact', ['👍']]
];
const GENERAL = ['❤', '👍', '🔥', '🥰', '👏', '😍', '💯', '🤩'];
const FALLBACK = ['❤', '👍'];
// Telegram-এর অনুমোদিত রিঅ্যাকশনের যে অংশ এই ফাইল ব্যবহার করে (অন্যগুলো কখনো যাবে না)
const ALLOWED = new Set(['❤', '👍', '🔥', '🥰', '👏', '😁', '🎉', '🤩', '🙏', '👌', '😍', '💯', '🤣', '😢', '😭', '😱', '🤯', '🙈', '😇', '🤗', '🤝', '😘', '💋', '😴', '🤔', '💘', '😎', '🏆', '👀']);

const lastByChat = new Map();
const pickFrom = (arr, random) => arr[Math.floor(random() * arr.length)];

// scope: 'private' | 'group' | 'channel'. ফেরত: ইমোজি অথবা null (এই মেসেজে রিঅ্যাক্ট নয়)
function choose(msg, { scope = 'group', chatId = '', random = Math.random } = {}) {
  if (!msg) return null;
  const text = `${msg.text || msg.caption || ''}`;
  let pool = null;
  if (msg.sticker) pool = STICKER_MOOD[moodOf(msg.sticker)] || STICKER_MOOD.unknown;
  if (!pool && text) for (const [re, set] of MOODS) if (re.test(text)) { pool = set; break; }
  if (!pool) for (const [k, set] of MEDIA) if (msg[k]) { pool = set; break; }
  if (!pool) {
    // ইনবক্সে ভাব না মিললে মাঝে মাঝে; গ্রুপ/চ্যানেলে সব মেসেজে
    if (scope === 'private' && random() >= 0.3) return null;
    pool = GENERAL;
  }
  const ok = pool.filter(e => ALLOWED.has(e));
  const list = ok.length ? ok : GENERAL;
  const last = lastByChat.get(String(chatId));
  let emoji = pickFrom(list, random);
  for (let i = 0; i < 3 && emoji === last && list.length > 1; i++) emoji = pickFrom(list, random);
  if (chatId !== '') { lastByChat.delete(String(chatId)); lastByChat.set(String(chatId), emoji); if (lastByChat.size > 1000) lastByChat.delete(lastByChat.keys().next().value); }
  return emoji;
}
module.exports = { choose, MOODS, FALLBACK, ALLOWED };
