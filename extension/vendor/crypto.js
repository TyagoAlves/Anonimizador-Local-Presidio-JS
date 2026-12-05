/**
 * Módulo de Criptografia — Pseudonimização determinística via HMAC-SHA-256.
 *
 * Regras de segurança:
 * - Usa exclusivamente Web Crypto API (HMAC-SHA-256 completo, 256 bits / 64 hex).
 * - Sem truncamento e sem fallback não criptográfico.
 * - Chave secreta gerada por sessão com extractable=false, mantida apenas em memória volátil.
 * - A chave nunca é serializada, logada nem incluída nos dados pseudonimizados.
 * - Limitação conhecida: chave por sessão não preserva consistência dos pseudônimos entre sessões.
 * - Política fail-closed: indisponibilidade de Web Crypto interrompe a operação com erro seguro.
 */
(function (root) {
  "use strict";

  const ns = (root.PresidioLocal = root.PresidioLocal || {});

  class CryptoSecurityError extends Error {
    constructor(code, message) {
      super(message);
      this.name = "CryptoSecurityError";
      this.code = code;
    }
  }

  let sessionKey = null;
  let sessionKeyCryptoRef = null;
  // Chaves por provedor explícito (usado em testes/integrações). Também ficam em memória,
  // nunca exportáveis, e garantem determinismo dentro da mesma sessão.
  let chavesPorProvedor = new WeakMap();

  function resolveSubtle(cryptoOverride) {
    const cryptoObj = cryptoOverride !== undefined ? cryptoOverride : root.crypto;
    if (!cryptoObj || !cryptoObj.subtle || typeof cryptoObj.subtle.generateKey !== "function" || typeof cryptoObj.subtle.sign !== "function") {
      throw new CryptoSecurityError(
        "CRYPTO_UNAVAILABLE",
        "Web Crypto API (HMAC-SHA-256) indisponível neste contexto. Pseudonimização criptográfica bloqueada (fail-closed)."
      );
    }
    return cryptoObj.subtle;
  }

  async function ensureSessionKey(cryptoOverride) {
    const subtle = resolveSubtle(cryptoOverride);
    if (cryptoOverride === undefined) {
      if (sessionKey && sessionKeyCryptoRef === subtle) {
        return { subtle, key: sessionKey };
      }
    } else {
      const chaveExistente = chavesPorProvedor.get(subtle);
      if (chaveExistente) {
        return { subtle, key: chaveExistente };
      }
    }
    try {
      const key = await subtle.generateKey(
        { name: "HMAC", hash: { name: "SHA-256" } },
        false, // non-extractable
        ["sign"]
      );
      if (cryptoOverride === undefined) {
        sessionKey = key;
        sessionKeyCryptoRef = subtle;
      } else {
        chavesPorProvedor.set(subtle, key);
      }
      return { subtle, key };
    } catch (_) {
      throw new CryptoSecurityError(
        "KEY_GENERATION_FAILED",
        "Falha ao gerar chave criptográfica HMAC-SHA-256 em memória. Operação interrompida (fail-closed)."
      );
    }
  }

  function clearSessionKey() {
    sessionKey = null;
    sessionKeyCryptoRef = null;
    chavesPorProvedor = new WeakMap();
  }

  async function hmacSha256Hex(entityType, value, options = {}) {
    if (typeof value !== "string" || value.length === 0) {
      throw new CryptoSecurityError("INVALID_INPUT", "Valor inválido para pseudonimização HMAC-SHA-256.");
    }
    const { subtle, key } = await ensureSessionKey(options.cryptoProvider);
    try {
      // Domínio separado por tipo de entidade para evitar correlação trivial entre tipos distintos
      const payload = new TextEncoder().encode(`${String(entityType || "PII")}\u001f${value}`);
      const sigBuffer = await subtle.sign("HMAC", key, payload);
      const bytes = new Uint8Array(sigBuffer);
      if (bytes.length !== 32) {
        throw new CryptoSecurityError("INVALID_DIGEST_LENGTH", "Tamanho de digest HMAC-SHA-256 inesperado.");
      }
      let hex = "";
      for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, "0");
      }
      return hex;
    } catch (err) {
      if (err instanceof CryptoSecurityError) throw err;
      throw new CryptoSecurityError(
        "HMAC_SIGN_FAILED",
        "Falha ao executar assinatura HMAC-SHA-256. Operação interrompida (fail-closed)."
      );
    }
  }

  function isCryptoAvailable(cryptoOverride) {
    try {
      resolveSubtle(cryptoOverride);
      return true;
    } catch (_) {
      return false;
    }
  }

  ns.Crypto = {
    CryptoSecurityError,
    hmacSha256Hex,
    clearSessionKey,
    isCryptoAvailable
  };
})(typeof window !== "undefined" ? window : globalThis);
