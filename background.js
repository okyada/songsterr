const DEFAULT_SETTINGS = {
  intervalMinutes: 60,
  notificationsEnabled: true
};

const ALARM_NAME = "songsterr-watch-check";

chrome.runtime.onInstalled.addListener(async () => {
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, ...settings } });
  await resetAlarm();
});

chrome.runtime.onStartup.addListener(resetAlarm);

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) checkAllFavorites();
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  const { favorites = [] } = await chrome.storage.local.get("favorites");
  const favorite = favorites.find((item) => notificationId.endsWith(item.id));
  if (favorite?.url) chrome.tabs.create({ url: favorite.url });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handlers = {
    getState,
    toggleFavorite: () => toggleFavorite(message.item),
    repairFavoriteMetadata: () => repairFavoriteMetadata(message.item),
    removeFavorite: () => removeFavorite(message.id),
    checkNow: checkAllFavorites,
    updateSettings: () => updateSettings(message.settings),
    markSeen: () => markSeen(message.id)
  };
  const handler = handlers[message?.type];
  if (!handler) return false;
  handler().then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
  return true;
});

async function getState() {
  const { favorites = [], settings = DEFAULT_SETTINGS, lastRun = null } =
    await chrome.storage.local.get(["favorites", "settings", "lastRun"]);
  return { ok: true, favorites, settings: { ...DEFAULT_SETTINGS, ...settings }, lastRun };
}

async function toggleFavorite(item) {
  if (!item?.id || !["song", "artist"].includes(item.type)) {
    throw new Error("このページはお気に入り登録できません。");
  }
  const { favorites = [] } = await chrome.storage.local.get("favorites");
  const index = favorites.findIndex((favorite) => favorite.id === item.id);
  if (index >= 0) {
    favorites.splice(index, 1);
    await chrome.storage.local.set({ favorites });
    return { ok: true, saved: false };
  }

  const now = new Date().toISOString();
  favorites.unshift({
    ...item,
    addedAt: now,
    lastCheckedAt: null,
    lastUpdatedAt: null,
    signature: null,
    unread: false,
    error: null
  });
  await chrome.storage.local.set({ favorites });
  checkFavorite(item.id);
  return { ok: true, saved: true };
}

async function removeFavorite(id) {
  const { favorites = [] } = await chrome.storage.local.get("favorites");
  await chrome.storage.local.set({ favorites: favorites.filter((item) => item.id !== id) });
  return { ok: true };
}

async function repairFavoriteMetadata(item) {
  if (!item?.id) return { ok: false };
  const { favorites = [] } = await chrome.storage.local.get("favorites");
  const favorite = favorites.find((candidate) => candidate.id === item.id);
  if (!favorite) return { ok: true, repaired: false };

  let repaired = false;
  if (!isValidPublishedAt(favorite.publishedAt) && isValidPublishedAt(item.publishedAt)) {
    favorite.publishedAt = item.publishedAt;
    favorite.previousPublishedAt = null;
    favorite.error = null;
    repaired = true;
  }
  if (repaired) await chrome.storage.local.set({ favorites });
  return { ok: true, repaired };
}

async function markSeen(id) {
  const { favorites = [] } = await chrome.storage.local.get("favorites");
  const favorite = favorites.find((item) => item.id === id);
  if (favorite) favorite.unread = false;
  await chrome.storage.local.set({ favorites });
  return { ok: true };
}

async function updateSettings(nextSettings) {
  const { settings = DEFAULT_SETTINGS } = await chrome.storage.local.get("settings");
  const intervalMinutes = Math.max(30, Math.min(1440, Number(nextSettings.intervalMinutes) || 60));
  const merged = {
    ...DEFAULT_SETTINGS,
    ...settings,
    ...nextSettings,
    intervalMinutes
  };
  await chrome.storage.local.set({ settings: merged });
  await resetAlarm();
  return { ok: true, settings: merged };
}

async function resetAlarm() {
  const { settings = DEFAULT_SETTINGS } = await chrome.storage.local.get("settings");
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, {
    delayInMinutes: 1,
    periodInMinutes: Math.max(30, Number(settings.intervalMinutes) || 60)
  });
}

