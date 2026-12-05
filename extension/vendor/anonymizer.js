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

  // Mantém visíveis apenas os últimos N dígitos, preservando pontuação/estrutura.
  function mascararDigitos(val, visiveis) {
    const chars = Array.from(val);
    let contados = 0;
    for (let i = chars.length - 1; i >= 0; i--) {
      if (/[0-9]/.test(chars[i])) {
        contados++;
        if (contados > visiveis) chars[i] = "*";
      }
    }
    return chars.join("");
  }

  function maskValue(entity, val) {
    if (entity === "EMAIL") {
      const at = val.lastIndexOf("@");
      if (at > 0 && at < val.length - 1) {
        const user = val.slice(0, at);
        const dom = val.slice(at + 1);
        return (user[0] || "*") + "***@" + dom;
      }
      // E-mail ofuscado ("maria [arroba] empresa.com"): preserva apenas o domínio
      const dom = /([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)$/.exec(val);
      if (dom) return "***@" + dom[1];
      return (val[0] || "*") + "***";
    }
    if (entity === "CPF" || entity === "CNPJ") {
      return mascararDigitos(val, 2);
    }
    if (entity === "TELEFONE" || entity === "CARTAO") {
      return mascararDigitos(val, 4);
    }
    if (val.length <= 4) return "*".repeat(val.length);
    return val[0] + "*".repeat(Math.min(val.length - 2, 10)) + val.slice(-1);
  }

  function clearReversalMap(map) {
    if (map && typeof map.clear === "function") {
      map.clear();
    }
  }

  // Defesa em profundidade: findings externos podem chegar desordenados ou sobrepostos.
  // Ordena, valida limites e descarta sobreposições para nunca corromper o texto de saída.
  function normalizarFindings(text, lista) {
    const filtrados = [];
    for (const f of lista) {
      if (!f || typeof f.entity !== "string") continue;
      if (!Number.isInteger(f.start) || !Number.isInteger(f.end)) continue;
      if (f.start < 0 || f.end <= f.start || f.end > text.length) continue;
      filtrados.push(f);
    }
    filtrados.sort((a, b) => (a.start - b.start) || (b.end - a.end));

    const aceitos = [];
    for (const f of filtrados) {
      const ultimo = aceitos[aceitos.length - 1];
      if (ultimo && f.start < ultimo.end) continue;
      aceitos.push(f);
    }
    return aceitos;
  }

  async function anonymize(text, findings, options = {}) {
    if (typeof text !== "string") {
      throw new TypeError("Anonimizador recebeu texto inválido.");
    }
    const mode = options.mode && MODES[options.mode] ? options.mode : "tag";
    const allowReversal = mode === "tag_num" && options.allowReversal === true;
    const lista = normalizarFindings(text, Array.isArray(findings) ? findings : []);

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
    // Substitui tokens do maior para o menor. A correspondência é exata, então
    // <CPF_1> não corrompe <CPF_10> quando ambos existem no mapa.
    const tokens = Array.from(reversalMap.keys())
      .map((token) => String(token))
      .sort((a, b) => b.length - a.length);
    for (const token of tokens) {
      out = out.split(token).join(reversalMap.get(token));
    }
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
