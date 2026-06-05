const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 4173;
const PUBLIC_DIR = path.join(__dirname, "public");
const CACHE_TTL_MS = 12 * 60 * 1000;

const topics = [
  "financial intelligence",
  "economic warfare",
  "economic statecraft",
  "economic security",
  "strategic economics",
  "sanctions export controls",
  "critical minerals security",
  "supply chain resilience",
  "foreign investment screening",
  "sovereign risk geoeconomics"
];

const topicProfiles = [
  { id: "sanctions", label: "Sanctions", terms: ["sanction", "ofac", "asset freeze", "designated", "blacklist"] },
  { id: "exports", label: "Export Controls", terms: ["export control", "chip", "semiconductor", "technology transfer", "dual-use"] },
  { id: "finance", label: "Financial Intelligence", terms: ["financial intelligence", "money laundering", "illicit finance", "financing", "aml", "terror finance"] },
  { id: "trade", label: "Trade Leverage", terms: ["tariff", "trade", "customs", "import", "export", "de-risk", "decoupling"] },
  { id: "supply", label: "Supply Chains", terms: ["supply chain", "critical minerals", "rare earth", "shipping", "logistics", "resilience"] },
  { id: "investment", label: "Investment Screening", terms: ["investment screening", "cfius", "fdi", "foreign investment", "national security review"] },
  { id: "energy", label: "Energy Security", terms: ["energy security", "oil", "gas", "lng", "grid", "power", "battery"] },
  { id: "currency", label: "Currency & Debt", terms: ["currency", "debt", "central bank", "swap line", "reserve", "sovereign"] }
];

const feeds = [
  ...topics.map((topic) => ({
    kind: "news",
    name: `Google News: ${titleCase(topic)}`,
    url: `https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&hl=en-US&gl=US&ceid=US:en`,
    topic
  })),
  {
    kind: "analysis",
    name: "BIS Press Releases",
    url: "https://www.bis.org/list/press_releases/index.rss",
    topic: "strategic economics"
  },
  {
    kind: "official",
    name: "Federal Reserve Press",
    url: "https://www.federalreserve.gov/feeds/press_all.xml",
    topic: "financial intelligence"
  },
  {
    kind: "analysis",
    name: "CSIS Analysis",
    url: "https://www.csis.org/rss.xml",
    topic: "economic security"
  },
  {
    kind: "analysis",
    name: "Atlantic Council",
    url: "https://www.atlanticcouncil.org/feed/",
    topic: "economic security"
  }
];

let cache = {
  at: 0,
  payload: null
};

function titleCase(value) {
  return value.replace(/\b\w/g, (char) => char.toUpperCase());
}

function decodeEntities(value = "") {
  return value
    .replace(/<!\[CDATA\[(.*?)\]\]>/gs, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getTag(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return decodeEntities(match ? match[1] : "");
}

function normalizeUrl(link) {
  try {
    const url = new URL(link);
    const nested = url.searchParams.get("url");
    return nested || link;
  } catch {
    return link;
  }
}

function parseFeed(xml, feed) {
  const itemMatches = xml.match(/<item[\s\S]*?<\/item>/gi) || xml.match(/<entry[\s\S]*?<\/entry>/gi) || [];
  return itemMatches.map((item) => {
    const title = getTag(item, "title");
    const description = getTag(item, "description") || getTag(item, "summary") || getTag(item, "content");
    const link = normalizeUrl(getTag(item, "link") || getTag(item, "id"));
    const pubDate = getTag(item, "pubDate") || getTag(item, "updated") || getTag(item, "published");
    const dateMs = Date.parse(pubDate);
    const text = `${title} ${description}`.toLowerCase();
    const clusters = topicProfiles
      .filter((profile) => profile.terms.some((term) => text.includes(term)))
      .map((profile) => profile.id);

    return {
      id: hash(`${title}|${link}`),
      title,
      description,
      link,
      source: inferSource(title, feed.name),
      feed: feed.name,
      feedKind: feed.kind,
      seedTopic: feed.topic,
      clusters,
      publishedAt: Number.isFinite(dateMs) ? new Date(dateMs).toISOString() : null,
      score: scoreItem(text, dateMs, clusters.length)
    };
  }).filter((item) => item.title && item.link);
}

function inferSource(title, fallback) {
  const parts = title.split(" - ");
  if (parts.length > 1 && fallback.startsWith("Google News")) {
    return parts.at(-1).trim();
  }
  return fallback;
}

function scoreItem(text, dateMs, clusterCount) {
  const highSignal = [
    "national security",
    "sanction",
    "export control",
    "critical minerals",
    "china",
    "russia",
    "iran",
    "supply chain",
    "treasury",
    "financial intelligence",
    "economic security",
    "statecraft",
    "cfius"
  ].reduce((count, term) => count + (text.includes(term) ? 1 : 0), 0);
  const hoursOld = Number.isFinite(dateMs) ? Math.max(1, (Date.now() - dateMs) / 36e5) : 240;
  const freshness = Math.max(0, 26 - Math.log2(hoursOld + 1) * 4);
  return Math.round(freshness + highSignal * 7 + clusterCount * 4);
}

function hash(value) {
  let result = 5381;
  for (let index = 0; index < value.length; index += 1) {
    result = (result * 33) ^ value.charCodeAt(index);
  }
  return (result >>> 0).toString(36);
}

async function fetchText(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "StrategicEconomicsWatch/1.0 (+local research dashboard)"
      }
    });
    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

