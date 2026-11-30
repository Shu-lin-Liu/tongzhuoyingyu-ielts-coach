import { getWords, putWords, addWord } from "./lib/store.js";
import { schedule, isDue, pickMode, today } from "./lib/logic.js";

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const defText = w => w.zh?.trim() || (w.defs?.[0] ? `${w.defs[0].pos ? `(${w.defs[0].pos}) ` : ""}${w.defs[0].en}` : "");
const FALLBACK_DEFS = [
  "(n.) a formal meeting for discussion", "(v.) to make something smaller", "(adj.) happening every year",
  "(n.) an amount of money paid in advance", "(v.) to examine something carefully", "(adj.) not certain or fixed",
  "(n.) a place where people live together", "(v.) to change gradually over time", "(adj.) relating to the environment"
];

let filter = "all";

// ---------- 发音 ----------
function speak(w) {
  if (w.audio) {
    const a = new Audio(w.audio);
    a.play().catch(() => tts(w.word));
  } else tts(w.word);
}
function tts(text) {
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const voices = speechSynthesis.getVoices();
  u.voice = voices.find(v => v.lang === "en-GB") || voices.find(v => v.lang.startsWith("en")) || null;
  u.lang = "en-GB";
  u.rate = 0.85;
  speechSynthesis.speak(u);
}

// ---------- 列表 ----------
async function renderList() {
  const words = await getWords();
  const all = Object.values(words).sort((a, b) => (a.due || "").localeCompare(b.due || "") || a.word.localeCompare(b.word));
  const dueN = all.filter(w => isDue(w)).length;
  $("#stats").innerHTML = `共 <b>${all.length}</b> 个 · 听力拼写 ${all.filter(w => w.type === "listen").length} · 阅读生词 ${all.filter(w => w.type === "read").length} · 今日待复习 <b>${dueN}</b>`;
  $("#startBtn").disabled = !dueN;
  $("#startBtn").textContent = dueN ? `开始今日复习（${dueN}）` : "今天复习完了";
  const shown = all.filter(w => filter === "all" || (filter === "due" ? isDue(w) : w.type === filter));
  $("#rows").innerHTML = shown.map(w => `
    <tr data-w="${esc(w.word)}">
      <td class="w"><button class="icon play" title="发音">🔊</button>${esc(w.word)}
        ${w.type === "listen" && w.sources?.length ? `<div class="en">拼成过：${esc([...new Set(w.sources.map(s => s.typed).filter(Boolean))].join(", "))}</div>` : ""}</td>
      <td><span class="tag">${w.type === "listen" ? "听力拼写" : "阅读生词"}</span></td>
      <td><input class="zh" value="${esc(w.zh || "")}" placeholder="填中文释义">
        ${w.defs?.[0] ? `<div class="en">${esc(defText({ defs: w.defs }))}</div>` : ""}</td>
      <td>${esc(w.due || today())}</td>
      <td>${w.wrongCount || 0}</td>
      <td><button class="icon del" title="删除">✕</button></td>
    </tr>`).join("") || `<tr><td colspan="6" class="hint">还没有单词。</td></tr>`;
}

$("#rows").addEventListener("click", async e => {
  const tr = e.target.closest("tr[data-w]");
  if (!tr) return;
  const words = await getWords();
  const w = words[tr.dataset.w];
  if (e.target.classList.contains("play")) speak(w);
  if (e.target.classList.contains("del") && confirm(`从单词本删除「${w.word}」？`)) {
    delete words[w.word];
    await putWords(words);
    renderList();
  }
});
$("#rows").addEventListener("change", async e => {
  if (!e.target.classList.contains("zh")) return;
  const key = e.target.closest("tr").dataset.w;
  const words = await getWords();
  words[key].zh = e.target.value.trim();
  await putWords(words);
});
document.querySelectorAll(".f").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll(".f").forEach(x => x.classList.toggle("active", x === b));
  filter = b.dataset.f;
  renderList();
}));
$("#addForm").addEventListener("submit", async e => {
  e.preventDefault();
  const v = $("#addInput").value.trim();
  if (!v) return;
  $("#addInput").value = "添加中…";
  await addWord({ word: v, source: "手动添加" });
  $("#addInput").value = "";
  renderList();
});

// ---------- 复习 ----------
let queue = [], done = 0, right = 0, total = 0;

async function startReview() {
  const words = await getWords();
  queue = shuffle(Object.values(words).filter(w => isDue(w))).map(w => ({ word: w.word, retry: false }));
  total = queue.length; done = 0; right = 0;
  if (!total) return;
  $("#review").classList.remove("hidden");
  $("#review").scrollIntoView({ behavior: "smooth" });
  next();
}
$("#startBtn").addEventListener("click", startReview);

function progress() {
  $("#progText").textContent = `${done}/${total}`;
  $("#progBar").style.width = `${Math.round((done / total) * 100)}%`;
}

async function next() {
  progress();
  if (!queue.length) return finish();
  const item = queue.shift();
  const words = await getWords();
  const w = words[item.word];
  if (!w) return next();
  let mode = pickMode(w);
  if (mode === "choose" && !defText(w)) mode = "define";
  ({ spell: askSpell, define: askDefine, choose: askChoose })[mode](w, words, ok => grade(w, item, ok));
}

async function grade(w, item, ok) {
  // 第一次作答才计入排期；答错的词本轮末尾再出一次
  if (!item.retry) {
    const words = await getWords();
    words[w.word] = schedule(words[w.word], ok);
    await putWords(words);
    done++;
    if (ok) right++;
    if (!ok) queue.push({ word: w.word, retry: true });
  }
  progress();
}

