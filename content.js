(() => {
  let currentItem = null;
  let host = null;
  let lastUrl = location.href;
  let refreshTimer = null;

  function readPage() {
    const url = new URL(location.href);
    const songMatch = url.pathname.match(/(?:-tab-s|\/song\/)(\d+)/i) || url.search.match(/[?&]id=(\d+)/);
    const artistMatch = url.pathname.match(/(?:-tabs-a|\/artist\/)(\d+)/i);
    const structured = readStructuredData();
    const cleanTitle = document.title
      .replace(/\s*[|–-]\s*Songsterr.*$/i, "")
      .replace(/\s+Tab by\s+/i, " — ")
      .trim();

    if (songMatch || /\btab\b/i.test(url.pathname)) {
      const parts = cleanTitle.split(/\s+[—–-]\s+/);
      const schemaName = structured?.name || structured?.headline;
      const schemaArtist = structured?.byArtist?.name || structured?.author?.name;
      const title = schemaName || parts[0] || "Songsterrの楽曲";
      const artist = schemaArtist || parts[1] || readMeta("music:musician") || "アーティスト不明";
      const publishedAt = readPublishedAt(structured);
      return {
        id: `song:${songMatch?.[1] || stablePathId(url.pathname)}`,
        remoteId: songMatch?.[1] || null,
        type: "song",
        title: tidy(title),
        artist: tidy(artist),
        publishedAt,
        url: url.origin + url.pathname
      };
    }

    if (artistMatch || /artist/i.test(url.pathname)) {
      const title = structured?.name || cleanTitle.replace(/\s+Tabs?$/i, "") || "Songsterrのアーティスト";
      return {
        id: `artist:${artistMatch?.[1] || stablePathId(url.pathname)}`,
        remoteId: artistMatch?.[1] || null,
        type: "artist",
        title: tidy(title),
        artist: tidy(title),
        url: url.origin + url.pathname
      };
    }
    return null;
  }

  function readStructuredData() {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const data = JSON.parse(script.textContent);
        const entries = Array.isArray(data) ? data : data?.["@graph"] || [data];
        const match = entries.find((entry) => /Music|Person|MusicGroup/i.test(entry?.["@type"] || ""));
        if (match) return match;
      } catch (_) {}
    }
    return null;
  }

  function readMeta(property) {
    return document.querySelector(`meta[property="${property}"]`)?.content || "";
  }

  function readPublishedAt(structured) {
    const structuredValue = structured?.datePublished || structured?.publishedAt || structured?.publicationDate;
    if (structuredValue) return normalizePublishedAt(structuredValue);

    const semantic = document.querySelector(
      '[itemprop="datePublished"], meta[property="article:published_time"], meta[name="date"], [data-testid*="publish" i] time'
    );
    const semanticValue = semantic?.getAttribute("datetime") || semantic?.getAttribute("content") || semantic?.textContent;
    if (semanticValue) return normalizePublishedAt(semanticValue);

    const labeledTime = [...document.querySelectorAll("time[datetime], time")].find((time) =>
      /(?:published|公開日|投稿日)/i.test(time.parentElement?.textContent || "")
    );
    if (labeledTime) return normalizePublishedAt(labeledTime.getAttribute("datetime") || labeledTime.textContent);

    const anyTime = [...document.querySelectorAll("time[datetime], [data-published-at], [data-date]")]
      .map((element) =>
        element.getAttribute("datetime") ||
        element.getAttribute("data-published-at") ||
        element.getAttribute("data-date") ||
        element.textContent
      )
      .map(normalizePublishedAt)
      .find(Boolean);
    if (anyTime) return anyTime;

    const bodyText = document.body?.innerText || "";
    const labelMatch = bodyText.match(
      /(?:\bPublished(?:\s+on)?\b|公開日|投稿日)\s*[:：]?\s*([^\n]{4,60})/i
    );
    if (labelMatch) {
      const labeled = normalizePublishedAt(labelMatch[1]);
      if (labeled) return labeled;
    }

    const visibleDatePatterns = [
      /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},\s+\d{4}(?:\s+(?:at\s+)?\d{1,2}:\d{2}(?:\s*[AP]M)?)?/gi,
      /\b\d{4}[\/-]\d{1,2}[\/-]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?/g,
      /\b\d{4}年\d{1,2}月\d{1,2}日(?:\s+\d{1,2}:\d{2})?/g
    ];
    for (const pattern of visibleDatePatterns) {
      const candidates = [...bodyText.matchAll(pattern)]
        .map((match) => normalizePublishedAt(match[0]))
        .filter(Boolean);
      if (candidates.length) return candidates[0];
    }
    return null;
  }

  function normalizePublishedAt(value) {
    const text = tidy(value).replace(/^(?:Published(?:\s+on)?\b|公開日|投稿日)\s*[:：]?\s*/i, "");
    if (!text || text.length > 80 || /[{}"']|\b(?:true|false|null|isBlank|isPopular|isFavorite)\b/i.test(text)) {
      return null;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const japanese = text.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s+(\d{1,2}):(\d{2}))?/);
    const date = japanese
      ? new Date(
          Number(japanese[1]),
          Number(japanese[2]) - 1,
          Number(japanese[3]),
          Number(japanese[4] || 0),
          Number(japanese[5] || 0)
        )
      : new Date(text);
    const year = date.getFullYear();
    return Number.isNaN(date.getTime()) || year < 1990 || year > new Date().getFullYear() + 1
      ? null
      : date.toISOString();
  }

  function stablePathId(path) {
    let hash = 0;
    for (const char of path) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return hash.toString(36);
  }

  function tidy(value) {
    return String(value).replace(/\s+/g, " ").trim();
  }

  async function render() {
    currentItem = readPage();
    if (!currentItem) {
      host?.remove();
      host = null;
      return;
    }

    if (!host) {
      host = document.createElement("div");
      host.id = "songsterr-watch-root";
      document.documentElement.append(host);
      const shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = `
        <style>
          :host { all: initial; }
          button { position: fixed; right: 20px; bottom: 22px; z-index: 2147483647; display: flex;
            align-items: center; gap: 9px; border: 1px solid rgba(255,255,255,.18); border-radius: 999px;
            padding: 11px 16px 11px 13px; color: #fff; background: #171817; box-shadow: 0 10px 30px #0006;
            font: 700 13px/1.2 system-ui, sans-serif; cursor: pointer; transition: transform .15s, background .15s; }
          button:hover { transform: translateY(-2px); background: #242624; }
          button.saved { background: #e8ff57; color: #171817; border-color: #e8ff57; }
          .heart { font-size: 18px; line-height: 1; }
          button:disabled { opacity: .65; cursor: wait; }
        </style>
        <button type="button" aria-label="Songsterr Watchにお気に入り登録">
          <span class="heart">♡</span><span class="label">お気に入りに追加</span>
        </button>`;
      shadow.querySelector("button").addEventListener("click", toggle);
    }
    await syncButton();
  }

  async function syncButton() {
    if (!host || !currentItem) return;
    const response = await chrome.runtime.sendMessage({ type: "getState" });
    const stored = response?.favorites?.find((item) => item.id === currentItem.id);
    const saved = Boolean(stored);
    if (saved && currentItem.publishedAt && !isStoredDate(stored.publishedAt)) {
      await chrome.runtime.sendMessage({ type: "repairFavoriteMetadata", item: currentItem });
    }
    const button = host.shadowRoot.querySelector("button");
    button.classList.toggle("saved", saved);
    button.querySelector(".heart").textContent = saved ? "♥" : "♡";
    button.querySelector(".label").textContent = saved ? "お気に入り登録済み" : "お気に入りに追加";
    button.setAttribute("aria-pressed", String(saved));
  }

  async function toggle() {
    const button = host.shadowRoot.querySelector("button");
    button.disabled = true;
    try {
      await chrome.runtime.sendMessage({ type: "toggleFavorite", item: currentItem });
      await syncButton();
    } finally {
      button.disabled = false;
    }
  }

  function scheduleMetadataRefresh(delay = 700) {
    if (refreshTimer) return;
    refreshTimer = setTimeout(async () => {
      refreshTimer = null;
      const nextItem = readPage();
      if (!nextItem || nextItem.id !== currentItem?.id) {
        await render();
        return;
      }
      if (nextItem.publishedAt && nextItem.publishedAt !== currentItem.publishedAt) {
        currentItem = nextItem;
        await syncButton();
      }
    }, delay);
  }

  function isStoredDate(value) {
    if (!value || typeof value !== "string") return false;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return true;
    const date = new Date(value);
    const year = date.getFullYear();
    return !Number.isNaN(date.getTime()) && year >= 1990 && year <= new Date().getFullYear() + 1;
  }

  render();
  [1200, 3500, 7500].forEach((delay) => {
    setTimeout(() => scheduleMetadataRefresh(0), delay);
  });
  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      scheduleMetadataRefresh(300);
    } else if (currentItem?.type === "song" && !currentItem.publishedAt) {
      scheduleMetadataRefresh();
    }
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["datetime", "content", "data-date", "data-published-at"]
  });
})();
