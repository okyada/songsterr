const elements = {
  list: document.querySelector("#favorites"),
  empty: document.querySelector("#empty"),
  template: document.querySelector("#favoriteTemplate"),
  refresh: document.querySelector("#refresh"),
  interval: document.querySelector("#interval"),
  notifications: document.querySelector("#notifications"),
  status: document.querySelector("#statusText"),
  count: document.querySelector("#allCount")
};

let state = { favorites: [], settings: {}, lastRun: null };
let filter = "all";

document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((item) => item.classList.toggle("active", item === tab));
  filter = tab.dataset.filter;
  render();
}));

elements.refresh.addEventListener("click", async () => {
  elements.refresh.classList.add("loading");
  elements.status.textContent = "更新を確認しています…";
  await chrome.runtime.sendMessage({ type: "checkNow" });
  await load();
  elements.refresh.classList.remove("loading");
});

elements.interval.addEventListener("change", saveSettings);
elements.notifications.addEventListener("change", saveSettings);
document.querySelector("#openSongsterr").addEventListener("click", () => chrome.tabs.create({ url: "https://www.songsterr.com/" }));

async function saveSettings() {
  await chrome.runtime.sendMessage({
    type: "updateSettings",
    settings: {
      intervalMinutes: Number(elements.interval.value),
      notificationsEnabled: elements.notifications.checked
    }
  });
}

async function load() {
  const response = await chrome.runtime.sendMessage({ type: "getState" });
  if (!response?.ok) return;
  state = response;
  elements.interval.value = String(state.settings.intervalMinutes || 60);
  elements.notifications.checked = state.settings.notificationsEnabled !== false;
  render();
}

function render() {
  const favorites = state.favorites.filter((item) => filter === "all" || item.type === filter);
  elements.count.textContent = state.favorites.length;
  elements.list.replaceChildren();
  elements.empty.hidden = favorites.length > 0;
  elements.list.hidden = favorites.length === 0;
  elements.status.textContent = state.lastRun
    ? `最終確認 ${relativeTime(state.lastRun)}`
    : "お気に入りは自動で確認されます";

  for (const favorite of favorites) {
    const card = elements.template.content.firstElementChild.cloneNode(true);
    card.classList.toggle("unread", favorite.unread);
    card.querySelector(".type-icon").textContent = favorite.type === "song" ? "♫" : "♬";
    card.querySelector(".title").textContent = favorite.title;
    card.querySelector(".artist").textContent = favorite.type === "song" ? favorite.artist : "アーティスト";
    card.querySelector(".published").textContent = favorite.type === "song"
      ? `公開日 ${formatPublishedAt(favorite.publishedAt)}`
      : "";
    const meta = card.querySelector(".meta");
    meta.textContent = favorite.error
      ? favorite.error
      : favorite.lastUpdatedAt
        ? `更新あり · ${relativeTime(favorite.lastUpdatedAt)}`
        : favorite.lastCheckedAt ? `確認済み · ${relativeTime(favorite.lastCheckedAt)}` : "初回確認待ち";
    meta.classList.toggle("error", Boolean(favorite.error));
    card.querySelector(".card-main").addEventListener("click", async () => {
      await chrome.runtime.sendMessage({ type: "markSeen", id: favorite.id });
      chrome.tabs.create({ url: favorite.url });
    });
    card.querySelector(".remove").addEventListener("click", async () => {
      await chrome.runtime.sendMessage({ type: "removeFavorite", id: favorite.id });
      await load();
    });
    elements.list.append(card);
  }
}

function relativeTime(value) {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  const ranges = [[86400, "day"], [3600, "hour"], [60, "minute"]];
  for (const [unitSeconds, unit] of ranges) {
    if (Math.abs(seconds) >= unitSeconds) {
      return new Intl.RelativeTimeFormat("ja", { numeric: "auto" }).format(Math.round(seconds / unitSeconds), unit);
    }
  }
  return "たった今";
}

function formatPublishedAt(value) {
  if (!value) return "取得待ち";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const options = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? { year: "numeric", month: "short", day: "numeric" }
    : { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
  return new Intl.DateTimeFormat("ja-JP", options).format(date);
}

load();
