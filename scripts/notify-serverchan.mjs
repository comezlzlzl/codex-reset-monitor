#!/usr/bin/env node
// Push newly detected reset signals to WeChat via Server酱 Turbo.
// Runs inside the Monitor X for reset workflow, after the monitor step.
// No extra dependencies: Node 22 built-in fetch + stdlib only.

import { readFile, writeFile } from "node:fs/promises";

const key = process.env.SERVERCHAN_SENDKEY?.trim();
const feedPath = process.env.FEED_PATH || "runtime/feed.xml";
const sentPath = process.env.SENT_PATH || "runtime/wechat-sent.json";

if (!key) {
  console.log("SERVERCHAN_SENDKEY not set; skipping WeChat push.");
  process.exit(0);
}

async function push(title, desp) {
  const body = new URLSearchParams({ title, desp });
  let response;
  try {
    response = await fetch(`https://sctapi.ftqq.com/${key}.send`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new Error(`Server酱 request failed: ${error instanceof Error ? error.message : error}`);
  }
  if (!response.ok) throw new Error(`Server酱 HTTP ${response.status}`);
  const result = await response.json().catch(() => ({}));
  if (result.code !== 0) throw new Error(`Server酱 rejected push: code ${result.code}`);
}

if (process.env.WECHAT_TEST === "true") {
  await push(
    "✅ 重置监控已接通",
    "### 测试消息\n\nCodex / Antigravity 重置公告监控已配置成功。\n\n" +
      "当 @thsottiaux 或 @_mohansolo 发布重置公告时，这条通道会推送提醒。",
  );
  console.log("WeChat test message sent.");
  process.exit(0);
}

const decode = (s) => s
  .replaceAll("&lt;", "<")
  .replaceAll("&gt;", ">")
  .replaceAll("&quot;", '"')
  .replaceAll("&#039;", "'")
  .replaceAll("&amp;", "&");

const pick = (block, tag) => {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return m ? decode(m[1].trim()) : "";
};

let feed;
try {
  feed = await readFile(feedPath, "utf8");
} catch {
  console.log(`Feed not found at ${feedPath}; skipping.`);
  process.exit(0);
}

const items = [...feed.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((m) => {
  const block = m[1];
  return {
    guid: pick(block, "guid"),
    title: pick(block, "title"),
    link: pick(block, "link"),
    pubDate: pick(block, "pubDate"),
    category: pick(block, "category"),
    description: pick(block, "description"),
  };
}).filter((item) => item.guid);

let sent = [];
try {
  const parsed = JSON.parse(await readFile(sentPath, "utf8"));
  if (Array.isArray(parsed)) sent = parsed;
} catch {
  // First run: treat every existing feed item as the baseline, do not
  // replay historical announcements into WeChat.
  await writeFile(sentPath, JSON.stringify(items.map((i) => i.guid), null, 2) + "\n");
  console.log(`Baseline recorded: ${items.length} existing feed item(s); no historical push.`);
  process.exit(0);
}

const fresh = items.filter((item) => !sent.includes(item.guid));
if (!fresh.length) {
  console.log("No new reset signals; nothing to push.");
  process.exit(0);
}

const labels = { reset: "额度重置", bank_credit: "Bank 重置额度" };
for (const item of fresh) {
  const title = `🔄 ${labels[item.category] ?? "重置公告"} · ${item.title.split("·").pop()?.trim() ?? "Reset Signal"}`.slice(0, 32);
  const desp = [
    `### ${item.title}`,
    "",
    `> 发布时间：${item.pubDate}`,
    "",
    item.description.replace(/\r/g, "").slice(0, 8000),
    "",
    `**原帖**：[打开 X 帖子](${item.link})`,
  ].join("\n");

  await push(title, desp);
  sent.push(item.guid);
  await writeFile(sentPath, JSON.stringify(sent.slice(-200), null, 2) + "\n");
  console.log(`Pushed to WeChat: ${item.title} (${item.link})`);
}
