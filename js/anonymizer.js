/**
 * Componente 3 — Anonimizador.
 *
 * Separa explicitamente:
 * - Anonimização irreversível: "tag" (<TIPO>) e "redact" ([REMOVIDO]) — sem mapa de reversão.
 * - Mascaramento parcial: "mask" — preserva caracteres finais/domínio (não é anonimização completa).
 * - Pseudonimização determinística:
 *   - "hmac": HMAC-SHA-256 completo (64 hex) com chave volátil de sessão.
 *   - "tag_num": tags numeradas (<TIPO_1>); reversão DESABILITADA por padrão e só ativada
 *     com autorização explícita (allowReversal: true).
 */
(function (root) {
  "use strict";

  const ns = (root.PresidioLocal = root.PresidioLocal || {});

  const MODES = {
    tag: { id: "tag", category: "ANONIMIZACAO", label: "Anonimização — Substituir por tipo (<CPF>, <EMAIL>)", reversible: false },
    redact: { id: "redact", category: "ANONIMIZACAO", label: "Anonimização — Redigir ([REMOVIDO])", reversible: false },
    mask: { id: "mask", category: "MASCARAMENTO", label: "Mascaramento parcial (***.***.***-25)", reversible: false },
    hmac: { id: "hmac", category: "PSEUDONIMIZACAO", label: "Pseudonimização — HMAC-SHA-256 (sessão)", reversible: false },
    tag_num: { id: "tag_num", category: "PSEUDONIMIZACAO", label: "Pseudonimização — Tags numeradas (<CPF_1>)", reversible: true }
  };

  function maskValue(entity, val) {
    if (entity === "EMAIL") {
      const parts = val.split("@");
      const user = parts[0] || "";
      const dom = parts[1] || "";
      return (user[0] || "*") + "***@" + dom;
    }
    if (entity === "CPF" || entity === "CNPJ" || entity === "TELEFONE" || entity === "CARTAO") {
      if (val.length <= 4) return "*".repeat(val.length);
      const visible = val.slice(-4);
      return val.slice(0, -4).replace(/[0-9A-Za-z]/g, "*") + visible;
    }
    if (val.length <= 4) return "*".repeat(val.length);
    return val[0] + "*".repeat(Math.min(val.length - 2, 10)) + val.slice(-1);
  }

  function clearReversalMap(map) {
    if (map && typeof map.clear === "function") {
      map.clear();
    }
  }

  async function anonymize(text, findings, options = {}) {
    if (typeof text !== "string") {
      throw new TypeError("Anonimizador recebeu texto inválido.");
    }
    const mode = options.mode && MODES[options.mode] ? options.mode : "tag";
    const allowReversal = mode === "tag_num" && options.allowReversal === true;
    const lista = Array.isArray(findings) ? findings : [];

    const counters = {};
    const valueToToken = new Map();
    const reversalMap = allowReversal ? new Map() : null;
    const enriched = [];

    for (const f of lista) {
      const normKey = `${f.entity}::${f.value.toLowerCase()}`;
      let replacement = "";

      if (mode === "tag") {
        replacement = `<${f.entity}>`;
      } else if (mode === "redact") {
        replacement = "[REMOVIDO]";
      } else if (mode === "mask") {
        replacement = maskValue(f.entity, f.value);
      } else if (mode === "hmac") {
        if (!ns.Crypto || typeof ns.Crypto.hmacSha256Hex !== "function") {
          throw new Error("Módulo criptográfico HMAC-SHA-256 indisponível (fail-closed).");
        }
        const digest = await ns.Crypto.hmacSha256Hex(f.entity, f.value, {
          cryptoProvider: options.cryptoProvider
        });
        replacement = `<${f.entity}:${digest}>`;
      } else if (mode === "tag_num") {
        if (!valueToToken.has(normKey)) {
          counters[f.entity] = (counters[f.entity] || 0) + 1;
          valueToToken.set(normKey, `<${f.entity}_${counters[f.entity]}>`);
        }
        replacement = valueToToken.get(normKey);
        if (reversalMap) {
          reversalMap.set(replacement, f.value);
        }
      }

      enriched.push({
        entity: f.entity,
        start: f.start,
        end: f.end,
        score: f.score,
        source: f.source,
        value: f.value,
        replacement
      });
    }

    // Substituição de trás para frente preservando integridade do texto fora das entidades
    let outputText = text;
    for (let i = enriched.length - 1; i >= 0; i--) {
      const item = enriched[i];
      outputText = outputText.slice(0, item.start) + item.replacement + outputText.slice(item.end);
    }

    return {
      mode,
      category: MODES[mode].category,
      text: outputText,
      findings: enriched,
      reversalEnabled: allowReversal,
      reversalMap
    };
  }

  function revert(anonymizedText, reversalMap, options = {}) {
    if (options.explicitUserConsent !== true) {
      throw new Error("Reversão bloqueada: autorização explícita do usuário é obrigatória.");
    }
    if (!reversalMap || !(reversalMap instanceof Map) || reversalMap.size === 0) {
      throw new Error("Nenhum mapa de reversão ativo nesta sessão.");
    }
    let out = String(anonymizedText || "");
    reversalMap.forEach((orig, token) => {
      out = out.split(token).join(orig);
    });
    return out;
  }

  ns.Anonymizer = {
    MODES,
    maskValue,
    anonymize,
    revert,
    clearReversalMap
  };
})(typeof window !== "undefined" ? window : globalThis);
