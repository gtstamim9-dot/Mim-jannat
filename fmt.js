'use strict';
// v3.0.1 — ওয়েলকাম/বিদায় মেসেজ হুবহু সংরক্ষণ: ইউজারের পাঠানো ফরম্যাটিং (bold, quote, link, ইমোজি ইত্যাদি = entities)
// লেখার সঙ্গে অক্ষত রাখার ছোট সহায়ক। কিছু সংরক্ষণ করা না গেলে ঠিক কারণটা বলার জন্য whyFail।
const { render } = require('./studio');

const entsOf = msg => (msg && (msg.entities || msg.caption_entities)) || [];
const shiftEnts = (ents, by) => (ents || []).map(e => ({ ...e, offset: e.offset + by }));

// trim() করলে লেখা ও entities একসাথে মিলিয়ে নেয়
function trimFmt(text, entities) {
  const src = String(text || '');
  const lead = src.length - src.trimStart().length;
  const out = src.trim();
  const ents = [];
  for (const e of entities || []) {
    const s = Math.max(0, e.offset - lead), t = Math.min(out.length, e.offset + e.length - lead);
    if (t > s) ents.push({ ...e, offset: s, length: t - s });
  }
  return { text: out, entities: ents };
}

// head + লেখা + tail — লেখার entities-এর অবস্থান ঠিক রেখে
const wrapFmt = (head, text, entities, tail) => ({ text: head + text + tail, entities: shiftEnts(entities, head.length) });

// নতুন সদস্য যোগ হলে: placeholder বসিয়ে (ফরম্যাট অক্ষত); {name}-জাতীয় কিছু না থাকলে আগের মতোই শুরুতে মেনশন
function joinFmt(text, entities, users, chat, hasPh) {
  let r = render(text, entities, { users, chat });
  if (!hasPh) {
    const m = render('{mention}', [], { users, chat });
    r = { text: m.text + ' ' + r.text, entities: [...m.entities, ...shiftEnts(r.entities, m.text.length + 1)] };
  }
  return r;
}

// সংরক্ষণ/পাঠানো ব্যর্থ হলে ঠিক কারণ (বাংলায় ব্যাখ্যা + Telegram/সিস্টেমের আসল বার্তা)
function whyFail(e) {
  const rawMsg = String((e && (e.description || e.message)) || e || 'অজানা ত্রুটি');
  let hint = '';
  if (/too long/i.test(rawMsg)) hint = 'মেসেজটি Telegram-এর সীমার (৪০৯৬ অক্ষর) চেয়ে বড়।';
  else if (/custom.?emoji|emoji/i.test(rawMsg)) hint = 'মেসেজে এমন ইমোজি আছে যা বট দিয়ে পাঠানো যায় না।';
  else if (/entit|parse/i.test(rawMsg)) hint = 'মেসেজের কোনো ফরম্যাটিং Telegram বট দিয়ে পাঠাতে দিচ্ছে না।';
  else if (/ENOSPC/.test(rawMsg)) hint = 'সার্ভারের ডিস্কে জায়গা নেই।';
  else if (/EACCES|EPERM|EROFS/.test(rawMsg)) hint = 'সার্ভারের ডিস্কে লেখার অনুমতি নেই।';
  else if (/chat not found|bot was kicked|not enough rights|forbidden/i.test(rawMsg)) hint = 'বটের ওই চ্যাটে মেসেজ পাঠানোর অনুমতি নেই।';
  return { raw: rawMsg, hint, text: (hint ? hint + '\n' : '') + 'সঠিক কারণ: ' + rawMsg };
}

module.exports = { entsOf, shiftEnts, trimFmt, wrapFmt, joinFmt, whyFail, render };
