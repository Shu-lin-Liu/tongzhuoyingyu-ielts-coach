import { saveReport, previewReport, summaryFor, getTests, addWord } from "./lib/store.js";

function setup() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "add-word",
      title: "加入雅思单词本：%s",
      contexts: ["selection"]
    });
  });
}
chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);

// 右键菜单加词：顺便抓取单词所在的句子
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "add-word") return;
  let sentence = "";
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const sel = getSelection();
        const block = sel.anchorNode?.parentElement?.closest("p,li,td,div,span");
        const text = (block?.innerText || "").replace(/\s+/g, " ");
        const word = sel.toString().trim();
        return text.split(/(?<=[.!?])\s+/).find(s => s.toLowerCase().includes(word.toLowerCase())) || "";
      }
    });
    sentence = result || "";
  } catch {}
  const r = await addWord({ word: info.selectionText, sentence, source: tab?.title || "" });
  notifyTab(tab?.id, r);
});

function notifyTab(tabId, r) {
  if (!tabId) return;
  chrome.tabs.sendMessage(tabId, { type: "wordAdded", result: r }).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg.type === "preview") {
      const p = await previewReport(msg.report);
      reply({ ...p, summary: p.saved ? await summaryFor(p.saved) : null });
    }
    else if (msg.type === "saveReport") reply(await saveReport(msg.report, msg.opts));
    else if (msg.type === "addWord") reply(await addWord(msg));
    else if (msg.type === "open") {
      await chrome.tabs.create({ url: chrome.runtime.getURL(msg.page) });
      reply({ ok: true });
    } else reply({ ok: false });
  })();
  return true;
});
