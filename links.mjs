// Makes, updates and deletes short links. Run by the GitHub workflow.
import fs from "node:fs";
const MAX_PAGES = 1000, MAX_FETCHES = 30;
const SKIP_SITEMAPS = /(category|post_tag|tag|author|users|collections|agentic)[^/]*\.xml/i;

const bare = (host) => host.replace(/^www\./, "");
const unescapeXml = (s) =>
  s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
   .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&").trim();

async function get(u) {
  const t = Date.now();
  try {
    const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (compatible; LinkRotator/1.0)" }, signal: AbortSignal.timeout(10000) });
    console.log(`${r.status} ${Date.now() - t}ms ${u}`);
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


const SKIP = /\/(contact|privacy|terms|policies|cart|account|login|about|disclaimer|cookie|dmca|category|tag|author|page)([-_/.?]|$|s\b|us\b)/i;
const RESERVED = ["links", "con", "new"];
const HOME = "https://irtijaalmumeet-eng.github.io/go/";
const read = (name) => JSON.parse(fs.readFileSync(`links/${name}.json`, "utf8"));
const exists = (name) => fs.existsSync(`links/${name}.json`);
const names = () => fs.readdirSync("links").filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort((a, b) => (read(b).created || "").localeCompare(read(a).created || "") || a.localeCompare(b)); // newest first

function toUrl(s) {
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s);
    return u.hostname.includes(".") ? u.href : null;
  } catch { return null; }
}

// link = { sites: [collected again every day], extra: [exact page links] }
async function build(name, link) {
  const pages = new Set(link.extra);
  for (const site of link.sites) {
    const got = (await collect(site)).filter((u) => !SKIP.test(new URL(u).pathname));
    console.log(`${site}: ${got.length} pages`);
    got.forEach((u) => pages.add(u));
  }
  return [...pages];
}

function save(name, link, pages) {
  fs.mkdirSync(name, { recursive: true });
  fs.writeFileSync(`links/${name}.json`, JSON.stringify(link, null, 1) + "\n");
  fs.writeFileSync(`${name}/pages.json`, JSON.stringify(pages, null, 1) + "\n");
  const html = fs.readFileSync("redirect.html", "utf8")
    .replace("/*PAGES*/[]", () => JSON.stringify(pages).replace(/</g, "\\u003c"))
    .replace("/*FIRST*/", () => pages[0].replace(/&/g, "&amp;").replace(/"/g, "&quot;"));
  fs.writeFileSync(`${name}/index.html`, html);
}

function readme() {
  fs.writeFileSync("links.json", JSON.stringify(names().map((n) => {
    const l = read(n);
    return { name: n, sites: l.sites, extra: l.extra, created: l.created, updated: l.updated, to: [...l.sites, ...l.extra].slice(0, 3).join(", "), pages: JSON.parse(fs.readFileSync(`${n}/pages.json`, "utf8")).length };
  })) + "\n");
  const rows = names().map((n) => {
    const l = read(n), count = JSON.parse(fs.readFileSync(`${n}/pages.json`, "utf8")).length;
    return `| ${HOME}${n} | ${[...l.sites, ...(l.extra.length > 1 ? [`${l.extra.length} chosen links`] : l.extra)].join("<br>")} | ${count} |`;
  });
  fs.writeFileSync("README.md", `# My short links

**[Add or delete a link](${HOME})**

| Short link | Sends visitors to | Pages |
|---|---|---|
${rows.join("\n")}
`);
}

const fail = (m) => { console.log(`::error::${m}`); process.exit(1); };
const done = (m) => { console.log(m); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, m + "\n"); };

const { ACTION = "refresh", WEBSITE = "", NAME = "", MODE = "exact", NEWNAME = "" } = process.env;
let name = NAME.trim().toLowerCase();

if (ACTION === "refresh") {
  for (const n of names()) {
    const link = read(n);
    const pages = await build(n, link);
    if (pages.length > link.extra.length || !link.sites.length) save(n, link, pages); // keep the old list if the site is down
  }
} else {
  if (ACTION !== "delete" && name && (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name) || RESERVED.includes(name))) fail("Use only letters, numbers and - in the short name.");
  if (ACTION === "delete") {
    const list = name.split(/\s+/).filter((n) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(n) && exists(n)); // one or several names
    if (!list.length) fail("No short link has that name.");
    for (const n of list) {
      fs.rmSync(`links/${n}.json`);
      fs.rmSync(n, { recursive: true, force: true });
    }
    done(`Deleted: ${list.join(", ")}`);
  } else {
    const editing = ACTION === "edit";
    if (editing && (!name || !exists(name))) fail("No short link has that name.");
    const newName = editing ? NEWNAME.trim().toLowerCase() || name : name;
    if (newName !== name && (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(newName) || RESERVED.includes(newName) || exists(newName))) fail("That new short name is not allowed or already used.");
    const typed = WEBSITE.split(/[\s,]+/).filter(Boolean);
    const urls = typed.map(toUrl);
    if (!urls.length || urls.includes(null)) fail("Enter a website address such as mysite.com.");
    if (!name) do name = Array.from({ length: 4 }, () => "abcdefghjkmnpqrstuvwxyz23456789"[Math.floor(Math.random() * 31)]).join(""); while (exists(name));
    if (!editing && MODE === "exact" && exists(name)) fail("That short name is already used.");
    const now = new Date().toISOString();
    const old = exists(name) ? read(name) : { created: now };
    const link = { sites: [], extra: [], ...(editing ? {} : old), created: old.created, updated: now };
    // "rotate" with a bare website collects its pages; every other link is used exactly as typed.
    for (let u of urls) {
      const list = MODE === "rotate" && new URL(u).pathname === "/" ? link.sites : link.extra;
      if (list === link.sites) u = new URL("/", u).href; // tags such as ?ai=1 can send visitors to the home page
      if (!list.includes(u)) list.push(u);
    }
    const pages = await build(name, link);
    if (!pages.length) fail("No pages found on that website. Paste its page links instead, separated by spaces.");
    if (newName !== name) {
      fs.rmSync(`links/${name}.json`);
      fs.rmSync(name, { recursive: true, force: true });
      name = newName;
    }
    save(name, link, pages);
    done(`## Your short link\n\n${HOME}${name}\n\nIt sends visitors to ${pages.length} page${pages.length > 1 ? "s" : ""}.`);
  }
}
readme();
