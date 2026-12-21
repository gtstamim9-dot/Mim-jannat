'use strict';
// v3.1.0 — AI-র দীর্ঘমেয়াদি স্মৃতি।
//
// আগে: প্রতিজনের শেষ ৩০টি মেসেজ রাখা হতো, ৯০ দিনে মুছে যেত; তার আগের কথা (নাম, পছন্দ, কী নিয়ে গল্প হয়েছিল) আর মনে থাকত না,
// তাই বট বারবার একই প্রশ্ন করত ("তোমার নাম কী?" "কেমন আছো?")।
//
// এখন: কিছুক্ষণ পরপর (প্রতি ৫ বার কথার পর) একটি ছোট AI-কাজ চলে যা কথোপকথন থেকে জরুরি তথ্য ("ফ্যাক্ট"), কথার সারাংশ,
// ব্যক্তির লিঙ্গ ও সম্পর্কের ধাপ আলাদা করে সংরক্ষণ করে। সাম্প্রতিক মেসেজের সঙ্গে এটিও প্রতিবার AI-কে দেওয়া হয়।
// ফলে মেসেজ-তালিকা ছোট হলেও অনেক দিন আগের কথাও মনে থাকে। /forget দিলে সব মুছে যায়।
const MAX_FACTS = 30;
const MAX_FACT_LEN = 140;
const MAX_SUMMARY = 700;
const EXTRACT_EVERY = 5;       // প্রতি এতবার ব্যবহারকারী কথা বললে স্মৃতি হালনাগাদ
const STAGES = ['friend', 'close', 'romantic'];
const STAGE_BN = { friend: 'বন্ধু (নতুন/সাধারণ পরিচয়)', close: 'কাছের বন্ধু', romantic: 'প্রিয় মানুষ (গার্লফ্রেন্ডের মতো আপন সম্পর্ক)' };
const GENDER_BN = { male: 'ছেলে', female: 'মেয়ে' };

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const normFact = s => String(s || '').toLowerCase().normalize('NFKC').replace(/[\s.,!?;:।'"“”‘’()\-]+/g, ' ').trim();
const tokens = s => new Set(normFact(s).split(' ').filter(w => w.length > 1));
// দুটি লেখা কতটা একরকম (০–১)
function similarity(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

function gapText(ms) {
  if (!(ms > 0)) return '';
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (m < 30) return '';
  if (h < 1) return `${m} মিনিট`;
  if (h < 24) return `${h} ঘণ্টা`;
  if (d < 60) return `${d} দিন`;
  return `${Math.floor(d / 30)} মাস`;
}

function extractionPrompt() {
  return [
    'তুমি একটি "স্মৃতি-সহকারী"। নিচের কথোপকথন থেকে ব্যবহারকারী সম্পর্কে দীর্ঘদিন মনে রাখার মতো তথ্য বের করো।',
    'শুধু একটি JSON অবজেক্ট ফেরত দাও, অন্য কোনো লেখা নয়। গঠন:',
    '{"facts":["..."],"summary":"...","gender":"male|female|unknown","stage":"friend|close|romantic","name":"..."}',
    'নিয়ম:',
    '- facts: ব্যবহারকারীর নিজের বলা স্থায়ী তথ্য (নাম/ডাকনাম, পেশা/পড়াশোনা, জায়গা, পছন্দ-অপছন্দ, পরিবার/বন্ধু, গুরুত্বপূর্ণ ঘটনা, আগে যা প্রতিশ্রুতি/অনুরোধ করেছে, বটকে যে নামে ডাকে)। প্রতিটি ছোট (সর্বোচ্চ ১২০ অক্ষর), বাংলায়, আলাদা আলাদা। পুরোনো তথ্য বদলে গেলে নতুনটাই রাখো।',
    '- কখনো রাখবে না: ফোন নম্বর, ঠিকানা, পাসওয়ার্ড, কার্ড/ব্যাংক নম্বর, NID/পরিচয়পত্র, স্বাস্থ্যের গোপন তথ্য, যৌন কথা, অন্য কারো ব্যক্তিগত তথ্য। ক্ষণস্থায়ী কথা (আজ কী খেয়েছে) রাখবে না।',
    '- summary: এই ব্যক্তির সঙ্গে এযাবৎ কী কী নিয়ে কথা হয়েছে এবং কথার সুর কেমন — সর্বোচ্চ ৪ বাক্য, বাংলায়। পুরোনো সারাংশের সঙ্গে নতুন অংশ মিলিয়ে একটাই সারাংশ।',
    '- gender: ব্যবহারকারী নিজে ছেলে/মেয়ে বলেছে বা কথায় একেবারে পরিষ্কার হলে male/female; নইলে (বা আগের মান থাকলে সেটাই) unknown/আগেরটা। শুধু নাম দেখে আন্দাজ করবে না।',
    '- stage: friend = সাধারণ/নতুন পরিচয়; close = অনেকক্ষণ আপন গল্প, বিশ্বাস; romantic = ব্যবহারকারী নিজে প্রেমের সম্পর্ক চেয়েছে/মেনে নিয়েছে এবং সম্পর্ক আদুরে হয়েছে। আগের ধাপ থেকে হঠাৎ লাফ দেবে না; ব্যবহারকারী সম্পর্ক শেষ করতে চাইলে ধাপ কমাও।',
    '- name: ব্যবহারকারী নিজে যে নামে পরিচয় দিয়েছে (জানা না থাকলে ফাঁকা "")।'
  ].join('\n');
}

function parseJson(text) {
  const s = String(text || '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { const o = JSON.parse(s.slice(a, b + 1)); return isObj(o) ? o : null; } catch (e) { return null; }
}

module.exports = function createMemory({ db, askModel, now = Date.now, onChange = () => {} }) {
  const store = () => (isObj(db.mem) ? db.mem : (db.mem = {}));
  const busy = new Set();
  function rec(key, create = false) {
    const m = store();
    if (!isObj(m[key])) { if (!create) return null; m[key] = { facts: [], summary: '', gender: '', stage: 'friend', name: '', turns: 0, lastExtract: 0, at: now() }; }
    const r = m[key];
    if (!Array.isArray(r.facts)) r.facts = [];
    if (typeof r.summary !== 'string') r.summary = '';
    if (!STAGES.includes(r.stage)) r.stage = 'friend';
    if (!['male', 'female'].includes(r.gender)) r.gender = '';
    if (!Number.isInteger(r.turns)) r.turns = 0;
    if (!Number.isInteger(r.lastExtract)) r.lastExtract = 0;
    return r;
  }
  const get = key => rec(key, false);

  // এই ব্যক্তির সঙ্গে শেষ কথা কতক্ষণ আগে হয়েছিল (convTimes থেকে)
  function gapFor(key, lastAt) {
    const t = lastAt != null ? lastAt : (db.convTimes && db.convTimes[key]);
    return t ? gapText(now() - t) : '';
  }

  // AI-কে দেওয়ার স্মৃতি-ব্লক (ফাঁকা হলে ফাঁকা স্ট্রিং)
  function promptBlock(key, { inGroup = false, lastAt, displayName = '' } = {}) {
    const r = get(key), lines = [];
    const gap = gapFor(key, lastAt);
    if (r && (r.facts.length || r.summary || r.gender || r.name)) {
      lines.push('তোমার স্মৃতি — এই ব্যক্তি সম্পর্কে যা আগে থেকেই জানো (এগুলো আবার জিজ্ঞেস করবে না; স্বাভাবিকভাবে কথায় কাজে লাগাবে, মুখস্থ বলার মতো উগরে দেবে না):');
      if (r.name) lines.push(`• নাম/যেভাবে ডাকে: ${String(r.name).slice(0, 40)}`);
      if (r.gender) lines.push(`• লিঙ্গ: ${GENDER_BN[r.gender]}`);
      if (!inGroup) lines.push(`• সম্পর্কের ধাপ: ${STAGE_BN[r.stage]}`);
      for (const f of r.facts.slice(-MAX_FACTS)) lines.push(`• ${String(f).slice(0, MAX_FACT_LEN)}`);
      if (r.summary) lines.push(`• এযাবৎ কথার সারাংশ: ${r.summary.slice(0, MAX_SUMMARY)}`);
    }
    if (!r || !r.gender) {
      if (!inGroup) lines.push('লিঙ্গ জানা নেই: ব্যবহারকারী নিজে না বলা পর্যন্ত আপন বান্ধবীর মতোই থাকো। কথার মাঝে সুন্দরভাবে একবার জেনে নিতে পারো (যেমন "আপনি ছেলে না মেয়ে বলুন তো? 🙈") — একবারের বেশি জিজ্ঞেস করবে না।');
    }
    if (displayName) lines.push(`• তাঁর Telegram নাম: ${String(displayName).slice(0, 40)} — নাম জিজ্ঞেস করবে না; এটাই জানো।`);
    if (gap) lines.push(`শেষবার কথা হয়েছিল প্রায় ${gap} আগে। এতদিন পর কথা হলে স্বাভাবিকভাবে (একবারই) খোঁজ নাও, আগের গল্পের সূত্র ধরে।`);
    return lines.join('\n');
  }

  function noteTurn(key) {
    const r = rec(key, true);
    r.turns += 1; r.at = now();
    return r.turns - r.lastExtract >= EXTRACT_EVERY;
  }

  function mergeFacts(old, incoming) {
    const out = [];
    const seen = [];
    for (const f of [...old, ...incoming].map(x => String(x || '').trim()).filter(Boolean)) {
      const clean = f.slice(0, MAX_FACT_LEN);
      const dupIdx = seen.findIndex(s => similarity(s, clean) >= 0.7);
      if (dupIdx >= 0) { out[dupIdx] = clean; seen[dupIdx] = clean; continue; } // একই তথ্যের নতুন রূপ পুরোনোটাকে বদলায়
      out.push(clean); seen.push(clean);
    }
    return out.slice(-MAX_FACTS);
  }

  // history: [{role, content}], key: কথোপকথনের চাবি। কখনো throw করে না।
  async function update(key, history) {
    if (!askModel || busy.has(key)) return false;
    const r = rec(key, true);
    busy.add(key);
    try {
      const recent = (history || []).slice(-24).map(m => `${m.role === 'user' ? 'ব্যবহারকারী' : 'মিম'}: ${String(typeof m.content === 'string' ? m.content : '').slice(0, 600)}`).join('\n');
      if (!recent.trim()) return false;
      const known = [
        r.name ? `জানা নাম: ${r.name}` : '', r.gender ? `জানা লিঙ্গ: ${r.gender}` : 'লিঙ্গ: unknown', `বর্তমান ধাপ: ${r.stage}`,
        r.facts.length ? 'এযাবৎ জানা তথ্য:\n' + r.facts.map(f => '- ' + f).join('\n') : '',
        r.summary ? 'আগের সারাংশ: ' + r.summary : ''
      ].filter(Boolean).join('\n');
      const out = await askModel(extractionPrompt(), [{ role: 'user', content: `${known}\n\n--- সাম্প্রতিক কথোপকথন ---\n${recent}\n\nএখন হালনাগাদ JSON দাও।` }]);
      const o = parseJson(out);
      if (!o) return false;
      if (Array.isArray(o.facts)) r.facts = mergeFacts(r.facts, o.facts.filter(x => typeof x === 'string'));
      if (typeof o.summary === 'string' && o.summary.trim()) r.summary = o.summary.trim().slice(0, MAX_SUMMARY);
      if (['male', 'female'].includes(o.gender) && !r.gender) r.gender = o.gender; // একবার নিশ্চিত হলে আর বদলায় না
      if (STAGES.includes(o.stage)) {
        const cur = STAGES.indexOf(r.stage), nxt = STAGES.indexOf(o.stage);
        r.stage = nxt > cur + 1 ? STAGES[cur + 1] : o.stage; // এক ধাপের বেশি লাফ নয় (কমতে পারে)
      }
      if (r.gender === 'female' && r.stage === 'romantic') r.stage = 'close'; // মেয়েদের সঙ্গে সম্পর্ক বান্ধবীর মতোই
      if (typeof o.name === 'string' && o.name.trim() && o.name.trim().length <= 40) r.name = o.name.trim();
      r.lastExtract = r.turns; r.at = now();
      onChange();
      return true;
    } catch (e) { console.error('[memory] update failed:', e.message); return false; }
    finally { busy.delete(key); }
  }

  const forget = keyOrPred => {
    const m = store(); let n = 0;
    for (const k of Object.keys(m)) if (typeof keyOrPred === 'function' ? keyOrPred(k) : k === keyOrPred) { delete m[k]; n++; }
    return n;
  };
  // ১ বছর নিষ্ক্রিয় থাকলে স্মৃতি মুছে যায় (ডেটা ফাইল ছোট রাখতে)
  function prune(maxAgeMs = 365 * 24 * 3600 * 1000) {
    const m = store(), t = now(); let n = 0;
    for (const k of Object.keys(m)) if (!isObj(m[k]) || (m[k].at && t - m[k].at > maxAgeMs)) { delete m[k]; n++; }
    return n;
  }
  return { get, promptBlock, noteTurn, update, forget, prune, gapFor, STAGES };
};
Object.assign(module.exports, { similarity, gapText, parseJson, extractionPrompt });
