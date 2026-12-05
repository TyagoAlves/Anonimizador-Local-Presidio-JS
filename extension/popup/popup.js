(function () {
  "use strict";

  const Shared = window.AnonShared;

  const ui = {
    version: document.getElementById("version"),
    siteBadge: document.getElementById("site-badge"),
    siteLabel: document.getElementById("site-label"),
    stateBadge: document.getElementById("state-badge"),
    statusDetail: document.getElementById("status-detail"),
    enabled: document.getElementById("enabled"),
    mode: document.getElementById("mode"),
    reversalRow: document.getElementById("reversal-row"),
    allowReversal: document.getElementById("allow-reversal"),
    openPanel: document.getElementById("open-panel"),
    clearSession: document.getElementById("clear-session"),
    openOptions: document.getElementById("open-options"),
    footerStatus: document.getElementById("footer-status")
  };

  const MODE_LABELS = {
    tag: "Tags por tipo",
    redact: "Redigir",
    mask: "Mascarar",
    hmac: "HMAC",
    tag_num: "Tags numeradas"
  };

  let settings = Shared.cloneDefaults();
  let tab = null;
  let tabState = null;
  let saving = false;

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

  function queryActiveTab() {
    return new Promise((resolve) => {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          resolve(tabs && tabs[0] ? tabs[0] : null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function sendToTab(message) {
    return new Promise((resolve) => {
      if (!tab || tab.id == null) {
        resolve(null);
        return;
      }
      try {
        chrome.tabs.sendMessage(tab.id, message, (response) => {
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

  async function refreshTabState() {
    const response = await sendToTab({ type: "anon:get-state" });
    tabState = response && response.ok && response.state ? response.state : null;
  }

  function setFooter(text, tone) {
    if (!ui.footerStatus) return;
    ui.footerStatus.textContent = text;
    ui.footerStatus.className = "muted" + (tone ? " " + tone : "");
  }

  function render() {
    ui.version.textContent = "v" + chrome.runtime.getManifest().version;
    ui.enabled.checked = Boolean(settings.enabled);
    ui.mode.value = settings.mode;
    const reversible = settings.mode === "tag_num";
    ui.reversalRow.hidden = !reversible;
    ui.allowReversal.checked = reversible && settings.allowReversal === true;
    ui.allowReversal.disabled = !reversible;

    const adapterId = tabState && tabState.adapter ? tabState.adapter : null;
    const meta = adapterId && Shared.SITE_META[adapterId] ? Shared.SITE_META[adapterId] : null;

    if (tabState && tabState.supported && meta) {
      ui.siteLabel.textContent = meta.label;
      ui.siteBadge.className = "badge" + (tabState.active ? " on" : " off");
    } else if (tabState) {
      ui.siteLabel.textContent = "Site não suportado";
      ui.siteBadge.className = "badge off";
    } else {
      ui.siteLabel.textContent = "Aba atual";
      ui.siteBadge.className = "badge warn";
    }

    let stateText = "Indisponível";
    let stateClass = "badge";
    if (tabState) {
      if (!settings.enabled) {
        stateText = "Desativada";
        stateClass = "badge off";
      } else if (!tabState.siteEnabled) {
        stateText = "Site desativado";
        stateClass = "badge warn";
      } else if (tabState.active) {
        stateText = "Ativa";
        stateClass = "badge on";
      } else {
        stateText = "Aguardando";
        stateClass = "badge warn";
      }
    } else {
      stateClass = "badge warn";
    }
    ui.stateBadge.textContent = stateText;
    ui.stateBadge.className = stateClass;

    if (!tabState) {
      ui.statusDetail.textContent =
        "O content script não respondeu nesta aba. Recarregue a página do serviço de IA e abra o popup novamente.";
    } else if (!tabState.supported) {
      ui.statusDetail.textContent =
        "Abra ChatGPT, Claude ou Gemini. A proteção só intercepta envios nesses domínios.";
    } else if (!settings.enabled) {
      ui.statusDetail.textContent =
        "Proteção desligada. O envio no site não será interceptado; o texto pode sair sem análise.";
    } else if (!tabState.siteEnabled) {
      ui.statusDetail.textContent =
        "Este serviço está desativado nas configurações avançadas. Ative-o para proteger os envios.";
    } else {
      const pending = tabState.pending ? " · prévia aberta" : "";
      ui.statusDetail.textContent =
        `${MODE_LABELS[settings.mode] || settings.mode} · ${tabState.mapSize || 0} token(s) em memória${pending}`;
    }

    ui.openPanel.disabled = !(tabState && tabState.supported);
    ui.clearSession.disabled = !tabState;
  }

  async function saveSettings(patch) {
    if (saving) return;
    saving = true;
    settings = Shared.mergeSettings(settings, patch);
    render();
    const response = await runtimeMessage({ type: "anon:set-settings", settings });
    if (response && response.ok && response.settings) {
      settings = Shared.sanitizeSettings(response.settings);
    }
    saving = false;
    render();
    setFooter(response && response.ok ? "Configuração salva" : "Falha ao salvar", "ok");
    await new Promise((resolve) => setTimeout(resolve, 120));
    await refreshTabState();
    render();
  }

  ui.enabled.addEventListener("change", () => {
    void saveSettings({ enabled: ui.enabled.checked });
  });

  ui.mode.addEventListener("change", () => {
    const mode = ui.mode.value;
    void saveSettings({
      mode,
      allowReversal: mode === "tag_num" ? ui.allowReversal.checked : false
    });
  });

  ui.allowReversal.addEventListener("change", () => {
    void saveSettings({ allowReversal: ui.allowReversal.checked });
  });

  ui.openPanel.addEventListener("click", async () => {
    const response = await sendToTab({ type: "anon:open-panel" });
    if (response && response.ok) window.close();
    else setFooter("Recarregue a página para ativar o painel", "warn");
  });

  ui.clearSession.addEventListener("click", async () => {
    const response = await sendToTab({ type: "anon:clear-session" });
    if (response && response.ok) {
      await refreshTabState();
      render();
      setFooter("Sessão limpa nesta aba", "ok");
    } else {
      setFooter("Não foi possível limpar a sessão", "warn");
    }
  });

  ui.openOptions.addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.settings) return;
    settings = Shared.sanitizeSettings(changes.settings.newValue);
    render();
  });

  async function init() {
    const response = await runtimeMessage({ type: "anon:get-settings" });
    if (response && response.ok && response.settings) {
      settings = Shared.sanitizeSettings(response.settings);
    }
    tab = await queryActiveTab();
    await refreshTabState();
    render();
    setFooter("Sem rede · somente local", "ok");
  }

  void init();
})();
