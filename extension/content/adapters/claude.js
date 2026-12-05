/**
 * Adaptador Claude (claude.ai).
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
    'div[contenteditable="true"].ProseMirror',
    'div[contenteditable="true"][data-placeholder]',
    'fieldset div[contenteditable="true"]',
    '[data-testid="chat-input"]',
    "form textarea"
  ];

  const SEND_SELECTORS = [
    'button[aria-label="Send Message"]',
    'button[aria-label*="Send" i]',
    'button[aria-label*="Enviar" i]',
    'button[data-testid="send-button"]',
    'form button[type="submit"]'
  ];

  const RESPONSE_SELECTORS = [
    '[data-testid="assistant-message"]',
    ".font-claude-message",
    "div[data-is-streaming] .prose",
    ".prose"
  ];

  function findComposer(doc) {
    return g.queryFirst(doc, COMPOSER_SELECTORS, g.isEditableAndVisible) || g.findLargestEditable(doc);
  }

  function isSendButton(el) {
    const btn = g.closestButton(el);
    if (!btn || btn.disabled === true || btn.getAttribute("aria-disabled") === "true") return false;
    const testId = String(btn.getAttribute("data-testid") || "").toLowerCase();
    if (testId === "send-button") return true;
    const label = [btn.getAttribute("aria-label"), btn.getAttribute("title"), btn.textContent]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (/feedback|compartilhar|share/.test(label)) return false;
    return /\b(send|enviar|submit)\b/.test(label);
  }

  function findSendButton(doc) {
    return g.queryFirst(doc, SEND_SELECTORS, (el) => g.isVisible(el) && isSendButton(el));
  }

  function getLastResponse(doc) {
    return g.lastVisibleText(doc, RESPONSE_SELECTORS);
  }

  adapters.claude = {
    id: "claude",
    label: "Claude",
    matches(loc) {
      return hostMatches(loc && loc.hostname, ["claude.ai"]);
    },
    findComposer,
    findSendButton,
    isSendButton,
    getLastResponse
  };
})(typeof window !== "undefined" ? window : globalThis);