async function checkFavorite(id) {
  const { favorites = [] } = await chrome.storage.local.get("favorites");
  const favorite = favorites.find((item) => item.id === id);
  if (!favorite) return { ok: false };
  const checked = await inspectFavorite(favorite);
  const index = favorites.findIndex((item) => item.id === id);
  if (index >= 0) favorites[index] = checked;
  await chrome.storage.local.set({ favorites });
  return { ok: true, favorite: checked };
}

async function checkAllFavorites() {
  const { favorites = [], settings = DEFAULT_SETTINGS } = await chrome.storage.local.get([
    "favorites",
    "settings"
  ]);
  const checked = [];
  for (const favorite of favorites) checked.push(await inspectFavorite(favorite, settings));
  const lastRun = new Date().toISOString();
  await chrome.storage.local.set({ favorites: checked, lastRun });
  return { ok: true, favorites: checked, lastRun };
}

async function inspectFavorite(favorite, suppliedSettings) {
  const now = new Date().toISOString();
  try {
    const snapshot = favorite.type === "artist"
      ? { signature: await getArtistSignature(favorite), publishedAt: null }
      : await getSongSnapshot(favorite);
    const signatureChanged = Boolean(favorite.signature && favorite.signature !== snapshot.signature);
    const publishedAtChanged = Boolean(
      favorite.type === "song" &&
      isValidPublishedAt(favorite.publishedAt) &&
      isValidPublishedAt(snapshot.publishedAt) &&
      favorite.publishedAt !== snapshot.publishedAt
    );
    const changed = signatureChanged || publishedAtChanged;
    const next = {
      ...favorite,
      signature: snapshot.signature,
      publishedAt: snapshot.publishedAt || (isValidPublishedAt(favorite.publishedAt) ? favorite.publishedAt : null),
      previousPublishedAt: publishedAtChanged ? favorite.publishedAt : favorite.previousPublishedAt || null,
      lastChangeType: changed ? (publishedAtChanged ? "publishedAt" : "content") : favorite.lastChangeType || null,
      lastCheckedAt: now,
      lastUpdatedAt: changed ? now : favorite.lastUpdatedAt,
      unread: changed || favorite.unread,
      notificationError: null,
      error: null
    };
    if (changed) {
      const settings = suppliedSettings || (await chrome.storage.local.get("settings")).settings || DEFAULT_SETTINGS;
      if (settings.notificationsEnabled !== false) {
        try {
          await notifyUpdate(next);
        } catch (error) {
          next.notificationError = error.message || "通知の表示に失敗しました";
        }
      }
    }
    return next;
  } catch (error) {
    return { ...favorite, lastCheckedAt: now, error: error.message || "確認に失敗しました" };
  }
}

async function getArtistSignature(favorite) {
  const endpoint = `https://www.songsterr.com/a/ra/songs.json?pattern=${encodeURIComponent(favorite.artist || favorite.title)}`;
  const response = await fetch(endpoint, { cache: "no-store" });
  if (!response.ok) throw new Error(`Songsterrから応答がありません (${response.status})`);
  const songs = await response.json();
  const target = normalize(favorite.artist || favorite.title);
  const relevant = songs
    .filter((song) => normalize(song.artist?.name || song.artist || "") === target)
    .map((song) => `${song.id}:${song.title || ""}:${song.artist?.name || song.artist || ""}`)
    .sort();
  return digest(relevant.join("\n"));
}

