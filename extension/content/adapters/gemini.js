/**
 * Adaptador Gemini (gemini.google.com).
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
    'rich-textarea .ql-editor[contenteditable="true"]',
    'rich-textarea div[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"][aria-label*="prompt" i]',
    "rich-textarea textarea",
    "form textarea"
  ];

  const SEND_SELECTORS = [
    'button[aria-label="Send message"]',
    'button[aria-label*="Send" i]',
    'button[aria-label*="Enviar" i]',
    "button.send-button",
    'form button[type="submit"]'
  ];

  const RESPONSE_SELECTORS = [
    "model-response",
    ".model-response-text",
    "message-content .markdown",
    "message-content"
  ];

  function findComposer(doc) {
    return g.queryFirst(doc, COMPOSER_SELECTORS, g.isEditableAndVisible) || g.findLargestEditable(doc);
  }

  function isSendButton(el) {
    const btn = g.closestButton(el);
    if (!btn || btn.disabled === true || btn.getAttribute("aria-disabled") === "true") return false;
    if (btn.classList && btn.classList.contains("send-button")) return true;
    const label = [btn.getAttribute("aria-label"), btn.getAttribute("title"), btn.textContent]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (/feedback|compartilhar|share|microphone|microfone/.test(label)) return false;
    return /\b(send|enviar|submit)\b/.test(label);
  }

  function findSendButton(doc) {
    return g.queryFirst(doc, SEND_SELECTORS, (el) => g.isVisible(el) && isSendButton(el));
  }

  function getLastResponse(doc) {
    return g.lastVisibleText(doc, RESPONSE_SELECTORS);
  }

  adapters.gemini = {
    id: "gemini",
    label: "Gemini",
    matches(loc) {
      return hostMatches(loc && loc.hostname, ["gemini.google.com"]);
    },
    findComposer,
    findSendButton,
    isSendButton,
    getLastResponse
  };
})(typeof window !== "undefined" ? window : globalThis);
