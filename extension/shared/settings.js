/**
 * Configurações compartilhadas da extensão.
 *
 * Este módulo é carregado tanto pelo service worker (via importScripts) quanto
 * pelos content scripts e páginas da extensão. Ele concentra o esquema de
 * configurações NÃO sensíveis e a sanitização usada em todas as fronteiras.
 *
 * Regra de privacidade: apenas preferências (ativação, modo, sites e entidades)
 * podem ser persistidas. Texto de prompt, respostas, termos extras e mapas de
 * reversão nunca entram neste objeto nem no chrome.storage.
 */
(function (root) {
  "use strict";

  const ns = (root.AnonShared = root.AnonShared || {});

  const SETTINGS_VERSION = 1;

  const SITE_IDS = ["chatgpt", "claude", "gemini"];

  const SITE_META = {
    chatgpt: {
      id: "chatgpt",
      label: "ChatGPT",
      hosts: ["chatgpt.com", "chat.openai.com"]
    },
    claude: {
      id: "claude",
      label: "Claude",
      hosts: ["claude.ai"]
    },
    gemini: {
      id: "gemini",
      label: "Gemini",
      hosts: ["gemini.google.com"]
    }
  };

  const MODE_IDS = ["tag", "redact", "mask", "hmac", "tag_num"];

  // Mantido em sincronia com PresidioLocal.Detector.ENTITIES. O teste
  // tests/extension/adapters.html compara as duas listas para impedir drift.
  const ENTITY_IDS = [
    "CPF",
    "CNPJ",
    "EMAIL",
    "TELEFONE",
    "PESSOA",
    "CARTAO",
    "DOCUMENTO",
    "PROCESSO",
    "ENDERECO",
    "CEP",
    "IP",
    "PLACA",
    "CREDENCIAL",
    "DATA_NASC",
    "CUSTOM"
  ];

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function defaultSites() {
    const sites = {};
    for (const id of SITE_IDS) sites[id] = true;
    return sites;
  }

  function defaultEntities() {
    const entities = {};
    for (const id of ENTITY_IDS) entities[id] = true;
    return entities;
  }

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    mode: "tag",
    allowReversal: false,
    sites: Object.freeze(defaultSites()),
    entities: Object.freeze(defaultEntities())
  });

  function cloneDefaults() {
    return sanitizeSettings(DEFAULT_SETTINGS);
  }

  /**
   * Sanitiza qualquer objeto vindo de storage, popup, options ou mensagem.
   * Campos desconhecidos são descartados. Modo inválido cai para "tag".
   * allowReversal só permanece true no modo tag_num.
   */
  function sanitizeSettings(input) {
    const src = isPlainObject(input) ? input : {};
    const mode = MODE_IDS.includes(src.mode) ? src.mode : DEFAULT_SETTINGS.mode;
    const allowReversal = mode === "tag_num" && src.allowReversal === true;

    const sites = {};
    for (const id of SITE_IDS) {
      sites[id] = isPlainObject(src.sites) && typeof src.sites[id] === "boolean"
        ? src.sites[id]
        : DEFAULT_SETTINGS.sites[id];
    }

    const entities = {};
    for (const id of ENTITY_IDS) {
      entities[id] = isPlainObject(src.entities) && typeof src.entities[id] === "boolean"
        ? src.entities[id]
        : DEFAULT_SETTINGS.entities[id];
    }

    return {
      enabled: src.enabled !== false,
      mode,
      allowReversal,
      sites,
      entities
    };
  }

  /**
   * Mescla um patch parcial sobre a configuração atual e sanitiza o resultado.
   * Útil para popup/options atualizarem apenas um campo.
   */
  function mergeSettings(base, patch) {
    const atual = sanitizeSettings(base);
    const p = isPlainObject(patch) ? patch : {};
    return sanitizeSettings({
      enabled: typeof p.enabled === "boolean" ? p.enabled : atual.enabled,
      mode: typeof p.mode === "string" ? p.mode : atual.mode,
      allowReversal: typeof p.allowReversal === "boolean" ? p.allowReversal : atual.allowReversal,
      sites: Object.assign({}, atual.sites, isPlainObject(p.sites) ? p.sites : {}),
      entities: Object.assign({}, atual.entities, isPlainObject(p.entities) ? p.entities : {})
    });
  }

  function entitySet(settings) {
    const clean = sanitizeSettings(settings);
    const set = new Set();
    for (const id of ENTITY_IDS) {
      if (clean.entities[id]) set.add(id);
    }
    return set;
  }

  function siteEnabled(settings, siteId) {
    const clean = sanitizeSettings(settings);
    return SITE_IDS.includes(siteId) ? clean.sites[siteId] === true : false;
  }

  function settingsEqual(a, b) {
    return JSON.stringify(sanitizeSettings(a)) === JSON.stringify(sanitizeSettings(b));
  }

  ns.SETTINGS_VERSION = SETTINGS_VERSION;
  ns.SITE_IDS = SITE_IDS;
  ns.SITE_META = SITE_META;
  ns.MODE_IDS = MODE_IDS;
  ns.ENTITY_IDS = ENTITY_IDS;
  ns.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
  ns.cloneDefaults = cloneDefaults;
  ns.sanitizeSettings = sanitizeSettings;
  ns.mergeSettings = mergeSettings;
  ns.entitySet = entitySet;
  ns.siteEnabled = siteEnabled;
  ns.settingsEqual = settingsEqual;
})(typeof self !== "undefined" ? self : window);
