// 纯逻辑：错因归类、统计、复习排期。不依赖浏览器，可单独测试。

export const CAUSES = {
  SP: "拼写/词形",
  IN: "不完整/多写",
  MS: "听错/理解错",
  MC: "选择题干扰",
  TF: "判断题逻辑",
  NA: "未作答",
  UK: "待判断",
  LN: "可能判分过严"
};
// 不计入真实错题的类别
export const NOT_REAL = new Set(["LN"]);

const ARTICLES = new Set(["a", "an", "the"]);
// 少写或多写这些修饰词，原书通常也算对
const SOFT = new Set(["approximately", "about", "around", "roughly", "nearly", "almost", "only", "just", "some", "very"]);
const TF_SET = new Set(["true", "false", "not given", "yes", "no", "t", "f", "ng", "y", "n"]);

export function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

export function tokens(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/[^a-z0-9.' ]+/g, " ")
    .replace(/(^|\s)\.|\.(\s|$)/g, " ")
    .split(/\s+/)
    .filter(t => t && !ARTICLES.has(t));
}
const stem = w => w.replace(/(ies)$/, "y").replace(/(es|s)$/, "");
const isChoice = s => /^[A-Z]{1,5}$/.test(String(s).replace(/[\s,]/g, ""));

function rawTokens(s) {
  return String(s || "").toLowerCase().replace(/(\d),(\d)/g, "$1$2").replace(/[^a-z0-9.' ]+/g, " ").split(/\s+/).filter(Boolean);
}
function softNote(alt, mine) {
  const ra = rawTokens(alt), rm = rawTokens(mine);
  const missing = ra.filter(t => !rm.includes(t)), extra = rm.filter(t => !ra.includes(t));
  const parts = [];
  if (missing.length) parts.push(`少了 ${missing.join(" ")}`);
  if (extra.length) parts.push(`多了 ${extra.join(" ")}`);
  return parts.length ? `只是${parts.join("，")}` : "只是大小写或标点不同";
}

function classifyOne(alt, mine) {
  const ta = tokens(alt), tm = tokens(mine);
  if (ta.join(" ") === tm.join(" ")) return { cause: "LN", note: softNote(alt, mine) };
  const hard = a => a.filter(t => !SOFT.has(t));
  if (hard(ta).length && hard(ta).join(" ") === hard(tm).join(" ")) return { cause: "LN", note: softNote(alt, mine) };
  const sa = ta.map(stem), sm = tm.map(stem);
  if (sa.join(" ") === sm.join(" ")) return { cause: "SP", pairs: pairsOf(ta, tm) };
  const setA = new Set(sa), setM = new Set(sm);
  const mInA = sm.every(t => setA.has(t)), aInM = sa.every(t => setM.has(t));
  if ((mInA || aInM) && sa.length !== sm.length) return { cause: "IN" };
  if (ta.length === tm.length) {
    const diffs = ta.map((a, i) => [a, tm[i]]).filter(([a, b]) => a !== b);
    const allSmall = diffs.every(([a, b]) => lev(a, b) <= Math.max(2, Math.ceil(0.4 * Math.max(a.length, b.length))));
    return allSmall ? { cause: "SP", pairs: diffs } : { cause: "MS" };
  }
  const overlap = sm.filter(t => setA.has(t)).length;
  return overlap ? { cause: "UK", note: "意思可能等价，请对照原书答案" } : { cause: "MS" };
}
function pairsOf(ta, tm) {
  return ta.map((a, i) => [a, tm[i]]).filter(([a, b]) => b !== undefined && a !== b);
}

const RANK = { LN: 0, SP: 1, IN: 2, UK: 3, MS: 4 };
// 返回 { cause, pairs }，pairs 是 [正确词, 我写的词] 的拼写错误
export function classify(correct, mine) {
  const m = String(mine || "").trim();
  if (!m || m === "-") return { cause: "NA" };
  const c = String(correct || "").trim();
  const alts = c.split("/").map(s => s.trim()).filter(Boolean);
  if (alts.length && alts.every(isChoice)) return { cause: "MC" };
  if (alts.some(a => TF_SET.has(a.toLowerCase()))) return { cause: "TF" };
  let best = null;
  for (const alt of alts.length ? alts : [c]) {
    const r = classifyOne(alt, m);
    if (!best || RANK[r.cause] < RANK[best.cause]) best = r;
  }
  return best;
}

// 拼写错误里真正拼错的单词（不含只是单复数不同）
export function misspelledWords(pairs = []) {
  return pairs.filter(([a, b]) => a && b && stem(a) !== stem(b) && /^[a-z']+$/.test(a));
}

// ---------- 题型 ----------
const QTYPE_RULES = [
  [/Choose\s+(TWO|THREE|FOUR)|letters?,?\s*A\s*[-–]\s*[E-Z]/i, "多选"],
  [/Choose the correct letter/i, "单选"],
  [/Label the (map|plan|diagram)|on the (map|plan)/i, "地图/图表"],
  [/TRUE[\s\S]{0,20}FALSE[\s\S]{0,20}NOT GIVEN/i, "判断题 T/F/NG"],
  [/YES[\s\S]{0,20}NO[\s\S]{0,20}NOT GIVEN/i, "判断题 Y/N/NG"],
  [/heading/i, "段落标题"],
  [/Which paragraph|contains the following information/i, "段落信息匹配"],
  [/Match|matching|Write the correct letter|list of/i, "配对"],
  [/Complete the (form|notes|table)/i, "表格/笔记填空"],
  [/Complete the (sentences?)/i, "句子填空"],
  [/Complete the summary/i, "摘要填空"],
  [/Complete the (flow-?\s?chart|diagram)/i, "流程图填空"],
  [/Answer the questions|short answer/i, "简答"]
];
// 从页面全文里找「Questions 5-7 + 题目说明」，得到 题号 → 题型
export function detectQTypes(text) {
  const map = {};
  const re = /Questions?\s*(\d+)\s*[-–—]\s*(\d+)/g;
  const found = [];
  let m;
  while ((m = re.exec(text))) {
    const body = text.slice(re.lastIndex, re.lastIndex + 240).replace(/\s+/g, " ").trim();
    if (/^Questions?\s*\d/i.test(body)) continue; // Section 级别的总标题
    const own = body.split(/Questions?\s*\d+\s*[-–—]/i)[0].slice(0, 160);
    const rule = QTYPE_RULES.find(([r]) => r.test(own));
    if (rule) found.push([+m[1], +m[2], rule[1]]);
  }
  found.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0])); // 先大范围，后小范围覆盖
  for (const [a, b, t] of found) for (let q = a; q <= b; q++) map[q] = t;
  return map;
}
export function qtypeFallback(correct) {
  const alts = String(correct).split("/").map(s => s.trim());
  if (alts.every(isChoice)) return alts.some(a => a.replace(/\s/g, "").length > 1) ? "多选" : "单选/配对";
  if (alts.some(a => TF_SET.has(a.toLowerCase()))) return "判断题";
  return "填空";
}

export function sectionOf(q, skill) {
  const n = parseInt(q, 10);
  if (skill === "reading") return n <= 13 ? "P1" : n <= 26 ? "P2" : "P3";
  return "S" + Math.min(4, Math.ceil(n / 10));
}

export const NEED = {
  listening: { 6: 23, 6.5: 26, 7: 30, 7.5: 32, 8: 35, 8.5: 37 },
  reading: { 6: 23, 6.5: 27, 7: 30, 7.5: 33, 8: 35, 8.5: 37 }
};

// 统计：本套 + 累计
export function summarize(test, allTests, target = 7.5) {
  const count = list => {
    const c = {};
    list.forEach(w => { c[w.cause] = (c[w.cause] || 0) + 1; });
    return c;
  };
  const cur = count(test.wrong);
  const all = count(allTests.flatMap(t => t.wrong));
  const realCur = test.wrong.filter(w => !NOT_REAL.has(w.cause)).length;
  const realAll = allTests.flatMap(t => t.wrong).filter(w => !NOT_REAL.has(w.cause)).length;
  const rows = Object.keys(CAUSES)
    .filter(k => cur[k] || all[k])
    .map(k => ({
      code: k,
      name: CAUSES[k],
      cur: cur[k] || 0,
      curQs: test.wrong.filter(w => w.cause === k).map(w => w.q),
      all: all[k] || 0,
      share: NOT_REAL.has(k) || !realAll ? null : Math.round(((all[k] || 0) / realAll) * 100)
    }))
    .sort((a, b) => (NOT_REAL.has(a.code) - NOT_REAL.has(b.code)) || b.cur - a.cur || b.all - a.all);
  const top = rows.filter(r => !NOT_REAL.has(r.code) && r.code !== "UK" && r.cur > 0).slice(0, 2);
  const topN = top.reduce((s, r) => s + r.cur, 0);
  const need = (NEED[test.skill] || {})[parseFloat(target)];
  const sections = {};
  test.items.forEach(it => {
    const s = sectionOf(it.q, test.skill);
    sections[s] = sections[s] || { name: s, correct: 0, total: 0 };
    sections[s].total++;
    if (it.ok) sections[s].correct++;
  });
  return {
    rows,
    realCur,
    realAll,
    top,
    topN,
    topShare: realCur ? Math.round((topN / realCur) * 100) : 0,
    gap: need != null && test.correct != null ? Math.max(0, need - test.correct) : null,
    sections: Object.values(sections),
    testsCount: allTests.length
  };
}

export function conclusion(sum) {
  if (!sum.top.length) return "本套没有可归类的真实错题。";
  const names = sum.top.map(r => `${r.name}（${r.cur}）`).join(" + ");
  return `最该先补：${names}，共 ${sum.topN} 题，占本套真实错题 ${sum.topShare}%。`;
}

// ---------- 复习排期（Leitner 盒子）----------
export const INTERVALS = [0, 1, 2, 4, 7, 15, 30];
export function today(d = new Date()) {
  const z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function addDays(dateStr, n) {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + n);
  return today(d);
}
export function schedule(word, correct, on = today()) {
  const box = correct ? Math.min((word.box || 0) + 1, INTERVALS.length - 1) : 0;
  return {
    ...word,
    box,
    due: addDays(on, correct ? INTERVALS[box] : 1),
    reviews: (word.reviews || 0) + 1,
    wrongCount: (word.wrongCount || 0) + (correct ? 0 : 1),
    lastReview: on
  };
}
export const isDue = (w, on = today()) => !w.due || w.due <= on;

// 复习题型：听力拼写词 → 听音拼写；阅读词 → 随机「写释义」或「句子选释义」
export function pickMode(word, rand = Math.random) {
  if (word.type === "listen") return "spell";
  return rand() < 0.5 ? "define" : "choose";
}

// ---------- 柱状图数据：某一科（听力/阅读）所有已确认的套题 ----------
export function chartData(tests, skill) {
  const list = tests.filter(t => t.skill === skill);
  const byType = {}, byCause = {};
  for (const t of list) {
    for (const it of t.items) {
      const k = it.qtype || "未识别";
      byType[k] = byType[k] || { name: k, wrong: 0, total: 0 };
      byType[k].total++;
    }
    for (const w of t.wrong) {
      if (NOT_REAL.has(w.cause)) continue;
      const k = w.qtype || "未识别";
      byType[k] = byType[k] || { name: k, wrong: 0, total: 0 };
      byType[k].wrong++;
      byCause[w.cause] = byCause[w.cause] || { code: w.cause, name: CAUSES[w.cause], wrong: 0 };
      byCause[w.cause].wrong++;
    }
  }
  const realAll = Object.values(byCause).reduce((s, c) => s + c.wrong, 0);
  return {
    tests: list.length,
    realAll,
    byType: Object.values(byType).map(x => ({ ...x, rate: x.total ? Math.round((x.wrong / x.total) * 100) : 0 })).sort((a, b) => b.rate - a.rate || b.wrong - a.wrong),
    byCause: Object.values(byCause).map(x => ({ ...x, share: realAll ? Math.round((x.wrong / realAll) * 100) : 0 })).sort((a, b) => b.wrong - a.wrong)
  };
}
export function wrongItems(tests, skill, { cause, qtype } = {}) {
  return tests.filter(t => t.skill === skill).flatMap(t => t.wrong
    .filter(w => !NOT_REAL.has(w.cause) && (!cause || w.cause === cause) && (!qtype || (w.qtype || "未识别") === qtype))
    .map(w => ({ ...w, test: t.test, date: t.date, url: t.url })));
}
