/**
 * Adaptador ChatGPT (chatgpt.com / chat.openai.com).
 *
 * Funções puras sobre document/location. Nenhuma alteração de DOM acontece
 * aqui: apenas localização do campo, do botão de envio e da última resposta.
 */
(function (root) {
  "use strict";

  const g = root.AnonGuard;
  const adapters = (root.AnonAdapters = root.AnonAdapters || {});
  if (!g) return;

  function hostMatches(hostname, domains) {
    const host = String(hostname || "").toLowerCase();
    return domains.some((domain) => host === domain || host.endsWith("." + domain));
  }

  const COMPOSER_SELECTORS = [
    "#prompt-textarea",
    "form textarea",
    "textarea[data-id]",
    'div[contenteditable="true"][data-lexical-editor="true"]',
    'form div[contenteditable="true"]'
  ];

  const SEND_SELECTORS = [
    'button[data-testid="send-button"]',
    'button[data-testid="fruitjuice-send-button"]',
    'button[aria-label*="Send" i]',
    'button[aria-label*="Enviar" i]',
    'form button[type="submit"]'
  ];

  const RESPONSE_SELECTORS = [
    '[data-message-author-role="assistant"]',
    'article[data-testid^="conversation-turn"] [data-message-author-role="assistant"]',
    "article[data-testid^='conversation-turn'] .markdown"
  ];

  function findComposer(doc) {
    return g.queryFirst(doc, COMPOSER_SELECTORS, g.isEditableAndVisible) || g.findLargestEditable(doc);
  }

  function isSendButton(el) {
    const btn = g.closestButton(el);
    if (!btn || btn.disabled === true || btn.getAttribute("aria-disabled") === "true") return false;
    const testId = String(btn.getAttribute("data-testid") || "").toLowerCase();
    if (testId === "send-button" || testId === "fruitjuice-send-button") return true;
    const label = [btn.getAttribute("aria-label"), btn.getAttribute("title"), btn.textContent]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (/feedback|compartilhar|share/.test(label)) return false;
    return /\b(send|enviar)\b/.test(label);
  }

  function findSendButton(doc) {
    return g.queryFirst(doc, SEND_SELECTORS, (el) => g.isVisible(el) && isSendButton(el));
  }

  function getLastResponse(doc) {
    return g.lastVisibleText(doc, RESPONSE_SELECTORS);
  }

  adapters.chatgpt = {
    id: "chatgpt",
    label: "ChatGPT",
    matches(loc) {
      return hostMatches(loc && loc.hostname, ["chatgpt.com", "chat.openai.com"]);
    },
    findComposer,
    findSendButton,
    isSendButton,
    getLastResponse
  };
})(typeof window !== "undefined" ? window : globalThis);
