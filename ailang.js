'use strict';
// v3.0 — "এখন থেকে আমার সাথে X ভাষায় কথা বলো" চিনে নেওয়া।
// এটি শুধু AI-র কথার ভাষা বদলায়; বটের মেনু/বাটন/বার্তা বদলায় না (সেগুলো /lang-এ বাছা ভাষাতেই থাকে)।
const NAMES = {
  bn: 'Bengali (Bangla)', en: 'English', hi: 'Hindi', ur: 'Urdu', ar: 'Arabic',
  banglish: 'Banglish (Bengali written in English letters)', tr: 'Turkish', es: 'Spanish', fr: 'French', id: 'Indonesian', ms: 'Malay', ne: 'Nepali', ta: 'Tamil', fa: 'Persian', de: 'German', ru: 'Russian', zh: 'Chinese', ja: 'Japanese', ko: 'Korean'
};
const WORDS = [
  ['banglish', /banglish|বাংলিশ/i],
  ['bn', /বাংলা|বাঙালি|bangla|bengali|bangali/i],
  ['en', /ইংলিশ|ইংরেজি|ইংরাজি|english|inglish/i],
  ['hi', /হিন্দি|हिन्दी|हिंदी|hindi/i],
  ['ur', /উর্দু|اردو|urdu/i],
  ['ar', /আরবি|আরবী|عربي|العربية|arabic|arbi/i],
  ['tr', /তুর্কি|turkish/i], ['es', /স্প্যানিশ|spanish/i], ['fr', /ফ্রেঞ্চ|french/i], ['id', /ইন্দোনেশিয়ান|indonesian/i],
  ['ms', /মালয়|malay/i], ['ne', /নেপালি|nepali/i], ['ta', /তামিল|tamil/i], ['fa', /ফার্সি|persian|farsi/i], ['de', /জার্মান|german/i],
  ['ru', /রাশিয়ান|russian/i], ['zh', /চাইনিজ|chinese/i], ['ja', /জাপানি|japanese/i], ['ko', /কোরিয়ান|korean/i]
];
// কথা বলা/লেখা/উত্তর দেওয়ার অনুরোধ (অনুবাদ-প্রশ্ন "X-কে ইংরেজিতে কী বলে" নয়)
const ASK_BN = /(কথা\s*(?:বল|কও|কই)|বলবে|বলুন|বলো|বলো\s*না|লিখো|লেখো|লিখবে|উত্তর\s*দাও|রিপ্লাই\s*দাও|চ্যাট\s*কর)/;
const ASK_EN = /\b(talk|speak|chat|reply|respond|answer|write|converse|bolo|kotha)\b/i;
const ASK_HI = /(बात\s*करो|बोलो|बोलिए|जवाब\s*दो)/;
const ASK_UR = /(بات\s*کرو|بولو|جواب\s*دو)/;
const ASK_AR = /(تكلم|تحدث|رد\s*علي)/;
const TRANSLATE_Q = /(কী|কি|কিভাবে|কীভাবে)\s*বলে|মানে\s*কি|মানে\s*কী|how (?:do|to) (?:you )?say|translate|অনুবাদ/i;
const NEGATE = /(বলো\s*না|বলবে\s*না|বলিও\s*না|কথা\s*বলো\s*না|don't|do not|stop)/i;
const RESET = /(ডিফল্ট\s*ভাষা|আগের\s*ভাষায়\s*ফিরে|reset\s*(?:the\s*)?language|default\s*language)/i;

// ফেরত: null (অনুরোধ নয়) | { clear: true } | { lang: 'en' }
function detect(text) {
  const s = String(text || '').trim();
  if (!s || s.length > 160 || s.startsWith('/')) return null;
  if (RESET.test(s)) return { clear: true };
  if (TRANSLATE_Q.test(s)) return null;
  const ask = ASK_BN.test(s) || ASK_EN.test(s) || ASK_HI.test(s) || ASK_UR.test(s) || ASK_AR.test(s);
  if (!ask) return null;
  const hit = WORDS.find(([, re]) => re.test(s));
  if (!hit) return null;
  if (NEGATE.test(s) && !/(বলো|বলুন|বলবে)\s*$/.test(s) ) return null;
  return { lang: hit[0] };
}
const nameOf = code => NAMES[code] || null;
module.exports = { detect, nameOf, NAMES };
