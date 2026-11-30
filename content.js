// 同桌英语页面：自动读取报告、显示错题卡片；双击单词加入单词本
(() => {
  const NS = "iec";

  // ---------- 读取报告 ----------
  function parseReport() {
    const rows = [...document.querySelectorAll("table.list-table tbody tr")];
    if (!rows.length) return null;
    const items = rows.map(tr => {
      const td = tr.children;
      return {
        q: (td[0]?.innerText || "").trim(),
        correct: (td[1]?.innerText || "").trim(),
        mine: (td[2]?.innerText || "").trim(),
        ok: (td[3]?.innerText || "").includes("○") || (td[2]?.className || "").includes("answer-correct") && !(td[2]?.className || "").includes("answer-error")
      };
    }).filter(i => /^\d+$/.test(i.q));
    if (!items.length) return null;

    const text = document.body.innerText;
    const crumb = (text.match(/首页\s*>[^\n]*/) || [""])[0];
    const kind = (crumb.match(/【(听力|阅读|写作|口语)】/) || [])[1] || (document.title.includes("阅读") ? "阅读" : "听力");
    const skill = { 听力: "listening", 阅读: "reading", 写作: "writing", 口语: "speaking" }[kind];
    const name = (crumb.match(/C\s*\d+\s*Test\s*\d+/i) || [crumb.replace(/^.*>\s*/, "")])[0].trim();
    const label = s => {
      const el = [...document.querySelectorAll(".sr_t1")].find(e => e.textContent.includes(s));
      return el ? el.parentElement.innerText.replace(s, "").trim().split("\n")[0].trim() : "";
    };
    const timeUsed = label("做题用时");
    const scoreTxt = label("得分/做对");
    const m = scoreTxt.match(/([\d.]+)\s*分\s*\/\s*(\d+)\s*题/);
    const url = new URL(location.href);
    return {
      key: (url.searchParams.get("sIds") || url.pathname) + "|" + (url.searchParams.get("type") || ""),
      url: location.href,
      name,
      skill,
      pageText: document.body.textContent.replace(/\s+/g, " ").slice(0, 200000),
      timeUsed,
      band: m ? m[1] : "",
      correct: m ? +m[2] : items.filter(i => i.ok).length,
      total: items.length,
      items
    };
  }

  function waitForTable(tries = 30) {
    const r = parseReport();
    if (r) return send(r);
    if (tries > 0) setTimeout(() => waitForTable(tries - 1), 500);
  }

  let current = null;
  async function send(report) {
    current = report;
    const p = await chrome.runtime.sendMessage({ type: "preview", report });
    if (p.saved) renderCard(p.summary);
    else renderConfirm(p.test);
  }

  // ---------- 写入前确认：科目 + 可能判分过严的题 ----------
  function shell(title) {
    document.getElementById(`${NS}-card`)?.remove();
    const card = document.createElement("section");
    card.id = `${NS}-card`;
    card.setAttribute("aria-label", "雅思错题教练");
    card.innerHTML = `<header><b>${esc(title)}</b><button class="${NS}-min" title="收起">–</button></header><div class="${NS}-body"></div>`;
    document.body.appendChild(card);
    card.querySelector(`.${NS}-min`).onclick = () => card.classList.toggle(`${NS}-collapsed`);
    return card.querySelector(`.${NS}-body`);
  }
  function renderConfirm(test) {
    const body = shell("雅思错题教练 · 写入前确认");
    const doubt = test.wrong.filter(w => w.cause === "LN" || w.cause === "UK");
    body.innerHTML = `
      <div class="${NS}-score">${esc(test.test.replace(/ (听力|阅读)$/, ""))} · <b>${test.correct}/${test.total}</b>${test.band ? ` ≈ ${esc(test.band)}` : ""} · 错 ${test.wrong.length} 题</div>
      <div class="${NS}-step">1. 这套是：
        <span class="${NS}-seg">
          <button type="button" data-skill="listening" class="${test.skill === "listening" ? `${NS}-on` : ""}">听力</button>
          <button type="button" data-skill="reading" class="${test.skill === "reading" ? `${NS}-on` : ""}">阅读</button>
        </span>
        <span class="${NS}-detected">页面标题识别为${test.skill === "reading" ? "阅读" : "听力"}</span>
      </div>
      <div class="${NS}-step">2. 可能判分过严（勾选 = 按原书算对，不计入错题）：
        ${doubt.length ? `<ul class="${NS}-doubt">${doubt.map(w => `
          <li><label><input type="checkbox" data-q="${esc(w.q)}" ${w.cause === "LN" ? "checked" : ""}>
          <b>Q${esc(w.q)}</b> ${esc(w.mine)} <span class="${NS}-vs">（答案 ${esc(w.correct)}）</span>：${esc(w.note)}</label></li>`).join("")}</ul>`
          : `<div class="${NS}-meta">没有，全部按错题记录。</div>`}
      </div>
      <div class="${NS}-btns"><button class="${NS}-primary" id="${NS}-save">确认写入错题本</button></div>`;
    let skill = test.skill;
    body.querySelectorAll(`.${NS}-seg button`).forEach(b => b.onclick = () => {
      skill = b.dataset.skill;
      body.querySelectorAll(`.${NS}-seg button`).forEach(x => x.classList.toggle(`${NS}-on`, x === b));
    });
    body.querySelector(`#${NS}-save`).onclick = async () => {
      if (skill !== current.skill) {
        const a = current.skill === "reading" ? "阅读" : "听力", b = skill === "reading" ? "阅读" : "听力";
        if (!confirm(`页面标题显示这是${a}，确定按${b}写入错题本吗？`)) return;
      }
      const lenient = {};
      body.querySelectorAll("input[data-q]").forEach(cb => { lenient[cb.dataset.q] = cb.checked; });
      const res = await chrome.runtime.sendMessage({ type: "saveReport", report: current, opts: { skill, lenient } });
      renderCard(res);
    };
  }

  // ---------- 页面卡片（Claude in Chrome 读页面时也能读到这里的累计数据）----------
  function esc(s) {
    return String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }
  function renderCard({ test, sum, conclusion, added, due, wordCount, target }) {
    const kind = test.skill === "reading" ? "阅读" : "听力";
    const body = shell(`雅思错题教练 · ${kind}错题本`);
    const lenient = test.wrong.filter(w => w.cause === "LN");
    const rows = sum.rows.map(r =>
      `<tr><td>${esc(r.name)}</td><td>${esc(r.curQs.join(", ") || "-")}</td><td>${r.cur}</td><td>${r.all}${r.share != null ? `（${r.share}%）` : ""}</td></tr>`
    ).join("");
    const secs = sum.sections.map(s => `${s.name} ${s.correct}/${s.total}`).join(" · ");
    body.innerHTML = `
        <div class="${NS}-score">${esc(test.test)} · <b>${test.correct}/${test.total}</b>${test.band ? ` ≈ ${esc(test.band)}` : ""}${sum.gap != null ? ` · 距 ${esc(target)} 差 <b>${sum.gap}</b> 题` : ""}</div>
        <div class="${NS}-secs">${esc(secs)}</div>
        <div class="${NS}-concl">${esc(conclusion)}</div>
        <table>
          <thead><tr><th>错因</th><th>本套题号</th><th>本套</th><th>累计（占比）</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        ${lenient.length ? `<div class="${NS}-meta">按原书算对、未计入：${lenient.map(w => `Q${esc(w.q)}（${esc(w.note)}）`).join("；")}</div>` : ""}
        <div class="${NS}-meta">${kind}已累计 ${sum.testsCount} 套 · 真实错题累计 ${sum.realAll} 题${added ? ` · 新增 ${added} 个拼写错词` : ""}</div>
        <div class="${NS}-btns">
          <button data-open="wordbook.html">单词本（${due} 个待复习 / 共 ${wordCount}）</button>
          <button data-open="sidepanel.html">错题柱状图</button>
          <button id="${NS}-redo">重新确认</button>
        </div>`;
    body.querySelector(`#${NS}-redo`).onclick = async () => {
      const p = await chrome.runtime.sendMessage({ type: "preview", report: current });
      renderConfirm(p.test);
    };
    body.querySelectorAll("[data-open]").forEach(b => {
      b.onclick = () => chrome.runtime.sendMessage({ type: "open", page: b.dataset.open });
    });
  }

  // ---------- 双击加词 ----------
  let bubble;
  function hideBubble() { bubble?.remove(); bubble = null; }
  function sentenceAround(word) {
    const sel = getSelection();
    const block = sel.anchorNode?.parentElement?.closest("p,li,td,div,span");
    const text = (block?.innerText || "").replace(/\s+/g, " ");
    return text.split(/(?<=[.!?])\s+/).find(s => s.toLowerCase().includes(word.toLowerCase())) || "";
  }
  document.addEventListener("dblclick", e => {
    if (e.target.closest(`#${NS}-card`)) return;
    const word = getSelection().toString().trim();
    if (!/^[A-Za-z][A-Za-z'-]{1,30}$/.test(word)) return;
    const sentence = sentenceAround(word);
    hideBubble();
    bubble = document.createElement("button");
    bubble.className = `${NS}-bubble`;
    bubble.textContent = `＋ 加入单词本：${word}`;
    bubble.style.left = `${e.pageX + 8}px`;
    bubble.style.top = `${e.pageY + 12}px`;
    bubble.onmousedown = ev => ev.preventDefault();
    bubble.onclick = async () => {
      bubble.textContent = "添加中…";
      const r = await chrome.runtime.sendMessage({ type: "addWord", word, sentence, source: document.title });
      toast(r);
      hideBubble();
    };
    document.body.appendChild(bubble);
    setTimeout(hideBubble, 4000);
  });
  document.addEventListener("mousedown", e => { if (bubble && e.target !== bubble) hideBubble(); });

  function toast(r) {
    const t = document.createElement("div");
    t.className = `${NS}-toast`;
    t.textContent = r?.ok ? (r.existed ? `「${r.entry.word}」已在单词本里` : `已加入单词本：${r.entry.word}`) : (r?.msg || "添加失败");
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2200);
  }
  chrome.runtime.onMessage.addListener(msg => { if (msg.type === "wordAdded") toast(msg.result); });

  waitForTable();
})();