async function getSongSnapshot(favorite) {
  let playerSong = null;
  if (favorite.remoteId) {
    const playerEndpoint = `https://www.songsterr.com/a/ra/player/song/${encodeURIComponent(favorite.remoteId)}.json`;
    const playerResponse = await fetch(playerEndpoint, { cache: "no-store" });
    if (playerResponse.ok) {
      playerSong = await playerResponse.json();
    }
  }

  const response = await fetch(favorite.url, { cache: "no-store", redirect: "follow" });
  if (!response.ok) throw new Error(`Songsterrから応答がありません (${response.status})`);
  const html = await response.text();
  const publishedAt = extractPublishedAt(html) || findPublishedAt(playerSong) || null;
  if (playerSong) {
    return {
      signature: await digest(JSON.stringify(canonicalize(playerSong))),
      publishedAt
    };
  }
  const revisionSignals = [
    ...html.matchAll(/(?:revision|version|updatedAt|modifiedAt|lastModified)[^,}<]{0,120}/gi)
  ].map((match) => match[0]);
  const stable = revisionSignals.length
    ? revisionSignals.join("\n")
    : html
        .replace(/(?:nonce|requestId|traceId|timestamp)["']?\s*[:=]\s*["'][^"']+["']/gi, "")
        .replace(/\s+/g, " ")
        .slice(0, 250000);
  return { signature: await digest(stable), publishedAt };
}

function extractPublishedAt(html) {
  const patterns = [
    /["'](?:datePublished|publishedAt|publicationDate)["']\s*:\s*["']([^"']+)["']/i,
    /(?:itemprop=["']datePublished["']|property=["']article:published_time["'])[^>]*(?:content|datetime)=["']([^"']+)["']/i,
    /(?:content|datetime)=["']([^"']+)["'][^>]*(?:itemprop=["']datePublished["']|property=["']article:published_time["'])/i,
    /(?:\bPublished(?:\s+on)?\b|公開日|投稿日)\s*[:：]?\s*<[^>]+>\s*([^<]{4,60})/i,
    /(?:\bPublished(?:\s+on)?\b|公開日|投稿日)\s*[:：]?\s*([^<\n]{4,60})/i
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return normalizePublishedAt(decodeHtml(match[1]));
  }
  return null;
}

function findPublishedAt(value) {
  const explicit = findExplicitPublishedAt(value);
  if (explicit) return explicit;
  const createdCandidates = collectCreatedDates(value);
  return createdCandidates.length
    ? createdCandidates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0]
    : null;
}

function findExplicitPublishedAt(value) {
  if (!value || typeof value !== "object") return null;
  for (const [key, child] of Object.entries(value)) {
    if (/^(?:datePublished|publishedAt|publicationDate|publishDate)$/i.test(key) && child) {
      return normalizePublishedAt(child);
    }
  }
  for (const child of Object.values(value)) {
    const found = findExplicitPublishedAt(child);
    if (found) return found;
  }
  return null;
}

function collectCreatedDates(value, candidates = []) {
  if (!value || typeof value !== "object") return candidates;
  for (const [key, child] of Object.entries(value)) {
    if (/^(?:createdAt|revisionCreatedAt|dateCreated|submittedAt|uploadedAt|publishedOn)$/i.test(key) && child) {
      const normalized = normalizePublishedAt(child);
      if (normalized) candidates.push(normalized);
    } else if (child && typeof child === "object") {
      collectCreatedDates(child, candidates);
    }
  }
  return candidates;
}

function normalizePublishedAt(value) {
  if (typeof value === "number") {
    const milliseconds = value < 100000000000 ? value * 1000 : value;
    const date = new Date(milliseconds);
    return isReasonableDate(date) ? date.toISOString() : null;
  }
  const text = String(value)
    .replace(/^(?:Published(?:\s+on)?\b|公開日|投稿日)\s*[:：]?\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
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
  return isReasonableDate(date) ? date.toISOString() : null;
}

function isValidPublishedAt(value) {
  if (!value || typeof value !== "string") return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return true;
  return isReasonableDate(new Date(value));
}

function isReasonableDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  const year = date.getFullYear();
  return year >= 1990 && year <= new Date().getFullYear() + 1;
}

function decodeHtml(value) {
  return String(value)
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ");
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.keys(value)
    .filter((key) => !/^(?:requestId|traceId|nonce|generatedAt)$/i.test(key))
    .sort()
    .reduce((result, key) => {
      result[key] = canonicalize(value[key]);
      return result;
    }, {});
}

async function digest(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalize(value) {
  return String(value).trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

async function notifyUpdate(favorite) {
  const kind = favorite.type === "artist" ? "アーティスト" : "楽曲";
  await chrome.notifications.create(`songsterr-watch:${favorite.id}`, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icon.png"),
    title: `${kind}に更新があります`,
    message: favorite.type === "song"
      ? favorite.lastChangeType === "publishedAt"
        ? `${favorite.artist} — ${favorite.title}\n公開日: ${formatPublishedAt(favorite.publishedAt)}`
        : `${favorite.artist} — ${favorite.title}`
      : `${favorite.title}の楽曲一覧が更新されました`,
    priority: 1
  });
}

function formatPublishedAt(value) {
  if (!value) return "不明";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const options = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? { dateStyle: "medium" }
    : { dateStyle: "medium", timeStyle: "short" };
  return new Intl.DateTimeFormat("ja-JP", options).format(date);
}
