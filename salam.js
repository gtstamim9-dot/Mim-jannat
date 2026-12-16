'use strict';
// Salam replies: answers an Islamic greeting in the SAME language/script it was written in.
// allowedLangs: array of language codes enabled in the group (empty/undefined = every language).
const RULES = [
  { lang: 'ar', re: /السلام\s*عليكم/, reply: 'وعليكم السلام ورحمة الله وبركاته 🌸' },
  { lang: 'ur', re: /السلام\s*علیکم/, reply: 'وعلیکم السلام ورحمۃ اللہ وبرکاتہ 🌸' },
  { lang: 'hi', re: /(अस्?सलाम|असलाम|सलाम)\s*(ु|ो|ए|ओ)?\s*(अलैकुम|अलेकुम|आलैकुम|अलयकुम)/, reply: 'वालेकुम अस्सलाम! 🌸 कैसे हैं आप? 🤍' },
  { lang: 'bn', re: /(আস+ ?্?সালামু|আসসালামু|আসসালামুআলাইকুম|সালাম)/, reply: 'ওয়ালাইকুমুস সালাম! 🌸 কেমন আছেন? 🤍' },
  { lang: 'en', re: /(as+?[\s-]*sala+m+u?[\s-]*(a|'|’)?[\s-]*(la|a)[iy]?ku?m|assalam|salam+u?[\s-]*(a|')?la[iy]ku?m|\bsalam\b|\bsalaam\b)/i, reply: "Wa alaikum assalam! 🌸 How are you? 🤍" }
];
const ANSWERED = /(ওয়ালাইকুম|ওয়া আলাইকুম|walaikum|wa ?alaikum|wa ?alaykum|وعليكم|وعلیکم|वालेकुम)/i;
function salamReply(text, allowedLangs) {
  const t = String(text || '').normalize('NFKC').trim();
  if (!t || t.split(/\s+/).length > 6 || ANSWERED.test(t)) return null;
  const allow = Array.isArray(allowedLangs) && allowedLangs.length ? allowedLangs : null;
  for (const r of RULES) {
    if (r.re.test(t) && (!allow || allow.includes(r.lang))) return r.reply;
  }
  return null;
}
module.exports = { salamReply };