async function buildPayload(force = false) {
  if (!force && cache.payload && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.payload;
  }

  const results = await Promise.allSettled(feeds.map(async (feed) => ({
    feed,
    items: parseFeed(await fetchText(feed.url), feed)
  })));

  const errors = [];
  const seen = new Set();
  const items = [];

  for (const result of results) {
    if (result.status === "rejected") {
      errors.push(result.reason.message);
      continue;
    }
    for (const item of result.value.items) {
      const dedupeKey = item.link.replace(/^https?:\/\//, "").replace(/\/$/, "");
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      items.push(item);
    }
  }

  items.sort((a, b) => {
    const scoreDelta = b.score - a.score;
    if (scoreDelta !== 0) return scoreDelta;
    return new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0);
  });

  const limitedItems = items.slice(0, 140);
  const trendCounts = topicProfiles.map((profile) => {
    const matching = limitedItems.filter((item) => item.clusters.includes(profile.id));
    return {
      id: profile.id,
      label: profile.label,
      count: matching.length,
      score: matching.reduce((sum, item) => sum + item.score, 0),
      top: matching.slice(0, 4).map((item) => item.title)
    };
  }).sort((a, b) => b.score - a.score);

  const sourceCounts = Object.entries(limitedItems.reduce((counts, item) => {
    counts[item.source] = (counts[item.source] || 0) + 1;
    return counts;
  }, {})).map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count);

  const payload = {
    generatedAt: new Date().toISOString(),
    cacheTtlSeconds: Math.floor(CACHE_TTL_MS / 1000),
    feeds: feeds.map(({ name, url, kind, topic }) => ({ name, url, kind, topic })),
    errors,
    topics: topicProfiles,
    trends: trendCounts,
    sources: sourceCounts.slice(0, 18),
    items: limitedItems
  };

  cache = { at: Date.now(), payload };
  return payload;
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function serveStatic(request, response) {
  const requestUrl = new URL(request.url, `http://${request.headers.host}`);
  const relativePath = requestUrl.pathname === "/" ? "index.html" : requestUrl.pathname.slice(1);
  const filePath = path.normalize(path.join(PUBLIC_DIR, relativePath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    const ext = path.extname(filePath);
    const contentType = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8"
    }[ext] || "application/octet-stream";
    response.writeHead(200, { "Content-Type": contentType });
    response.end(data);
  });
}

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url, `http://${request.headers.host}`);
  if (requestUrl.pathname === "/api/news") {
    try {
      sendJson(response, 200, await buildPayload(requestUrl.searchParams.get("refresh") === "1"));
    } catch (error) {
      sendJson(response, 502, {
        generatedAt: new Date().toISOString(),
        errors: [error.message],
        feeds: feeds.map(({ name, url, kind, topic }) => ({ name, url, kind, topic })),
        topics: topicProfiles,
        trends: [],
        sources: [],
        items: []
      });
    }
    return;
  }
  serveStatic(request, response);
});

server.listen(PORT, () => {
  console.log(`Strategic Economics Watch running at http://localhost:${PORT}`);
});
