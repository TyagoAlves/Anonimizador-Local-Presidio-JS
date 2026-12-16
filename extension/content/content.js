/**
 * Content script principal da extensão.
 *
 * Fluxo de envio:
 *   1. Intercepta Enter, clique no botão de enviar e submit de formulário.
 *   2. Lê o campo do site e executa o MESMO Pipeline.run da aplicação web.
 *   3. Se a validação fail-closed bloquear, o envio fica bloqueado.
 *   4. Se aprovar, mostra uma prévia em Shadow DOM fechado.
 *   5. Só substitui o campo e envia após autorização explícita do usuário.
 *
 * Privacidade:
 * - Nenhum texto de prompt, resposta ou mapa é enviado para fora da página.
 * - O mapa de reversão vive apenas na memória deste content script.
 * - O storage guarda apenas preferências não sensíveis (shared/settings.js).
 * - A página hospedeira continua sendo uma fronteira de confiança separada:
 *   o Shadow DOM fechado não impede que o site leia o que está no campo dele.
 */
(function () {
  "use strict";

  const core = window.PresidioLocal;
  const guard = window.AnonGuard;
  const shared = window.AnonShared;
  const sessionFactory = window.AnonSession;
  const audit = window.AnonAudit;
  const adapters = window.AnonAdapters;

  if (!core || !core.Pipeline || !guard || !shared || !sessionFactory || !audit || !adapters) return;

  const HOST_ID = "anonimizador-local-host";
  if (document.getElementById(HOST_ID)) return;

  function pickAdapter() {
    const loc = window.location;
    for (const id of shared.SITE_IDS) {
      const adapter = adapters[id];
      if (adapter && typeof adapter.matches === "function" && adapter.matches(loc)) return adapter;
    }
    return null;
  }

  const state = {
    settings: shared.cloneDefaults(),
    adapter: pickAdapter(),
    session: sessionFactory.createSession(),
    pending: null,
    approvedHash: null,
    bypassUntil: 0,
    busy: false,
    customTerms: "",
    lastReported: ""
  };

  if (!state.adapter) return;

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function runtimeMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(response || null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function isActive() {
    return Boolean(
      state.adapter &&
      state.settings.enabled &&
      state.settings.sites[state.adapter.id]
    );
  }

  function buildOptions() {
    return {
      mode: state.settings.mode,
      allowReversal: state.settings.mode === "tag_num" && state.settings.allowReversal === true,
      enabledEntities: shared.entitySet(state.settings),
      customTerms: state.customTerms
    };
  }

  // ==================== UI ====================

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.all = "initial";
  host.style.position = "fixed";
  host.style.zIndex = "2147483647";
  host.style.right = "18px";
  host.style.bottom = "18px";
  host.style.maxWidth = "calc(100vw - 24px)";
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: "closed" });

  // Fallback mínimo caso a página bloqueie o CSS web-accessible.
  const fallbackStyle = document.createElement("style");
  fallbackStyle.textContent =
    ".panel[hidden],.fab[hidden]{display:none!important}" +
    ".panel{width:420px;max-width:calc(100vw - 24px);max-height:80vh;overflow:auto;background:#0e121a;color:#e2e8f0;border:1px solid rgba(255,255,255,.14);border-radius:14px;padding:14px;font:13px/1.45 system-ui,sans-serif}" +
    ".fab{display:inline-flex;align-items:center;gap:8px;padding:10px 14px;border-radius:999px;border:1px solid rgba(167,156,214,.45);background:#5e568a;color:#fff;font:700 13px system-ui,sans-serif;cursor:pointer}" +
    "textarea,input,select,button{font:inherit}";
  shadow.append(fallbackStyle);

  try {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = chrome.runtime.getURL("content/overlay.css");
    shadow.append(link);
  } catch (_) {
    // O fallback acima mantém o painel utilizável.
  }

  function h(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const key of Object.keys(attrs)) {
        const value = attrs[key];
        if (value === null || value === undefined || value === false) continue;
        if (key === "class") node.className = String(value);
        else if (key === "text") node.textContent = String(value);
        else if (value === true) node.setAttribute(key, "");
        else node.setAttribute(key, String(value));
      }
    }
    if (children !== null && children !== undefined) {
      for (const child of Array.isArray(children) ? children : [children]) {
        if (child === null || child === undefined) continue;
        node.append(typeof child === "string" ? document.createTextNode(child) : child);
      }
    }
    return node;
  }

  function shieldIcon() {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("role", "img");
    svg.setAttribute("focusable", "false");
    const outline = document.createElementNS(NS, "path");
    outline.setAttribute("d", "M12 2.5 20 5.6v5.2c0 5-3.4 9.2-8 10.7-4.6-1.5-8-5.7-8-10.7V5.6L12 2.5Z");
    outline.setAttribute("fill", "none");
    outline.setAttribute("stroke", "currentColor");
    outline.setAttribute("stroke-width", "1.7");
    outline.setAttribute("stroke-linejoin", "round");
    const keyhole = document.createElementNS(NS, "path");
    keyhole.setAttribute("d", "M12 9.2a2 2 0 0 1 1 3.7V16h-2v-3.1a2 2 0 0 1 1-3.7Z");
    keyhole.setAttribute("fill", "currentColor");
    svg.append(outline, keyhole);
    return svg;
  }

  // Construção via DOM (sem innerHTML) para funcionar em páginas que impõem
  // Trusted Types, como alguns produtos do Google.
  const wrap = h("div", null, [
    h("button", {
      class: "fab",
      id: "anon-fab",
      type: "button",
      "aria-expanded": "false",
      "aria-controls": "anon-panel"
    }, [
      h("span", { class: "fab-shield", "aria-hidden": "true" }, [shieldIcon()]),
      h("span", { class: "fab-label", id: "anon-fab-label", text: "Proteção" }),
      h("span", { class: "fab-dot", id: "anon-fab-dot", "aria-hidden": "true" })
    ]),

    h("section", {
      class: "panel",
      id: "anon-panel",
      hidden: true,
      role: "dialog",
      "aria-label": "Anonimizador Local"
    }, [
      h("header", { class: "panel-head" }, [
        h("div", { class: "brand" }, [
          h("span", { class: "brand-mark", "aria-hidden": "true", text: "AL" }),
          h("div", { class: "brand-text" }, [
            h("h1", { text: "Anonimizador Local" }),
            h("p", { id: "anon-site-label", text: "Detecção e validação locais" })
          ])
        ]),
        h("button", {
          class: "icon-btn close",
          id: "anon-close",
          type: "button",
          "aria-label": "Fechar painel",
          text: "×"
        })
      ]),

      h("div", { class: "status-row" }, [
        h("span", { class: "status-dot", id: "anon-status-dot", "aria-hidden": "true" }),
        h("span", { class: "status-text", id: "anon-status-text", text: "Proteção ativa" }),
        h("label", { class: "switch", title: "Ativar ou desativar a proteção" }, [
          h("input", { id: "anon-enabled", type: "checkbox", "aria-label": "Proteção ativa" }),
          h("span", { class: "switch-track", "aria-hidden": "true" }, [
            h("span", { class: "switch-thumb" })
          ])
        ])
      ]),

      h("div", { class: "field-row" }, [
        h("label", { class: "field-label", for: "anon-mode", text: "Modo de transformação" }),
        h("select", { id: "anon-mode", class: "select" }, [
          h("option", { value: "tag", text: "Tags por tipo (<CPF>, <EMAIL>)" }),
          h("option", { value: "redact", text: "Redigir ([REMOVIDO])" }),
          h("option", { value: "mask", text: "Mascarar parcialmente" }),
          h("option", { value: "hmac", text: "Pseudonimizar com HMAC" }),
          h("option", { value: "tag_num", text: "Tags numeradas (<CPF_1>)" })
        ])
      ]),

      h("label", { class: "check", id: "anon-reversal-row", hidden: true }, [
        h("input", { id: "anon-allow-reversal", type: "checkbox" }),
        h("span", { text: "Permitir reidentificação nesta sessão (mapa só em memória)" })
      ]),

      h("div", { class: "actions-row quick-actions" }, [
        h("button", { class: "btn primary", id: "anon-analyze", type: "button", text: "Analisar prompt atual" })
      ]),

      h("section", { class: "preview", id: "anon-preview", hidden: true }, [
        h("div", { class: "section-head" }, [
          h("span", { class: "section-title", text: "Prévia de envio" }),
          h("span", { class: "risk-badge", id: "anon-risk", hidden: true })
        ]),
        h("div", { class: "chips", id: "anon-findings" }),
        h("div", { class: "warnings", id: "anon-warnings" }),

        h("div", { class: "field-head" }, [
          h("label", { class: "field-label", for: "anon-output", text: "Saída validada" }),
          h("button", { class: "mini", id: "anon-copy-output", type: "button", disabled: true, text: "Copiar" })
        ]),
        h("textarea", {
          class: "output",
          id: "anon-output",
          readonly: true,
          placeholder: "A saída só é liberada após passar pelo validador fail-closed."
        }),

        h("div", { class: "banner blocked", id: "anon-blocked", hidden: true }),
        h("p", { class: "hint", id: "anon-validation-note" }),

        h("label", { class: "check authorize" }, [
          h("input", { id: "anon-authorize", type: "checkbox" }),
          h("span", { id: "anon-authorize-label", text: "Autorizo substituir o texto no campo e enviar." })
        ]),

        h("div", { class: "actions-row" }, [
          h("button", { class: "btn primary", id: "anon-send", type: "button", disabled: true, text: "Substituir e enviar" }),
          h("button", { class: "btn", id: "anon-replace", type: "button", disabled: true, text: "Só substituir" }),
          h("button", { class: "btn ghost", id: "anon-cancel", type: "button", text: "Cancelar" })
        ])
      ]),

      h("section", { class: "preview", id: "anon-last-sent", hidden: true }, [
        h("div", { class: "section-head" }, [
          h("span", { class: "section-title", text: "Último texto colocado no campo" }),
          h("button", { class: "mini", id: "anon-copy-last-sent", type: "button", disabled: true, text: "Copiar" })
        ]),
        h("p", { class: "hint", text: "Confira o que a extensão aplicou antes do envio. O site pode transformar o texto; verifique também o campo." }),
        h("textarea", {
          class: "output",
          id: "anon-last-sent-text",
          readonly: true,
          placeholder: "Nenhum texto aplicado nesta sessão."
        })
      ]),

      h("div", { class: "section-head response-head" }, [
        h("span", { class: "section-title", text: "Verificar resposta" }),
        h("span", { class: "pill", id: "anon-response-audit", text: "não analisada" })
      ]),
      h("p", { class: "hint", text: "Verifica o texto visível da última resposta em busca de entidades detectáveis, sem exibir os valores." }),
      h("div", { class: "actions-row" }, [
        h("button", { class: "btn", id: "anon-audit-response", type: "button", text: "Verificar última resposta" })
      ]),

      h("div", { class: "section-head response-head" }, [
        h("span", { class: "section-title", text: "Reidentificar resposta" }),
        h("span", { class: "pill", id: "anon-map-pill", text: "0 tokens" })
      ]),
      h("p", { class: "hint", text: "A reidentificação só acontece ao clicar e é exibida apenas neste painel. A página não é alterada." }),
      h("div", { class: "actions-row" }, [
        h("button", { class: "btn", id: "anon-reidentify", type: "button", text: "Reidentificar última resposta" }),
        h("button", { class: "btn ghost", id: "anon-copy-response", type: "button", disabled: true, text: "Copiar" })
      ]),
      h("textarea", {
        class: "output response",
        id: "anon-response",
        readonly: true,
        placeholder: "Nenhuma resposta reidentificada nesta sessão."
      }),

      h("div", { class: "section-title terms-title", text: "Termos extras (só nesta aba)" }),
      h("p", { class: "hint", text: "Não são salvos. Use para codinomes ou nomes internos deste atendimento." }),
      h("div", { class: "actions-row" }, [
        h("input", {
          class: "text-input",
          id: "anon-custom-terms",
          type: "text",
          maxlength: "200",
          placeholder: "Ex.: Projeto Atlas, codinome X"
        }),
        h("button", { class: "btn", id: "anon-apply-terms", type: "button", text: "Aplicar" })
      ]),

      h("div", { class: "session-row" }, [
        h("span", { class: "session-stats", id: "anon-session-stats", text: "0 tokens reversíveis em memória" }),
        h("button", { class: "btn danger ghost", id: "anon-clear-session", type: "button", text: "Limpar sessão" })
      ]),

      h("div", { class: "panel-status", id: "anon-panel-status", role: "status", "aria-live": "polite" }),

      h("p", { class: "note" }, [
        h("strong", { text: "Limites:" }),
        " a detecção é heurística e não garante 0% de PII. O site hospedeiro pode ler o campo original. A saída validada só substitui o campo após sua autorização explícita. Sem rede, sem telemetria e sem armazenamento de prompts, respostas ou mapas."
      ])
    ])
  ]);

  const ui = {
    fab: wrap.querySelector("#anon-fab"),
    fabLabel: wrap.querySelector("#anon-fab-label"),
    fabDot: wrap.querySelector("#anon-fab-dot"),
    panel: wrap.querySelector("#anon-panel"),
    close: wrap.querySelector("#anon-close"),
    siteLabel: wrap.querySelector("#anon-site-label"),
    statusDot: wrap.querySelector("#anon-status-dot"),
    statusText: wrap.querySelector("#anon-status-text"),
    enabled: wrap.querySelector("#anon-enabled"),
    mode: wrap.querySelector("#anon-mode"),
    reversalRow: wrap.querySelector("#anon-reversal-row"),
    allowReversal: wrap.querySelector("#anon-allow-reversal"),
    analyze: wrap.querySelector("#anon-analyze"),
    preview: wrap.querySelector("#anon-preview"),
    risk: wrap.querySelector("#anon-risk"),
    findings: wrap.querySelector("#anon-findings"),
    warnings: wrap.querySelector("#anon-warnings"),
    output: wrap.querySelector("#anon-output"),
    copyOutput: wrap.querySelector("#anon-copy-output"),
    blocked: wrap.querySelector("#anon-blocked"),
    validationNote: wrap.querySelector("#anon-validation-note"),
    authorize: wrap.querySelector("#anon-authorize"),
    authorizeLabel: wrap.querySelector("#anon-authorize-label"),
    send: wrap.querySelector("#anon-send"),
    replace: wrap.querySelector("#anon-replace"),
    cancel: wrap.querySelector("#anon-cancel"),
    lastSent: wrap.querySelector("#anon-last-sent"),
    lastSentText: wrap.querySelector("#anon-last-sent-text"),
    copyLastSent: wrap.querySelector("#anon-copy-last-sent"),
    auditResponse: wrap.querySelector("#anon-audit-response"),
    responseAudit: wrap.querySelector("#anon-response-audit"),
    reidentify: wrap.querySelector("#anon-reidentify"),
    copyResponse: wrap.querySelector("#anon-copy-response"),
    response: wrap.querySelector("#anon-response"),
    customTerms: wrap.querySelector("#anon-custom-terms"),
    applyTerms: wrap.querySelector("#anon-apply-terms"),
    sessionStats: wrap.querySelector("#anon-session-stats"),
    mapPill: wrap.querySelector("#anon-map-pill"),
    clearSession: wrap.querySelector("#anon-clear-session"),
    panelStatus: wrap.querySelector("#anon-panel-status")
  };

  shadow.append(wrap);

  // Eventos do painel não devem chegar aos handlers da página hospedeira.
  for (const type of [
    "click",
    "dblclick",
    "mousedown",
    "mouseup",
    "pointerdown",
    "pointerup",
    "keydown",
    "keypress",
    "keyup",
    "paste",
    "input",
    "change",
    "submit"
  ]) {
    host.addEventListener(type, (event) => event.stopPropagation());
  }

  function setPanelStatus(text, tone) {
    if (!ui.panelStatus) return;
    ui.panelStatus.textContent = text || "";
    ui.panelStatus.className = "panel-status" + (tone ? " " + tone : "");
  }

  function showPanel() {
    ui.panel.hidden = false;
    ui.fab.hidden = true;
    ui.fab.setAttribute("aria-expanded", "true");
    updateStatusUI();
  }

  function hidePreview() {
    ui.preview.hidden = true;
    ui.risk.hidden = true;
    ui.risk.textContent = "";
    ui.findings.replaceChildren();
    ui.warnings.replaceChildren();
    ui.output.value = "";
    ui.copyOutput.disabled = true;
    ui.blocked.hidden = true;
    ui.blocked.replaceChildren();
    ui.blocked.className = "banner blocked";
    ui.validationNote.textContent = "";
    ui.authorize.checked = false;
    ui.authorize.disabled = false;
    ui.send.disabled = true;
    ui.replace.disabled = true;
    ui.replace.hidden = false;
  }

  function closePanel() {
    state.pending = null;
    hidePreview();
    ui.response.value = "";
    ui.copyResponse.disabled = true;
    resetResponseAudit();
    ui.panel.hidden = true;
    ui.fab.hidden = false;
    ui.fab.setAttribute("aria-expanded", "false");
    setPanelStatus("");
    renderSessionStats();
    reportState();
  }

  function renderChips(summary) {
    ui.findings.replaceChildren();
    if (summary.length === 0) {
      const empty = document.createElement("span");
      empty.className = "chip muted";
      empty.textContent = "Nenhuma entidade detectada";
      ui.findings.append(empty);
      return;
    }
    for (const item of summary) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = `${item.entity} ×${item.count}`;
      chip.title = `${item.count} ocorrência(s) de ${item.entity}`;
      ui.findings.append(chip);
    }
  }

  function renderWarnings(result) {
    ui.warnings.replaceChildren();
    const risk = result && result.risk;
    if (!risk) return;

    const messages = [];
    if (Array.isArray(risk.warnings)) {
      for (const warning of risk.warnings) {
        if (warning && warning.message) messages.push(warning.message);
      }
    }
    if (Array.isArray(risk.unverifiedSuspects) && risk.unverifiedSuspects.length > 0) {
      messages.push(`${risk.unverifiedSuspects.length} trecho(s) suspeito(s) não classificado(s) pelo detector.`);
    }

    for (const message of messages.slice(0, 4)) {
      const item = document.createElement("div");
      item.className = "warning-item";
      item.textContent = message;
      ui.warnings.append(item);
    }
  }

  function renderRisk(result) {
    const risk = result && result.risk;
    if (!risk) {
      ui.risk.hidden = true;
      return;
    }
    const level = String(risk.level || "BAIXO").toLowerCase();
    ui.risk.hidden = false;
    ui.risk.className = "risk-badge risk-" + level;
    ui.risk.textContent = `Risco ${String(risk.level || "BAIXO")} · ${risk.totalFindings} entidade(s) · ${risk.highSensitivityCount} de alta sensibilidade`;
  }

  function renderPreview(pending) {
    const result = pending.result;
    hidePreview();
    ui.preview.hidden = false;
    ui.authorize.disabled = false;

    const outcome = guard.decideOutcome(result);
    renderRisk(result);
    renderChips(guard.summarizeFindings(result.findings));
    renderWarnings(result);
    ui.output.value = pending.outputText;
    ui.copyOutput.disabled = !pending.outputText;

    if (outcome === "review-empty") {
      ui.blocked.hidden = false;
      ui.blocked.className = "banner info";
      ui.blocked.textContent =
        "Nenhuma entidade foi detectada. Ausência de detecção não garante ausência de dados pessoais; confirme apenas se revisou o texto.";
      ui.authorizeLabel.textContent =
        "Estou ciente de que a ausência de detecção não garante ausência de dados pessoais.";
      ui.send.textContent = "Enviar mesmo assim";
      ui.replace.hidden = true;
      ui.validationNote.textContent = "Validação concluída com ressalva: a ferramenta não garante 0% de PII.";
    } else {
      ui.authorizeLabel.textContent = "Autorizo substituir o texto no campo e enviar.";
      ui.send.textContent = "Substituir e enviar";
      ui.replace.hidden = false;
      ui.blocked.hidden = true;
      ui.validationNote.textContent = "Validação concluída com ressalva. Revise a saída antes de autorizar o envio.";
    }

    if (pending.mapped > 0) {
      ui.validationNote.textContent += " Mapa de reidentificação mantido somente em memória nesta sessão.";
    }
  }

  function renderBlocked(result) {
    hidePreview();
    ui.preview.hidden = false;
    renderRisk(result);
    renderChips(guard.summarizeFindings(result && result.findings));
    renderWarnings(result);

    ui.blocked.hidden = false;
    ui.blocked.className = "banner blocked";
    const reasons = result && result.validation && Array.isArray(result.validation.reasons)
      ? result.validation.reasons.slice()
      : [];
    if (result && result.error) {
      reasons.push({
        code: result.error.code || "PIPELINE_ERROR",
        message: result.error.message || "Falha no processamento local."
      });
    }
    if (reasons.length === 0) {
      reasons.push({ code: "BLOCKED", message: "Saída não aprovada pelo validador fail-closed." });
    }
    for (const reason of reasons) {
      const line = document.createElement("div");
      line.className = "reason";
      line.textContent = `[${reason.code || "BLOCKED"}] ${reason.message || "Saída bloqueada."}`;
      ui.blocked.append(line);
    }

    ui.authorize.disabled = true;
    ui.authorize.checked = false;
    ui.authorizeLabel.textContent = "O envio permanece bloqueado até uma nova análise aprovada.";
    ui.send.disabled = true;
    ui.replace.disabled = true;
    ui.output.value = "";
    ui.copyOutput.disabled = true;
    ui.validationNote.textContent = "Nada foi liberado. Corrija o texto ou reduza entidades desabilitadas e analise novamente.";
  }

  function renderSessionStats() {
    const stats = state.session.stats();
    const texto = `${stats.tokens} token(s) reversível(is) em memória`;
    if (ui.sessionStats) ui.sessionStats.textContent = texto;
    if (ui.mapPill) ui.mapPill.textContent = `${stats.tokens} token(s)`;
    if (ui.customTerms && ui.customTerms.value !== state.customTerms) {
      ui.customTerms.value = state.customTerms;
    }
  }

  function updateStatusUI() {
    const adapter = state.adapter;
    const siteOn = adapter && state.settings.sites[adapter.id];
    const active = Boolean(state.settings.enabled && siteOn);

    ui.siteLabel.textContent = adapter
      ? `${adapter.label} · ${window.location.hostname}`
      : "Site sem adaptador";

    if (!adapter) {
      ui.statusText.textContent = "Sem adaptador para este site";
    } else if (!state.settings.enabled) {
      ui.statusText.textContent = "Proteção desativada";
    } else if (!siteOn) {
      ui.statusText.textContent = "Desativada neste site";
    } else {
      ui.statusText.textContent = "Proteção ativa";
    }

    ui.statusDot.className = "status-dot " + (active ? "on" : "off");
    ui.fabDot.className = "fab-dot " + (active ? "on" : "off");
    ui.fabLabel.textContent = active ? "Proteção ativa" : "Proteção";
    ui.enabled.checked = Boolean(state.settings.enabled);
    ui.analyze.disabled = !active;
    renderSessionStats();
  }

  function renderSettings() {
    ui.enabled.checked = Boolean(state.settings.enabled);
    ui.mode.value = state.settings.mode;
    const reversible = state.settings.mode === "tag_num";
    ui.reversalRow.hidden = !reversible;
    ui.allowReversal.checked = reversible && state.settings.allowReversal === true;
    ui.allowReversal.disabled = !reversible;
    updateStatusUI();
  }

  function getStatePayload() {
    const stats = state.session.stats();
    return {
      supported: Boolean(state.adapter),
      adapter: state.adapter ? state.adapter.id : null,
      siteEnabled: Boolean(state.adapter && state.settings.sites[state.adapter.id]),
      enabled: Boolean(state.settings.enabled),
      active: isActive(),
      mode: state.settings.mode,
      allowReversal: state.settings.allowReversal,
      mapSize: stats.tokens,
      integrations: stats.integrations,
      pending: Boolean(state.pending),
      busy: state.busy
    };
  }

  function reportState() {
    const payload = getStatePayload();
    const serialized = JSON.stringify(payload);
    if (serialized === state.lastReported) return;
    state.lastReported = serialized;
    void runtimeMessage({ type: "anon:state", state: payload });
  }

  function hidePreviewKeepPanel() {
    hidePreview();
    renderSessionStats();
  }

  // ==================== CONFIGURAÇÕES ====================

  function applySettings(next, options) {
    const initial = Boolean(options && options.initial);
    const clean = shared.sanitizeSettings(next);
    const changed = !shared.settingsEqual(state.settings, clean);
    const sensitiveChange =
      state.settings.mode !== clean.mode ||
      state.settings.allowReversal !== clean.allowReversal ||
      JSON.stringify(state.settings.entities) !== JSON.stringify(clean.entities);

    state.settings = clean;
    if (!initial && (changed || sensitiveChange)) {
      state.approvedHash = null;
      if (state.pending) {
        state.pending = null;
        hidePreviewKeepPanel();
      }
    }
    if (!initial && (!clean.enabled || !clean.sites[state.adapter.id])) {
      state.pending = null;
      hidePreviewKeepPanel();
      setPanelStatus("Proteção desativada. O envio no site não será interceptado.", "warn");
    }
    renderSettings();
    reportState();
  }

  async function loadSettings() {
    const response = await runtimeMessage({ type: "anon:get-settings" });
    if (response && response.ok && response.settings) {
      applySettings(response.settings, { initial: true });
    } else {
      applySettings(state.settings, { initial: true });
    }
  }

  async function updateSettings(patch) {
    const next = shared.mergeSettings(state.settings, patch);
    applySettings(next, { initial: false });
    const response = await runtimeMessage({ type: "anon:set-settings", settings: next });
    if (response && response.ok && response.settings) {
      applySettings(response.settings, { initial: false });
      setPanelStatus("Configuração salva localmente.", "ok");
    } else {
      setPanelStatus("A configuração vale nesta aba, mas não foi possível salvá-la.", "warn");
    }
    return next;
  }

  // ==================== ANÁLISE E ENVIO ====================

  async function analyzeCurrent(options) {
    const fromSend = Boolean(options && options.fromSend);
    const sendButton = options && options.sendButton ? options.sendButton : null;

    if (!state.adapter) {
      setPanelStatus("Nenhum adaptador disponível para este site.", "warn");
      return { ok: false };
    }
    if (!isActive()) {
      setPanelStatus("Ative a proteção para este site antes de analisar.", "warn");
      showPanel();
      return { ok: false };
    }
    if (state.busy) return { ok: false, busy: true };

    const composer = state.adapter.findComposer(document);
    if (!composer) {
      showPanel();
      setPanelStatus("Campo de prompt não encontrado. O site pode ter mudado o layout.", "warn");
      return { ok: false };
    }

    const text = guard.getEditableText(composer);
    if (!text.trim()) {
      if (!fromSend) setPanelStatus("O campo está vazio. Digite ou cole um prompt primeiro.", "warn");
      return { ok: false, empty: true };
    }
    if (fromSend && state.approvedHash === guard.hashText(text)) {
      return { ok: true, allowed: true };
    }

    state.busy = true;
    showPanel();
    setPanelStatus("Analisando localmente...", "busy");
    reportState();

    try {
      const result = await core.Pipeline.run(text, buildOptions());
      const outcome = guard.decideOutcome(result);

      if (outcome === "block") {
        state.pending = {
          originalText: text,
          outputText: "",
          hash: guard.hashText(text),
          composer,
          sendButton,
          result,
          mapped: 0,
          blocked: true
        };
        renderBlocked(result);
        setPanelStatus("Envio bloqueado pela validação fail-closed.", "error");
        return { ok: false, blocked: true };
      }

      const integrated = state.session.integrate(result);
      if (!integrated.ok) {
        const blocked = {
          approved: false,
          findings: result.findings,
          risk: result.risk,
          validation: {
            reasons: [{ code: "SESSION_INTEGRATION_FAILED", message: "Falha ao preparar a saída aprovada para esta sessão." }]
          }
        };
        state.pending = {
          originalText: text,
          outputText: "",
          hash: guard.hashText(text),
          composer,
          sendButton,
          result: blocked,
          mapped: 0,
          blocked: true
        };
        renderBlocked(blocked);
        setPanelStatus("Envio bloqueado: a saída não pôde ser preparada.", "error");
        return { ok: false, blocked: true };
      }

      state.pending = {
        originalText: text,
        outputText: integrated.text,
        hash: guard.hashText(text),
        composer,
        sendButton,
        result,
        mapped: integrated.mapped,
        blocked: false
      };
      renderPreview(state.pending);
      setPanelStatus("Prévia pronta. Revise a saída e autorize explicitamente.", "ok");
      return { ok: true, pending: true };
    } catch (_) {
      const failure = {
        approved: false,
        findings: [],
        risk: null,
        validation: {
          reasons: [{
            code: "UNEXPECTED_LOCAL_ERROR",
            message: "Falha inesperada no processamento local. Nada foi liberado."
          }]
        }
      };
      state.pending = {
        originalText: text,
        outputText: "",
        hash: guard.hashText(text),
        composer,
        sendButton,
        result: failure,
        mapped: 0,
        blocked: true
      };
      renderBlocked(failure);
      setPanelStatus("Falha local. O envio permanece bloqueado.", "error");
      return { ok: false };
    } finally {
      state.busy = false;
      renderSessionStats();
      reportState();
    }
  }

  function dispatchEnter(composer) {
    try {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true,
        composed: true
      });
      Object.defineProperty(event, "__anonSynthetic", { value: true });
      composer.dispatchEvent(event);
    } catch (_) {
      // O status abaixo orienta o usuário a pressionar Enter manualmente.
    }
  }

  async function sendNow(composer, candidateButton, expectedText) {
    state.bypassUntil = Date.now() + 5000;
    await delay(40);

    let button = candidateButton && candidateButton.isConnected && !candidateButton.disabled
      ? candidateButton
      : state.adapter.findSendButton(document);

    if (button && !button.disabled) {
      button.click();
    } else {
      const form = composer.closest ? composer.closest("form") : null;
      if (form && typeof form.requestSubmit === "function") {
        form.requestSubmit();
      } else {
        dispatchEnter(composer);
      }
    }

    await delay(500);
    const after = guard.getEditableText(composer);
    const same = guard.normalizarTextoComparacao(after) === guard.normalizarTextoComparacao(expectedText);
    if (same && after.trim()) {
      setPanelStatus("Texto substituído. Se o envio não iniciou, pressione Enter no campo.", "warn");
    } else {
      setPanelStatus("Prompt enviado com a saída validada.", "ok");
    }
  }

  async function authorizePending(kind) {
    if (!state.pending || state.pending.blocked) return;
    if (!ui.authorize.checked) {
      setPanelStatus("Marque a autorização explícita para continuar.", "warn");
      return;
    }

    const pending = state.pending;
    const composer = pending.composer;
    if (!composer || !composer.isConnected) {
      state.pending = null;
      hidePreviewKeepPanel();
      setPanelStatus("O campo do prompt não está mais disponível. Analise novamente.", "warn");
      return;
    }

    const current = guard.getEditableText(composer);
    if (guard.hashText(current) !== pending.hash) {
      state.pending = null;
      hidePreviewKeepPanel();
      setPanelStatus("O texto do campo mudou após a prévia. Pressione Enter para analisar novamente.", "warn");
      return;
    }

    if (pending.outputText !== pending.originalText) {
      const replaced = guard.setEditableText(composer, pending.outputText);
      if (!replaced) {
        setPanelStatus("Não foi possível substituir o texto do campo. O envio permanece bloqueado.", "error");
        return;
      }
    }

    const finalText = guard.getEditableText(composer);
    state.approvedHash = guard.hashText(finalText);
    recordLastSent(finalText);
    state.pending = null;
    hidePreviewKeepPanel();

    if (kind === "send") {
      setPanelStatus("Saída aplicada. Enviando...", "busy");
      await sendNow(composer, pending.sendButton, finalText);
    } else {
      setPanelStatus("Texto substituído. Revise no campo e pressione Enter quando quiser enviar.", "ok");
    }
    renderSessionStats();
    reportState();
  }

  // ==================== REIDENTIFICAÇÃO E SESSÃO ====================

  function recordLastSent(text) {
    ui.lastSent.hidden = false;
    ui.lastSentText.value = text;
    ui.copyLastSent.disabled = !text;
  }

  function resetResponseAudit() {
    ui.responseAudit.textContent = "não analisada";
    ui.responseAudit.className = "pill";
  }

  function auditResponseText(text) {
    return audit.auditText(text, {
      enabledEntities: shared.entitySet(state.settings),
      customTerms: state.customTerms
    });
  }

  function renderResponseAudit(audit) {
    if (!audit.ok) {
      ui.responseAudit.textContent = "falha local";
      ui.responseAudit.className = "pill warn";
      return;
    }
    if (audit.findings.length === 0) {
      ui.responseAudit.textContent = "nenhuma entidade";
      ui.responseAudit.className = "pill ok";
      return;
    }
    ui.responseAudit.textContent = `${audit.findings.length} achado(s)`;
    ui.responseAudit.className = "pill warn";
  }

  function auditLastResponse() {
    if (!state.adapter) return;
    const responseText = state.adapter.getLastResponse(document);
    if (!responseText) {
      resetResponseAudit();
      setPanelStatus("Nenhuma resposta encontrada nesta página.", "warn");
      return;
    }
    const audit = auditResponseText(responseText);
    renderResponseAudit(audit);
    if (!audit.ok) {
      setPanelStatus("Não foi possível analisar a resposta localmente.", "error");
      return;
    }
    if (audit.findings.length === 0) {
      setPanelStatus("Nenhuma entidade detectável na resposta visível. A detecção é heurística.", "ok");
      return;
    }
    setPanelStatus(
      `Atenção: ${audit.findings.length} entidade(s) detectável(is) na resposta (${audit.labels}). A detecção é heurística.`,
      "warn"
    );
  }

  function reidentifyLastResponse() {
    if (!state.adapter) return;
    const responseText = state.adapter.getLastResponse(document);
    if (!responseText) {
      setPanelStatus("Nenhuma resposta encontrada nesta página.", "warn");
      return;
    }
    const audit = auditResponseText(responseText);
    renderResponseAudit(audit);
    if (state.session.stats().tokens === 0) {
      ui.response.value = "";
      ui.copyResponse.disabled = true;
      setPanelStatus(
        "Nenhum mapa ativo. Use o modo de tags numeradas com reidentificação autorizada e envie um prompt primeiro.",
        "warn"
      );
      return;
    }

    const result = state.session.reidentify(responseText);
    if (!result.ok) {
      setPanelStatus("Reidentificação indisponível ou bloqueada nesta sessão.", "warn");
      return;
    }
    ui.response.value = result.text;
    ui.copyResponse.disabled = false;
    const suffix = audit.ok && audit.findings.length > 0
      ? ` Atenção: ${audit.findings.length} entidade(s) detectável(is) na resposta original (${audit.labels}).`
      : "";
    setPanelStatus(
      `Resposta reidentificada apenas neste painel. A página não foi alterada.${suffix}`,
      audit.ok && audit.findings.length > 0 ? "warn" : "ok"
    );
  }

  function clearSession() {
    state.session.clear();
    state.pending = null;
    state.approvedHash = null;
    state.customTerms = "";
    ui.customTerms.value = "";
    ui.response.value = "";
    ui.copyResponse.disabled = true;
    resetResponseAudit();
    ui.lastSent.hidden = true;
    ui.lastSentText.value = "";
    ui.copyLastSent.disabled = true;
    hidePreviewKeepPanel();
    setPanelStatus("Sessão limpa: mapa, chave HMAC e textos do painel foram descartados.", "ok");
    renderSessionStats();
    reportState();
  }

  async function copyText(text, sourceElement) {
    if (!text) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      // Fallback abaixo.
    }
    try {
      if (sourceElement) {
        sourceElement.focus();
        sourceElement.select();
      }
      return document.execCommand("copy");
    } catch (_) {
      return false;
    }
  }

  // ==================== GUARDAS DE ENVIO ====================

  function isInsideOurUI(event) {
    if (typeof event.composedPath !== "function") return false;
    return event.composedPath().includes(host);
  }

  function onKeydownCapture(event) {
    if (event.__anonSynthetic) return;
    if (isInsideOurUI(event)) return;
    if (!isActive()) return;
    if (!guard.shouldInterceptKeydown(event)) return;
    if (state.bypassUntil > Date.now()) return;

    const composer = state.adapter.findComposer(document);
    if (!composer) return;
    const target = event.target;
    if (target !== composer && !(composer.contains && composer.contains(target))) return;

    const text = guard.getEditableText(composer);
    if (!text.trim()) return;
    if (state.approvedHash === guard.hashText(text)) return;

    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    void analyzeCurrent({ fromSend: true, sendButton: null });
  }

  function onClickCapture(event) {
    if (isInsideOurUI(event)) return;
    if (!isActive()) return;
    if (state.bypassUntil > Date.now()) return;

    const target = event.target;
    if (!target || target.nodeType !== 1) return;
    if (!state.adapter.isSendButton(target)) return;

    const composer = state.adapter.findComposer(document);
    if (!composer) return;
    const text = guard.getEditableText(composer);
    if (!text.trim()) return;
    if (state.approvedHash === guard.hashText(text)) return;

    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    void analyzeCurrent({ fromSend: true, sendButton: state.adapter.findSendButton(document) });
  }

  function onSubmitCapture(event) {
    if (isInsideOurUI(event)) return;
    if (!isActive()) return;
    if (state.bypassUntil > Date.now()) return;

    const form = event.target;
    const composer = state.adapter.findComposer(document);
    if (!composer || !form || typeof form.contains !== "function" || !form.contains(composer)) return;

    const text = guard.getEditableText(composer);
    if (!text.trim()) return;
    if (state.approvedHash === guard.hashText(text)) return;

    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    void analyzeCurrent({ fromSend: true, sendButton: state.adapter.findSendButton(document) });
  }

  // ==================== EVENTOS DA UI ====================

  ui.fab.addEventListener("click", showPanel);
  ui.close.addEventListener("click", closePanel);

  ui.enabled.addEventListener("change", () => {
    void updateSettings({ enabled: ui.enabled.checked });
  });

  ui.mode.addEventListener("change", () => {
    const mode = ui.mode.value;
    void updateSettings({
      mode,
      allowReversal: mode === "tag_num" ? ui.allowReversal.checked : false
    });
  });

  ui.allowReversal.addEventListener("change", () => {
    void updateSettings({ allowReversal: ui.allowReversal.checked });
  });

  ui.analyze.addEventListener("click", () => {
    void analyzeCurrent({ fromSend: false });
  });

  ui.authorize.addEventListener("change", () => {
    const can = Boolean(state.pending) && !state.pending.blocked && ui.authorize.checked;
    ui.send.disabled = !can;
    ui.replace.disabled = !can || ui.replace.hidden;
  });

  ui.send.addEventListener("click", () => {
    void authorizePending("send");
  });

  ui.replace.addEventListener("click", () => {
    void authorizePending("replace");
  });

  ui.cancel.addEventListener("click", () => {
    state.pending = null;
    hidePreview();
    setPanelStatus("Prévia cancelada. Nada foi alterado no campo.", "warn");
    reportState();
  });

  ui.copyOutput.addEventListener("click", async () => {
    const ok = await copyText(ui.output.value, ui.output);
    setPanelStatus(ok ? "Saída validada copiada." : "Não foi possível copiar automaticamente.", ok ? "ok" : "warn");
  });

  ui.copyLastSent.addEventListener("click", async () => {
    const ok = await copyText(ui.lastSentText.value, ui.lastSentText);
    setPanelStatus(ok ? "Último texto aplicado copiado." : "Não foi possível copiar automaticamente.", ok ? "ok" : "warn");
  });

  ui.auditResponse.addEventListener("click", auditLastResponse);

  ui.reidentify.addEventListener("click", reidentifyLastResponse);

  ui.copyResponse.addEventListener("click", async () => {
    const ok = await copyText(ui.response.value, ui.response);
    setPanelStatus(ok ? "Resposta reidentificada copiada." : "Não foi possível copiar automaticamente.", ok ? "ok" : "warn");
  });

  ui.applyTerms.addEventListener("click", () => {
    state.customTerms = ui.customTerms.value.trim();
    state.approvedHash = null;
    setPanelStatus(
      state.customTerms
        ? "Termos extras aplicados somente nesta aba. Não foram salvos."
        : "Termos extras removidos desta aba.",
      "ok"
    );
  });

  ui.clearSession.addEventListener("click", clearSession);

  ui.panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePanel();
    }
  });

  // ==================== INTEGRAÇÃO COM O NAVEGADOR ====================

  window.addEventListener("keydown", onKeydownCapture, true);
  window.addEventListener("click", onClickCapture, true);
  window.addEventListener("submit", onSubmitCapture, true);

  window.addEventListener("pagehide", () => {
    state.session.clear();
    state.pending = null;
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.settings) return;
      applySettings(changes.settings.newValue, { initial: false });
    });
  }

  if (chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== "string") return false;

      if (message.type === "anon:get-state") {
        sendResponse({ ok: true, state: getStatePayload() });
        return false;
      }
      if (message.type === "anon:open-panel") {
        showPanel();
        sendResponse({ ok: true });
        return false;
      }
      if (message.type === "anon:clear-session") {
        clearSession();
        sendResponse({ ok: true, state: getStatePayload() });
        return false;
      }
      if (message.type === "anon:ping") {
        sendResponse({ ok: true, state: getStatePayload() });
        return false;
      }
      if (message.type === "anon:analyze") {
        analyzeCurrent({ fromSend: false }).then((result) => {
          sendResponse({ ok: result.ok === true, state: getStatePayload() });
        });
        return true;
      }
      return false;
    });
  }

  // Atualiza o indicador quando o campo aparece/desaparece em SPAs.
  let refreshScheduled = false;
  const observer = new MutationObserver(() => {
    if (refreshScheduled) return;
    refreshScheduled = true;
    requestAnimationFrame(() => {
      refreshScheduled = false;
      updateStatusUI();
      reportState();
    });
  });
  try {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  } catch (_) {
    // Sem observer, o painel continua funcional sob demanda.
  }

  renderSettings();
  renderSessionStats();
  void loadSettings();
  reportState();
})();