function nextBtn() {
  const b = document.createElement("button");
  b.className = "primary";
  b.textContent = "下一个 →";
  b.onclick = next;
  setTimeout(() => b.focus(), 0);
  return b;
}

// 1) 听音拼写
function askSpell(w, _words, cb) {
  $("#q").innerHTML = `
    <div class="qtype">听音拼写${w.sources?.[0]?.test ? ` · 来自 ${esc(w.sources[0].test)} 第 ${esc(w.sources[0].q)} 题` : ""}</div>
    <div class="row"><button id="play">🔊 再听一遍</button></div>
    <form class="answer row" id="f"><input type="text" id="ans" placeholder="听到的单词，回车提交" autocomplete="off" spellcheck="false"></form>
    <div id="res"></div>`;
  speak(w);
  $("#play").onclick = () => speak(w);
  $("#ans").focus();
  $("#f").onsubmit = e => {
    e.preventDefault();
    const typed = $("#ans").value.trim().toLowerCase();
    if (!typed) return;
    const ok = typed === w.word.toLowerCase();
    $("#ans").disabled = true;
    const prev = [...new Set((w.sources || []).map(s => s.typed).filter(Boolean))];
    $("#res").innerHTML = `<div class="result ${ok ? "ok" : "no"}">${ok ? "✓ 拼对了" : `✗ 正确拼写：<b>${esc(w.word)}</b>，你写的是 ${esc(typed)}`}
      ${prev.length ? `<div>之前拼成过：${esc(prev.join(", "))}</div>` : ""}
      ${defText(w) ? `<div>${esc(defText(w))}</div>` : ""}</div>`;
    $("#res").appendChild(nextBtn());
    cb(ok);
  };
}

// 2) 写释义（自评）
function askDefine(w, _words, cb) {
  $("#q").innerHTML = `
    <div class="qtype">写出释义</div>
    <div class="word">${esc(w.word)} <button class="icon" id="play">🔊</button></div>
    ${w.phonetic ? `<div class="phon">${esc(w.phonetic)}</div>` : ""}
    <textarea id="ans" placeholder="写出中文或英文释义，然后看答案"></textarea>
    <div class="row"><button id="show" class="primary">看答案</button></div>
    <div id="res"></div>`;
  $("#play").onclick = () => speak(w);
  $("#ans").focus();
  $("#show").onclick = () => {
    $("#show").remove();
    const defs = [w.zh ? `<li><b>${esc(w.zh)}</b></li>` : "", ...(w.defs || []).map(d => `<li>(${esc(d.pos)}) ${esc(d.en)}</li>`)].join("");
    $("#res").innerHTML = `<div class="result">${defs ? `<ul class="defs">${defs}</ul>` : "暂无词典释义，可在下方列表里补充中文。"}
      ${w.sentence || w.example ? `<div class="sentence">${highlight(w.sentence || w.example, w.word)}</div>` : ""}</div>
      <div class="row"><button id="yes" class="primary">✓ 写对了</button><button id="no">✗ 没写出来</button></div>`;
    const finish = ok => { $("#res .row").remove(); $("#res").appendChild(nextBtn()); cb(ok); };
    $("#yes").onclick = () => finish(true);
    $("#no").onclick = () => finish(false);
  };
}

// 3) 句子里选释义
function askChoose(w, words, cb) {
  const correct = defText(w);
  const pool = shuffle(Object.values(words).filter(x => x.word !== w.word).map(defText).filter(d => d && d !== correct));
  const distract = [...new Set(pool)].slice(0, 3);
  for (const d of shuffle([...FALLBACK_DEFS])) { if (distract.length >= 3) break; if (!distract.includes(d) && d !== correct) distract.push(d); }
  const opts = shuffle([correct, ...distract]);
  const sentence = w.sentence || w.example || "";
  $("#q").innerHTML = `
    <div class="qtype">句子里选释义</div>
    ${sentence ? `<div class="sentence">${highlight(sentence, w.word)}</div>` : `<div class="word">${esc(w.word)}</div>`}
    <div>句中的 <b>${esc(w.word)}</b> 是什么意思？ <button class="icon" id="play">🔊</button></div>
    <div class="opts">${opts.map((o, i) => `<button data-i="${i}">${String.fromCharCode(65 + i)}. ${esc(o)}</button>`).join("")}</div>
    <div id="res"></div>`;
  $("#play").onclick = () => speak(w);
  document.querySelectorAll(".opts button").forEach(b => b.onclick = () => {
    const ok = opts[b.dataset.i] === correct;
    document.querySelectorAll(".opts button").forEach(x => {
      x.disabled = true;
      if (opts[x.dataset.i] === correct) x.classList.add("right");
    });
    if (!ok) b.classList.add("wrong");
    $("#res").appendChild(nextBtn());
    cb(ok);
  });
}

function highlight(sentence, word) {
  const re = new RegExp(`\\b(${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\w*)`, "gi");
  return esc(sentence).replace(re, "<mark>$1</mark>");
}

function finish() {
  progress();
  const pct = total ? Math.round((right / total) * 100) : 0;
  $("#q").innerHTML = `<div class="done"><div class="big">今日复习完成</div><p>${total} 个词，首次答对 ${right} 个（${pct}%）。答错的词明天会再出现。</p></div>`;
  renderList();
}

speechSynthesis.getVoices();
renderList();
if (location.hash === "#review") startReview();
