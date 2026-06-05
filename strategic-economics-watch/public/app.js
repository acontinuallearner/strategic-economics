const state = {
  payload: null,
  filters: {
    search: "",
    cluster: "all",
    kind: "all",
    sort: "score"
  }
};

const els = {
  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  refreshButton: document.getElementById("refreshButton"),
  searchInput: document.getElementById("searchInput"),
  clusterSelect: document.getElementById("clusterSelect"),
  kindSelect: document.getElementById("kindSelect"),
  sortSelect: document.getElementById("sortSelect"),
  itemCount: document.getElementById("itemCount"),
  domainCount: document.getElementById("domainCount"),
  topSignal: document.getElementById("topSignal"),
  updatedAt: document.getElementById("updatedAt"),
  trendList: document.getElementById("trendList"),
  feedList: document.getElementById("feedList"),
  resultCount: document.getElementById("resultCount"),
  sourceList: document.getElementById("sourceList"),
  feedSources: document.getElementById("feedSources"),
  radarCanvas: document.getElementById("radarCanvas")
};

const colors = ["#0e6f5c", "#315f94", "#9b3741", "#a47422", "#704d91", "#3d756e", "#835d33", "#4c668a"];

function escapeHtml(value = "") {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function formatDate(value) {
  if (!value) return "Undated";
  const date = new Date(value);
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

function relativeRefresh(value) {
  const date = new Date(value);
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

function setStatus(kind, text) {
  els.statusDot.className = `status-dot ${kind}`;
  els.statusText.textContent = text;
}

async function loadNews(force = false) {
  setStatus("", force ? "Refreshing sources" : "Loading sources");
  els.refreshButton.disabled = true;
  try {
    const response = await fetch(`/api/news${force ? "?refresh=1" : ""}`);
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.errors?.[0] || "Feed request failed");
    }
    state.payload = payload;
    populateControls();
    render();
    setStatus("ready", payload.errors?.length ? "Loaded with source warnings" : "Live feeds loaded");
  } catch (error) {
    setStatus("error", error.message);
    els.feedList.innerHTML = `<div class="empty">Unable to load live feeds. Start the server and check network access.</div>`;
  } finally {
    els.refreshButton.disabled = false;
  }
}

function populateControls() {
  const selected = els.clusterSelect.value || "all";
  els.clusterSelect.innerHTML = `<option value="all">All domains</option>${state.payload.topics.map((topic) => (
    `<option value="${topic.id}">${escapeHtml(topic.label)}</option>`
  )).join("")}`;
  els.clusterSelect.value = selected;
}

function filteredItems() {
  const { search, cluster, kind, sort } = state.filters;
  const query = search.trim().toLowerCase();
  return state.payload.items
    .filter((item) => cluster === "all" || item.clusters.includes(cluster))
    .filter((item) => kind === "all" || item.feedKind === kind)
    .filter((item) => {
      if (!query) return true;
      return `${item.title} ${item.description} ${item.source} ${item.seedTopic}`.toLowerCase().includes(query);
    })
    .sort((a, b) => {
      if (sort === "date") return new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0);
      return b.score - a.score;
    });
}

function render() {
  const items = filteredItems();
  const activeTrends = state.payload.trends.filter((trend) => trend.count > 0);
  els.itemCount.textContent = state.payload.items.length;
  els.domainCount.textContent = activeTrends.length;
  els.topSignal.textContent = activeTrends[0]?.label || "None";
  els.updatedAt.textContent = relativeRefresh(state.payload.generatedAt);
  els.resultCount.textContent = `${items.length} result${items.length === 1 ? "" : "s"}`;
  renderTrends(activeTrends);
  renderFeed(items);
  renderSources();
  renderFeedSources();
  drawRadar(activeTrends);
}

function renderTrends(trends) {
  const max = Math.max(1, ...trends.map((trend) => trend.score));
  els.trendList.innerHTML = trends.map((trend) => `
    <div class="trend-row">
      <button data-cluster="${trend.id}" title="Filter by ${escapeHtml(trend.label)}">
        <strong>${escapeHtml(trend.label)}</strong>
        <span>${trend.count}</span>
      </button>
      <div class="bar"><span style="width:${Math.max(8, (trend.score / max) * 100)}%"></span></div>
    </div>
  `).join("");
}

