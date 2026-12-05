(function () {
  "use strict";

  const Shared = window.AnonShared;
  const Detector = window.PresidioLocal && window.PresidioLocal.Detector;

  const MODE_NOTES = {
    tag: {
      text: "Substitui cada dado por uma tag do tipo (<CPF>, <EMAIL>). Irreversível e simples de revisar.",
      warn: false
    },
    redact: {
      text: "Remove o dado e escreve [REMOVIDO]. Irreversível e deixa o texto menos legível para a IA.",
      warn: false
    },
    mask: {
      text: "Mantém apenas parte do valor (***.***.***-25). É mascaramento parcial, não anonimização completa: o trecho restante ainda pode identificar alguém.",
      warn: true
    },
    hmac: {
      text: "Gera pseudônimos HMAC-SHA-256 com chave volátil por sessão. Consistente dentro da sessão, sem reversão e sem persistir a chave.",
      warn: false
    },
    tag_num: {
      text: "Gera tags numeradas (<CPF_1>, <CPF_2>). A reidentificação da resposta só funciona se você autorizar e mantiver a sessão.",
      warn: false
    }
  };

  const ui = {
    version: document.getElementById("version"),
    engineWarning: document.getElementById("engine-warning"),
    enabled: document.getElementById("enabled"),
    mode: document.getElementById("mode"),
    reversalRow: document.getElementById("reversal-row"),
    allowReversal: document.getElementById("allow-reversal"),
    modeNote: document.getElementById("mode-note"),
    siteList: document.getElementById("site-list"),
    entityList: document.getElementById("entity-list"),
    entityWarning: document.getElementById("entity-warning"),
    allEntities: document.getElementById("all-entities"),
    noEntities: document.getElementById("no-entities"),
    save: document.getElementById("save"),
    restore: document.getElementById("restore"),
    status: document.getElementById("status"),
    footerStatus: document.getElementById("footer-status")
  };

  let settings = Shared.cloneDefaults();
  let dirty = false;
  let saving = false;

  const siteInputs = new Map();
  const entityInputs = new Map();

  function setStatus(text, tone) {
    ui.status.textContent = text || "";
    ui.status.className = "status-line" + (tone ? " " + tone : "");
  }

  function setFooter(text, tone) {
    ui.footerStatus.textContent = text;
    ui.footerStatus.className = "muted" + (tone ? " " + tone : "");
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

  function markDirty() {
    dirty = true;
    ui.save.disabled = false;
    setStatus("Alterações ainda não salvas.", "warn");
  }

  function buildSiteList() {
    ui.siteList.replaceChildren();
    for (const id of Shared.SITE_IDS) {
      const meta = Shared.SITE_META[id];
      if (!meta) continue;

      const label = document.createElement("label");
      label.className = "check";

      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.site = id;
      input.addEventListener("change", () => {
        settings = Shared.mergeSettings(settings, { sites: { [id]: input.checked } });
        markDirty();
        renderState();
      });

      const text = document.createElement("span");
      const strong = document.createElement("strong");
      strong.textContent = meta.label;
      const small = document.createElement("small");
      small.textContent = meta.hosts.join(" · ");
      text.append(strong, small);

      label.append(input, text);
      ui.siteList.append(label);
      siteInputs.set(id, input);
    }
  }

  function entityDefinitions() {
    if (Detector && Array.isArray(Detector.ENTITIES) && Detector.ENTITIES.length > 0) {
      return Detector.ENTITIES.map((item) => ({
        id: String(item.id),
        label: String(item.label || item.id)
      }));
    }
    return Shared.ENTITY_IDS.map((id) => ({ id, label: id }));
  }

  function buildEntityList() {
    ui.entityList.replaceChildren();
    for (const entity of entityDefinitions()) {
      const label = document.createElement("label");
      label.className = "check";

      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.entity = entity.id;
      input.addEventListener("change", () => {
        settings = Shared.mergeSettings(settings, { entities: { [entity.id]: input.checked } });
        markDirty();
        renderState();
      });

      const text = document.createElement("span");
      text.append(document.createTextNode(entity.label + " "));
      const code = document.createElement("code");
      code.textContent = entity.id;
      text.append(code);

      label.append(input, text);
      ui.entityList.append(label);
      entityInputs.set(entity.id, input);
    }
  }

  function renderState() {
    ui.enabled.checked = settings.enabled === true;

    ui.mode.value = settings.mode;
    const reversible = settings.mode === "tag_num";
    ui.reversalRow.hidden = !reversible;
    ui.allowReversal.checked = reversible && settings.allowReversal === true;
    ui.allowReversal.disabled = !reversible;

    const note = MODE_NOTES[settings.mode] || MODE_NOTES.tag;
    ui.modeNote.textContent = note.text;
    ui.modeNote.className = "mode-note" + (note.warn ? " warn" : "");

    for (const [id, input] of siteInputs) {
      input.checked = settings.sites[id] === true;
    }

    let enabledCount = 0;
    for (const [id, input] of entityInputs) {
      const checked = settings.entities[id] !== false;
      input.checked = checked;
      if (checked) enabledCount++;
    }

    const total = entityInputs.size;
    const noneEnabled = enabledCount === 0;
    ui.entityWarning.hidden = !noneEnabled;
    if (noneEnabled) {
      ui.entityWarning.textContent =
        "Nenhuma entidade está marcada. O detector não transformará nenhum tipo de dado; o envio tende a ser bloqueado pelo analisador de risco.";
    }

    ui.save.disabled = !dirty;
  }

  function snapshot() {
    const sites = {};
    for (const [id, input] of siteInputs) sites[id] = input.checked;

    const entities = {};
    for (const [id, input] of entityInputs) entities[id] = input.checked;

    return Shared.sanitizeSettings({
      enabled: ui.enabled.checked,
      mode: ui.mode.value,
      allowReversal: ui.mode.value === "tag_num" && ui.allowReversal.checked,
      sites,
      entities
    });
  }

  async function save() {
    if (saving) return;
    saving = true;
    ui.save.disabled = true;
    settings = snapshot();
    const response = await runtimeMessage({ type: "anon:set-settings", settings });
    saving = false;

    if (response && response.ok && response.settings) {
      settings = Shared.sanitizeSettings(response.settings);
      dirty = false;
      renderState();
      setStatus("Configurações salvas localmente.", "ok");
      setFooter("Sem rede · preferências salvas neste navegador.", "ok");
    } else {
      renderState();
      ui.save.disabled = false;
      setStatus("Não foi possível salvar. Tente novamente.", "error");
    }
  }

  async function restoreDefaults() {
    const confirmed = window.confirm(
      "Restaurar todas as configurações padrão? Isso ativa a proteção, o modo de tags e todas as entidades."
    );
    if (!confirmed) return;

    settings = Shared.cloneDefaults();
    dirty = true;
    renderState();
    await save();
  }

  ui.enabled.addEventListener("change", () => {
    settings = Shared.mergeSettings(settings, { enabled: ui.enabled.checked });
    markDirty();
    renderState();
  });

  ui.mode.addEventListener("change", () => {
    const mode = ui.mode.value;
    settings = Shared.mergeSettings(settings, {
      mode,
      allowReversal: mode === "tag_num" ? ui.allowReversal.checked : false
    });
    markDirty();
    renderState();
  });

  ui.allowReversal.addEventListener("change", () => {
    settings = Shared.mergeSettings(settings, {
      allowReversal: settings.mode === "tag_num" && ui.allowReversal.checked
    });
    markDirty();
    renderState();
  });

  ui.allEntities.addEventListener("click", () => {
    const entities = {};
    for (const id of entityInputs.keys()) entities[id] = true;
    settings = Shared.mergeSettings(settings, { entities });
    markDirty();
    renderState();
  });

  ui.noEntities.addEventListener("click", () => {
    const entities = {};
    for (const id of entityInputs.keys()) entities[id] = false;
    settings = Shared.mergeSettings(settings, { entities });
    markDirty();
    renderState();
  });

  ui.save.addEventListener("click", () => {
    void save();
  });

  ui.restore.addEventListener("click", () => {
    void restoreDefaults();
  });

  window.addEventListener("beforeunload", (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.settings || dirty) return;
    settings = Shared.sanitizeSettings(changes.settings.newValue);
    renderState();
  });

  async function init() {
    ui.version.textContent = "v" + chrome.runtime.getManifest().version;

    const response = await runtimeMessage({ type: "anon:get-settings" });
    settings = response && response.ok && response.settings
      ? Shared.sanitizeSettings(response.settings)
      : Shared.cloneDefaults();

    buildSiteList();
    buildEntityList();
    dirty = false;
    renderState();

    if (!Detector || !Array.isArray(Detector.ENTITIES)) {
      ui.engineWarning.hidden = false;
      ui.engineWarning.textContent =
        "O núcleo vendorizado não carregou nesta página. As entidades foram listadas pelo esquema local; recarregue a extensão se os rótulos parecerem incompletos.";
    }

    setFooter("Sem rede · preferências salvas neste navegador.", "ok");
  }

  void init();
})();
