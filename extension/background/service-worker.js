/**
 * Service worker MV3.
 *
 * Responsabilidades:
 * - Inicializar e sanitizar as preferências persistidas (somente não sensíveis).
 * - Responder ao popup/options/content scripts.
 * - Atualizar o badge por aba com o estado reportado pelo content script.
 *
 * Não recebe, não armazena e não registra prompt, resposta ou mapa de reversão.
 */
importScripts(chrome.runtime.getURL("shared/settings.js"));

const Shared = self.AnonShared;
const STORAGE_KEY = "settings";

async function ensureSettings() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const original = stored && Object.prototype.hasOwnProperty.call(stored, STORAGE_KEY)
    ? stored[STORAGE_KEY]
    : null;
  const clean = Shared.sanitizeSettings(original);
  if (original === null || JSON.stringify(original) !== JSON.stringify(clean)) {
    await chrome.storage.local.set({ [STORAGE_KEY]: clean });
  }
  return clean;
}

async function getSettings() {
  try {
    return await ensureSettings();
  } catch (_) {
    return Shared.cloneDefaults();
  }
}

function clearBadge(tabId) {
  if (!Number.isInteger(tabId)) return;
  try {
    void chrome.action.setBadgeText({ tabId, text: "" });
  } catch (_) {
    // Sem badge disponível neste contexto.
  }
}

function updateBadge(tabId, state) {
  if (!Number.isInteger(tabId)) return;
  const info = state && typeof state === "object" ? state : {};
  let text = "";
  let color = "#64748b";

  if (info.enabled === true && info.supported === true && info.siteEnabled === true) {
    text = "ON";
    color = "#5e568a";
  } else if (info.enabled === true) {
    text = "OFF";
    color = "#64748b";
  }

  try {
    void chrome.action.setBadgeBackgroundColor({ tabId, color });
    void chrome.action.setBadgeText({ tabId, text });
  } catch (_) {
    // O service worker pode estar acordando; a próxima mensagem atualiza.
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void ensureSettings();
});

chrome.runtime.onStartup.addListener(() => {
  void ensureSettings();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo && changeInfo.status === "loading") clearBadge(tabId);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  if (message.type === "anon:get-settings") {
    getSettings().then((settings) => {
      sendResponse({ ok: true, settings });
    });
    return true;
  }

  if (message.type === "anon:set-settings") {
    const clean = Shared.sanitizeSettings(message.settings);
    chrome.storage.local
      .set({ [STORAGE_KEY]: clean })
      .then(() => sendResponse({ ok: true, settings: clean }))
      .catch(() => sendResponse({ ok: false, settings: clean }));
    return true;
  }

  if (message.type === "anon:state") {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    updateBadge(tabId, message.state);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "anon:open-options") {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "anon:get-version") {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }

  return false;
});
