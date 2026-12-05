/**
 * Sessão volátil de pseudônimos (modo tag_num com reversão autorizada).
 *
 * O pipeline cria um mapa novo a cada execução, com contadores que começam em 1
 * (<CPF_1>, <CPF_2>...). Se dois prompts gerassem <CPF_1> para pessoas
 * diferentes, a reidentificação de uma resposta poderia trocar valores.
 *
 * Para evitar colisões, esta sessão renomeia os tokens de cada execução para
 * uma numeração única por entidade e mantém um único Map token -> valor
 * original. O mapa vive apenas na memória do content script; nunca é
 * serializado, persistido ou enviado.
 */
(function (root) {
  "use strict";

  const ns = (root.AnonSession = root.AnonSession || {});

  function entityFromToken(token) {
    const match = /^<([A-Z_]+)_\d+>$/.exec(String(token || ""));
    return match ? match[1] : "PII";
  }

  function createSession() {
    const map = new Map();
    const valueToToken = new Map();
    const counters = Object.create(null);
    let integrations = 0;

    function tokenPara(entity, original) {
      const key = `${entity}::${String(original).toLowerCase()}`;
      if (valueToToken.has(key)) return valueToToken.get(key);

      counters[entity] = (counters[entity] || 0) + 1;
      const token = `<${entity}_${counters[entity]}>`;
      valueToToken.set(key, token);
      map.set(token, String(original));
      return token;
    }

    /**
     * Incorpora o resultado aprovado do pipeline à sessão.
     * Só renomeia tokens quando há reversalMap (tag_num + allowReversal).
     * Retorna { ok, text, mapped }.
     */
    function integrate(result) {
      if (!result || result.approved !== true || !result.anonymized || typeof result.anonymized.text !== "string") {
        return { ok: false, text: "", mapped: 0 };
      }

      const reversalMap = result.anonymized.reversalMap;
      if (!reversalMap || !(reversalMap instanceof Map) || reversalMap.size === 0) {
        integrations++;
        return { ok: true, text: result.anonymized.text, mapped: 0 };
      }

      let text = result.anonymized.text;
      const renomeados = new Map();

      reversalMap.forEach((original, token) => {
        const entity = entityFromToken(token);
        const sessionToken = tokenPara(entity, original);
        renomeados.set(String(token), sessionToken);
      });

      // Substitui tokens do maior para o menor. A correspondência é exata
      // (inclui o ">"), então <CPF_1> não corrompe <CPF_10>.
      const tokensOriginais = Array.from(renomeados.keys()).sort((a, b) => b.length - a.length);
      for (const token of tokensOriginais) {
        text = text.split(token).join(renomeados.get(token));
      }

      integrations++;
      return { ok: true, text, mapped: renomeados.size };
    }

    /**
     * Reidentifica um texto SOMENTE após ação explícita do usuário.
     * A chamada ao núcleo inclui explicitUserConsent: true.
     */
    function reidentify(text) {
      const entrada = String(text == null ? "" : text);
      if (map.size === 0) {
        return { ok: false, text: entrada, reason: "empty-map" };
      }
      try {
        const anonymizer = root.PresidioLocal && root.PresidioLocal.Anonymizer;
        if (!anonymizer || typeof anonymizer.revert !== "function") {
          return { ok: false, text: entrada, reason: "unavailable" };
        }
        const out = anonymizer.revert(entrada, map, { explicitUserConsent: true });
        return { ok: true, text: out, reason: null };
      } catch (_) {
        return { ok: false, text: entrada, reason: "blocked" };
      }
    }

    function clear() {
      map.clear();
      valueToToken.clear();
      for (const key of Object.keys(counters)) delete counters[key];
      integrations = 0;
      try {
        const cryptoModule = root.PresidioLocal && root.PresidioLocal.Crypto;
        if (cryptoModule && typeof cryptoModule.clearSessionKey === "function") {
          cryptoModule.clearSessionKey();
        }
      } catch (_) {
        // A limpeza do mapa é a operação crítica; a chave HMAC é volátil.
      }
      try {
        const anonymizer = root.PresidioLocal && root.PresidioLocal.Anonymizer;
        if (anonymizer && typeof anonymizer.clearReversalMap === "function") {
          anonymizer.clearReversalMap(map);
        }
      } catch (_) {
        // Ignorado: o mapa já foi limpo acima.
      }
    }

    function stats() {
      return {
        tokens: map.size,
        integrations
      };
    }

    return {
      integrate,
      reidentify,
      clear,
      stats
    };
  }

  ns.createSession = createSession;
  ns.entityFromToken = entityFromToken;
})(typeof window !== "undefined" ? window : globalThis);
