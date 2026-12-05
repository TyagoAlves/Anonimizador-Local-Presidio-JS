/**
 * Helpers puros de guarda de envio.
 *
 * Não dependem de chrome.* e podem ser testados em uma página comum. Toda a
 * lógica aqui é deliberadamente conservadora: qualquer dúvida sobre o campo ou
 * sobre o evento deve resultar em NÃO interceptar, para não quebrar o site, ou
 * em bloquear o envio, para não liberar texto sem validação.
 */
(function (root) {
  "use strict";

  const ns = (root.AnonGuard = root.AnonGuard || {});

  const INPUT_TYPES_PERMITIDOS = new Set([
    "text",
    "search",
    "url",
    "email",
    "tel",
    ""
  ]);

  function isElement(value) {
    return Boolean(value) && value.nodeType === 1;
  }

  function isVisible(el) {
    if (!isElement(el) || !el.isConnected) return false;
    if (typeof el.getClientRects === "function" && el.getClientRects().length === 0) return false;
    const style = root.getComputedStyle ? root.getComputedStyle(el) : null;
    if (!style) return true;
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
    if (Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isEditable(el) {
    if (!isElement(el) || !el.isConnected) return false;
    if (el.disabled === true || el.readOnly === true) return false;
    if (el.getAttribute && el.getAttribute("aria-disabled") === "true") return false;

    const tag = String(el.tagName || "").toUpperCase();
    if (tag === "TEXTAREA") return true;
    if (tag === "INPUT") {
      const type = String(el.getAttribute("type") || "").toLowerCase();
      return INPUT_TYPES_PERMITIDOS.has(type);
    }

    if (el.isContentEditable === true) return true;
    const attr = el.getAttribute ? el.getAttribute("contenteditable") : null;
    return attr === "" || attr === "true" || attr === "plaintext-only";
  }

  function isEditableAndVisible(el) {
    return isEditable(el) && isVisible(el);
  }

  function getEditableText(el) {
    if (!isElement(el)) return "";
    const tag = String(el.tagName || "").toUpperCase();
    if (tag === "TEXTAREA" || tag === "INPUT") return String(el.value || "");
    if (el.isContentEditable || el.getAttribute) {
      const text = typeof el.innerText === "string" ? el.innerText : el.textContent;
      return String(text || "");
    }
    return "";
  }

  function normalizarTextoComparacao(text) {
    return String(text || "").replace(/\r\n/g, "\n").replace(/\u00a0/g, " ").trim();
  }

  /**
   * Substitui o texto de um campo controlado por framework.
   * - textarea/input: usa o setter nativo e dispara input/change.
   * - contenteditable: usa execCommand("insertText") quando disponível,
   *   com fallback para textContent + InputEvent.
   *
   * Retorna true apenas se o texto final puder ser lido de volta.
   */
  function setEditableText(el, text) {
    if (!isEditable(el)) return false;
    const value = String(text == null ? "" : text);
    const tag = String(el.tagName || "").toUpperCase();

    if (tag === "TEXTAREA" || tag === "INPUT") {
      try {
        const proto = tag === "TEXTAREA" ? root.HTMLTextAreaElement.prototype : root.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
        setter.call(el, value);
      } catch (_) {
        el.value = value;
      }
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      return normalizarTextoComparacao(getEditableText(el)) === normalizarTextoComparacao(value);
    }

    if (typeof el.focus === "function") el.focus();
    try {
      const selection = root.getSelection ? root.getSelection() : null;
      if (selection && root.document) {
        const range = root.document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      const ok = typeof root.document.execCommand === "function"
        ? root.document.execCommand("insertText", false, value)
        : false;
      if (!ok && normalizarTextoComparacao(getEditableText(el)) !== normalizarTextoComparacao(value)) {
        el.textContent = value;
        el.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          composed: true,
          inputType: "insertText",
          data: value
        }));
      }
    } catch (_) {
      try {
        el.textContent = value;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: value }));
      } catch (__) {
        return false;
      }
    }

    return normalizarTextoComparacao(getEditableText(el)) === normalizarTextoComparacao(value);
  }

  /**
   * Enter envia; Shift+Enter quebra linha. Ctrl/Cmd+Enter também envia em
   * vários serviços. IME (isComposing / keyCode 229) nunca é interceptado.
   */
  function shouldInterceptKeydown(event) {
    if (!event || event.isComposing === true) return false;
    if (event.keyCode === 229) return false;
    if (event.key !== "Enter") return false;
    if (event.shiftKey === true || event.altKey === true) return false;
    return true;
  }

  function hashText(text) {
    // FNV-1a 32 bits: usado apenas para detectar se o campo mudou entre a
    // prévia e a autorização. Não é um hash criptográfico nem substitui o HMAC.
    let hash = 0x811c9dc5;
    const value = String(text || "");
    for (let i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function queryAll(doc, selectors, predicate) {
    const encontrados = [];
    if (!doc || typeof doc.querySelectorAll !== "function") return encontrados;
    for (const selector of selectors) {
      let nodes;
      try {
        nodes = doc.querySelectorAll(selector);
      } catch (_) {
        continue;
      }
      for (const el of nodes) {
        if (encontrados.includes(el)) continue;
        if (predicate && !predicate(el)) continue;
        encontrados.push(el);
      }
    }
    return encontrados;
  }

  function queryFirst(doc, selectors, predicate) {
    const all = queryAll(doc, selectors, predicate);
    return all.length > 0 ? all[0] : null;
  }

  function findLargestEditable(doc) {
    if (!doc || typeof doc.querySelectorAll !== "function") return null;
    const nodes = queryAll(
      doc,
      ['textarea', '[contenteditable="true"]', '[contenteditable=""]', '[contenteditable="plaintext-only"]'],
      isEditableAndVisible
    );
    let melhor = null;
    let melhorArea = 0;
    for (const el of nodes) {
      if (el.closest && el.closest("#anonimizador-local-host")) continue;
      const rect = el.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (rect.width < 160 || rect.height < 24) continue;
      if (area > melhorArea) {
        melhor = el;
        melhorArea = area;
      }
    }
    return melhor;
  }

  function closestButton(el) {
    if (!isElement(el)) return null;
    if (typeof el.closest !== "function") return null;
    return el.closest('button, [role="button"], input[type="submit"], a[role="button"]');
  }

  function isSendButtonLabel(el) {
    if (!isElement(el)) return false;
    const texto = [
      el.getAttribute("aria-label"),
      el.getAttribute("title"),
      el.getAttribute("data-testid"),
      el.getAttribute("data-tooltip"),
      el.textContent
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return /\b(send|enviar|submit|enviar mensagem|send message|send prompt)\b/.test(texto);
  }

  function isSendButtonElement(el) {
    const btn = closestButton(el);
    if (!btn) return false;
    if (btn.disabled === true || btn.getAttribute("aria-disabled") === "true") return false;
    if (!isVisible(btn)) return false;
    return isSendButtonLabel(btn);
  }

  function textOfNode(el) {
    if (!isElement(el)) return "";
    const text = typeof el.innerText === "string" ? el.innerText : el.textContent;
    return String(text || "").trim();
  }

  function lastVisibleText(doc, selectors) {
    const nodes = queryAll(doc, selectors, isVisible);
    for (let i = nodes.length - 1; i >= 0; i--) {
      const text = textOfNode(nodes[i]);
      if (text) return text;
    }
    return "";
  }

  function summarizeFindings(findings) {
    const counts = new Map();
    for (const f of Array.isArray(findings) ? findings : []) {
      const entity = String(f && f.entity ? f.entity : "PII");
      counts.set(entity, (counts.get(entity) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([entity, count]) => ({ entity, count }))
      .sort((a, b) => a.entity.localeCompare(b.entity));
  }

  function decideOutcome(result) {
    if (!result || result.approved !== true || !result.anonymized) return "block";
    if (!Array.isArray(result.findings) || result.findings.length === 0) return "review-empty";
    return "review-transform";
  }

  function sanitizeSettings(input) {
    if (root.AnonShared && typeof root.AnonShared.sanitizeSettings === "function") {
      return root.AnonShared.sanitizeSettings(input);
    }
    return input;
  }

  ns.isElement = isElement;
  ns.isVisible = isVisible;
  ns.isEditable = isEditable;
  ns.isEditableAndVisible = isEditableAndVisible;
  ns.getEditableText = getEditableText;
  ns.setEditableText = setEditableText;
  ns.normalizarTextoComparacao = normalizarTextoComparacao;
  ns.shouldInterceptKeydown = shouldInterceptKeydown;
  ns.hashText = hashText;
  ns.queryAll = queryAll;
  ns.queryFirst = queryFirst;
  ns.findLargestEditable = findLargestEditable;
  ns.closestButton = closestButton;
  ns.isSendButtonLabel = isSendButtonLabel;
  ns.isSendButtonElement = isSendButtonElement;
  ns.textOfNode = textOfNode;
  ns.lastVisibleText = lastVisibleText;
  ns.summarizeFindings = summarizeFindings;
  ns.decideOutcome = decideOutcome;
  ns.sanitizeSettings = sanitizeSettings;
})(typeof window !== "undefined" ? window : globalThis);