function renderFeed(items) {
  if (!items.length) {
    els.feedList.innerHTML = `<div class="empty">No matching signals. Try clearing a filter or using a broader term.</div>`;
    return;
  }
  const topicById = Object.fromEntries(state.payload.topics.map((topic) => [topic.id, topic.label]));
  els.feedList.innerHTML = items.map((item) => `
    <article class="article">
      <a class="article-title" href="${item.link}" target="_blank" rel="noreferrer">${escapeHtml(item.title)}</a>
      <div class="meta">
        <span>${escapeHtml(item.source)}</span>
        <span>•</span>
        <span>${formatDate(item.publishedAt)}</span>
        <span>•</span>
        <span class="score">${item.score} signal</span>
      </div>
      ${item.description ? `<p>${escapeHtml(item.description).slice(0, 260)}${item.description.length > 260 ? "..." : ""}</p>` : ""}
      <div class="tags">
        ${(item.clusters.length ? item.clusters : ["unclassified"]).map((cluster) => (
          `<span class="tag">${escapeHtml(topicById[cluster] || "Unclassified")}</span>`
        )).join("")}
      </div>
    </article>
  `).join("");
}

function renderSources() {
  els.sourceList.innerHTML = state.payload.sources.slice(0, 12).map((source) => `
    <div class="source-row">
      <strong>${escapeHtml(source.source)}</strong>
      <span>${source.count}</span>
    </div>
  `).join("");
}

function renderFeedSources() {
  els.feedSources.innerHTML = state.payload.feeds.map((feed) => `
    <div class="feed-source">
      <strong>${escapeHtml(feed.name)}</strong>
      <span>${escapeHtml(feed.kind)} / ${escapeHtml(feed.topic)}</span>
      <a href="${feed.url}" target="_blank" rel="noreferrer">${escapeHtml(feed.url)}</a>
    </div>
  `).join("");
}

function drawRadar(trends) {
  const canvas = els.radarCanvas;
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#f9fbf8";
  ctx.fillRect(0, 0, width, height);

  const cx = width / 2;
  const cy = height / 2;
  const rings = 4;
  ctx.strokeStyle = "#d7ddd6";
  ctx.lineWidth = 1;
  for (let ring = 1; ring <= rings; ring += 1) {
    ctx.beginPath();
    ctx.arc(cx, cy, (Math.min(width, height) / 2.45) * (ring / rings), 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = "#63736c";
  ctx.font = "12px system-ui";
  ctx.fillText("stronger signal", cx + 8, cy - Math.min(width, height) / 2.55);
  const max = Math.max(1, ...trends.map((trend) => trend.score));

  trends.forEach((trend, index) => {
    const angle = (index / Math.max(1, trends.length)) * Math.PI * 2 - Math.PI / 2;
    const radius = 58 + (trend.score / max) * (Math.min(width, height) / 2.8);
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    const bubble = 14 + Math.min(34, trend.count * 3);
    ctx.beginPath();
    ctx.fillStyle = colors[index % colors.length] + "d8";
    ctx.arc(x, y, bubble, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 12px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(trend.count), x, y);
    ctx.fillStyle = "#16211d";
    ctx.font = "12px system-ui";
    ctx.fillText(trend.label, x, y + bubble + 14);
  });
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

els.refreshButton.addEventListener("click", () => loadNews(true));
els.searchInput.addEventListener("input", (event) => {
  state.filters.search = event.target.value;
  render();
});
els.clusterSelect.addEventListener("change", (event) => {
  state.filters.cluster = event.target.value;
  render();
});
els.kindSelect.addEventListener("change", (event) => {
  state.filters.kind = event.target.value;
  render();
});
els.sortSelect.addEventListener("change", (event) => {
  state.filters.sort = event.target.value;
  render();
});
els.trendList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-cluster]");
  if (!button) return;
  state.filters.cluster = button.dataset.cluster;
  els.clusterSelect.value = button.dataset.cluster;
  render();
});

loadNews();
