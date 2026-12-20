// Reads site.json, collects the site's pages, writes pages.json.
import fs from "node:fs";
const MAX_PAGES = 1000, MAX_FETCHES = 30;
const SKIP_SITEMAPS = /(category|post_tag|tag|author|users|collections|agentic)[^/]*\.xml/i;

const bare = (host) => host.replace(/^www\./, "");
const unescapeXml = (s) =>
  s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
   .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&").trim();

async function get(u) {
  try {
    const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (compatible; LinkRotator/1.0)" }, signal: AbortSignal.timeout(10000) });
    return r.ok ? await r.text() : "";
  } catch { return ""; }
}

async function collect(site, filter = "") {
  const root = new URL(site);
  const found = new Set();
  const add = (raw) => {
    try {
      const u = new URL(unescapeXml(raw), root);
      u.hash = "";
      if (!/^https?:$/.test(u.protocol) || bare(u.host) !== bare(root.host)) return;
      if (u.pathname === "/") return; // the home page is not a piece of content
      if (/\.(xml|jpe?g|png|gif|webp|svg|css|js|ico|zip)$/i.test(u.pathname)) return;
      if (filter && !u.href.includes(filter)) return;
      if (found.size < MAX_PAGES) found.add(u.href);
    } catch {}
  };
  const locs = (xml) => [...xml.matchAll(/<loc>([\s\S]*?)<\/loc>/gi)].map((m) => unescapeXml(m[1]));

  // 1. Sitemaps
  const robots = await get(new URL("/robots.txt", root));
  const queue = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  queue.push(new URL("/sitemap.xml", root).href, new URL("/sitemap_index.xml", root).href);
  const read = new Set();
  while (queue.length && read.size < MAX_FETCHES && found.size < MAX_PAGES) {
    const next = queue.shift();
    if (read.has(next)) continue;
    read.add(next);
    const xml = await get(next);
    if (/<sitemapindex/i.test(xml)) queue.unshift(...locs(xml).filter((u) => !SKIP_SITEMAPS.test(u)));
    else locs(xml).forEach(add);
  }
  if (found.size) return [...found];

  // 2. RSS feeds
  for (const f of ["/feed", "/rss.xml", "/feeds/posts/default?alt=rss&max-results=150"]) {
    const xml = await get(new URL(f, root));
    for (const m of xml.matchAll(/<item\b[\s\S]*?<link>([\s\S]*?)<\/link>/gi)) add(m[1]);
    if (found.size) return [...found];
  }

  // 3. Links on the page itself
  const html = await get(root);
  for (const m of html.matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"'#]+)/gi)) add(m[1]);
  return [...found];
}

const { site, only = "", skip = [] } = JSON.parse(fs.readFileSync("site.json", "utf8"));
if (!site) {
  console.log("No website set in site.json yet.");
  process.exit(0);
}
const pages = (await collect(site, only)).filter((u) => !skip.some((s) => u.includes(s)));
if (!pages.length) {
  console.error("No pages found; keeping the old list.");
  process.exit(1);
}
fs.writeFileSync("pages.json", JSON.stringify(pages, null, 1) + "\n");
console.log(`${pages.length} pages collected from ${site}`);
