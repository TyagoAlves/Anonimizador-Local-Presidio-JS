/**
 * Componente 4 — Validador de Saída (Política Fail-Closed).
 *
 * Reanalisa o texto de saída com verificações independentes antes de liberar cópia/download.
 * - Nunca considera ausência de detecções como prova de segurança.
 * - Bloqueia a liberação se houver erro no pipeline/detector/criptografia,
 *   vazamento residual de dados sensíveis ou suspeita crítica não resolvida.
 * - Nunca expõe os dados sensíveis originais nas mensagens de bloqueio.
 */
(function (root) {
  "use strict";

  const ns = (root.PresidioLocal = root.PresidioLocal || {});

  // Remove apenas placeholders sintaticamente gerados pelo Anonimizador para revarredura limpa
  function stripValidPlaceholders(text) {
    return text
      .replace(/<[A-Z_]+:[0-9a-f]{64}>/g, " ")
      .replace(/<[A-Z_]+_\d+>/g, " ")
      .replace(/<[A-Z_]+>/g, " ")
      .replace(/\[REMOVIDO\]/g, " ");
  }

  function stripKnownMaskedTokens(text, enrichedFindings) {
    let out = text;
    for (const f of enrichedFindings || []) {
      if (f.replacement && f.replacement !== f.value) {
        out = out.split(f.replacement).join(" ");
      }
    }
    return out;
  }

  // Compara valores respeitando limites de palavra: evita bloquear a saída quando
  // o valor sensível é apenas substring de uma palavra comum (ex.: "Ana" em "Análise").
  function contemValorDelimitado(source, value) {
    if (!value || value.length < 3) return false;
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^0-9A-Za-z])${escaped}(?=$|[^0-9A-Za-z])`);
    return re.test(source);
  }

  // ==================== VERIFICAÇÕES INDEPENDENTES ====================
  // Os validadores abaixo são implementações próprias, deliberadamente separadas
  // das do Detector. Assim, um erro de regex/regra no Detector não se reproduz
  // automaticamente na validação da saída.
  function somenteDigitos(valor) {
    return String(valor == null ? "" : valor).replace(/\D/g, "");
  }

  function todosDigitosIguais(digitos) {
    return /^(\d)\1+$/.test(digitos);
  }

  function cpfValidoIndependente(valor) {
    const d = somenteDigitos(valor);
    if (d.length !== 11 || todosDigitosIguais(d)) return false;
    let soma = 0;
    for (let i = 0; i < 9; i++) soma += parseInt(d[i], 10) * (10 - i);
    let resto = (soma * 10) % 11;
    if (resto === 10) resto = 0;
    if (resto !== parseInt(d[9], 10)) return false;
    soma = 0;
    for (let i = 0; i < 10; i++) soma += parseInt(d[i], 10) * (11 - i);
    resto = (soma * 10) % 11;
    if (resto === 10) resto = 0;
    return resto === parseInt(d[10], 10);
  }

  function cnpjValidoIndependente(valor) {
    const d = somenteDigitos(valor);
    if (d.length !== 14 || todosDigitosIguais(d)) return false;
    const digitoVerificador = (base) => {
      const pesos = base.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
      let soma = 0;
      for (let i = 0; i < base.length; i++) soma += parseInt(base[i], 10) * pesos[i];
      const resto = soma % 11;
      return resto < 2 ? 0 : 11 - resto;
    };
    return digitoVerificador(d.slice(0, 12)) === parseInt(d[12], 10) &&
      digitoVerificador(d.slice(0, 13)) === parseInt(d[13], 10);
  }

  function luhnValidoIndependente(valor) {
    const d = somenteDigitos(valor);
    if (d.length < 13 || d.length > 19) return false;
    let soma = 0;
    let dobrar = false;
    for (let i = d.length - 1; i >= 0; i--) {
      let n = parseInt(d[i], 10);
      if (dobrar) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      soma += n;
      dobrar = !dobrar;
    }
    return soma % 10 === 0;
  }

  function runIndependentChecks(scrubbedText) {
    const issues = [];

    // 1. Blocos de chave privada
    if (/-----BEGIN\s+[A-Z ]+PRIVATE KEY-----/i.test(scrubbedText)) {
      issues.push({ code: "LEAK_PRIVATE_KEY", message: "Possível chave privada detectada na saída." });
    }

    // 2. Credenciais/tokens brutos de alta criticidade
    if (/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/.test(scrubbedText)) {
      issues.push({ code: "LEAK_TOKEN", message: "Possível token ou chave de API remanescente na saída." });
    }
    if (/\bBearer[ \t]+[A-Za-z0-9._\-]{16,}\b/i.test(scrubbedText)) {
      issues.push({ code: "LEAK_BEARER", message: "Possível token Bearer remanescente na saída." });
    }

    // 2b. Verificações independentes do Detector para outras classes de PII
    if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(scrubbedText)) {
      issues.push({ code: "LEAK_EMAIL", message: "E-mail remanescente na saída." });
    }
    if (/\b[A-Za-z0-9._%+-]+[ \t]*[\[\(][ \t]*(?:arroba|at)[ \t]*[\]\)][ \t]*[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/i.test(scrubbedText)) {
      issues.push({ code: "LEAK_EMAIL_OFUSCADO", message: "E-mail ofuscado remanescente na saída." });
    }
    if (/\b\d{5}-\d{3}\b/.test(scrubbedText)) {
      issues.push({ code: "LEAK_CEP", message: "CEP remanescente na saída." });
    }
    if (/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/.test(scrubbedText)) {
      issues.push({ code: "LEAK_IP", message: "Endereço IP remanescente na saída." });
    }
    if (/(?:^|[^\d])(?:\+55[ \t]?)?(?:\(\d{2}\)[ \t]?|\d{2}[ \t])(?:9\d{4}|\d{4})[-\s]?\d{4}\b/.test(scrubbedText)) {
      issues.push({ code: "LEAK_PHONE_FORMATTED", message: "Telefone formatado remanescente na saída." });
    }

    // 3. CPF/CNPJ formatado remanescente (mesmo com dígito inválido — suspeita não resolvida)
    if (/\b(?:\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\b/.test(scrubbedText)) {
      issues.push({ code: "LEAK_FORMATTED_DOC", message: "Sequência com formato de CPF/CNPJ ainda presente na saída." });
    }

    // 3b. Número de processo judicial (padrão CNJ) remanescente
    if (/\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/.test(scrubbedText)) {
      issues.push({ code: "LEAK_PROCESSO", message: "Número de processo judicial (CNJ) remanescente na saída." });
    }

    // 4. CPF/CNPJ/cartão numéricos válidos remanescentes (checksum independente)
    const nums11 = scrubbedText.match(/\b\d{11}\b/g) || [];
    if (nums11.some(cpfValidoIndependente)) {
      issues.push({ code: "LEAK_RAW_CPF", message: "CPF numérico válido remanescente na saída." });
    }
    const nums14 = scrubbedText.match(/\b\d{14}\b/g) || [];
    if (nums14.some(cnpjValidoIndependente)) {
      issues.push({ code: "LEAK_RAW_CNPJ", message: "CNPJ numérico válido remanescente na saída." });
    }
    const cardCandidates = scrubbedText.match(/\b(?:\d[ -]*?){13,19}\b/g) || [];
    if (cardCandidates.some(luhnValidoIndependente)) {
      issues.push({ code: "LEAK_CARD", message: "Possível número de cartão (Luhn válido) remanescente na saída." });
    }

    return issues;
  }

  function validateOutput(params) {
    const {
      originalText = "",
      outputText,
      findings = [],
      mode = "tag",
      enabledEntities,
      customTerms = "",
      pipelineError = null,
      riskReport = null
    } = params || {};

    const reasons = [];

    // 1. Fail-closed em qualquer erro do pipeline (detector, anonimizador ou criptografia)
    if (pipelineError) {
      const safeCode = pipelineError.code || "PIPELINE_ERROR";
      reasons.push({
        code: safeCode,
        message: "Falha no processamento seguro. Liberação bloqueada automaticamente (fail-closed)."
      });
      return {
        approved: false,
        status: "BLOQUEADO",
        reasons,
        residualCount: 0,
        guaranteesZeroPII: false
      };
    }

    if (typeof outputText !== "string") {
      reasons.push({ code: "INVALID_OUTPUT", message: "Saída inválida gerada pelo anonimizador." });
      return { approved: false, status: "BLOQUEADO", reasons, residualCount: 0, guaranteesZeroPII: false };
    }

    // 2. Evitar liberação acidental do texto original intacto quando havia entidades
    if (findings.length > 0 && outputText === originalText) {
      reasons.push({
        code: "UNCHANGED_ORIGINAL_TEXT",
        message: "Texto de saída idêntico ao original apesar de existirem entidades detectadas."
      });
    }

    // 3. Verificar se algum valor original sensível permaneceu intacto na saída
    const leakedOriginals = findings.filter(f => f.value && f.value.length >= 3 && contemValorDelimitado(outputText, f.value));
    if (leakedOriginals.length > 0) {
      reasons.push({
        code: "ORIGINAL_VALUE_REMAINING",
        message: `${leakedOriginals.length} valor(es) sensível(is) detectado(s) ainda aparece(m) intacto(s) na saída.`
      });
    }

    // 4. Preparar texto limpo de placeholders válidos para revarredura independente
    let scrubbed = stripValidPlaceholders(outputText);
    if (mode === "mask") {
      scrubbed = stripKnownMaskedTokens(scrubbed, findings);
    }

    // 5. Reexecutar o Detector sobre a saída
    let residualFindings = [];
    try {
      if (!ns.Detector || typeof ns.Detector.detect !== "function") {
        throw new Error("Detector indisponível para validação de saída.");
      }
      residualFindings = ns.Detector.detect(scrubbed, {
        enabledEntities,
        customTerms
      });
      if (residualFindings.length > 0) {
        const types = Array.from(new Set(residualFindings.map(r => r.entity))).join(", ");
        reasons.push({
          code: "RESIDUAL_DETECTOR_MATCH",
          message: `Revarredura detectou ${residualFindings.length} dado(s) residual(is) na saída (tipos: ${types}).`
        });
      }
    } catch (_) {
      reasons.push({
        code: "VALIDATOR_DETECTOR_FAILURE",
        message: "Falha ao reexecutar o Detector na validação de saída (fail-closed)."
      });
    }

    // 6. Verificações independentes de emergência (mesmo se chips estiverem desmarcados)
    const independentIssues = runIndependentChecks(scrubbed);
    for (const iss of independentIssues) {
      reasons.push(iss);
    }

    // 7. Bloquear se o Analisador de Risco encontrou suspeitas críticas não resolvidas na saída
    if (riskReport && Array.isArray(riskReport.unverifiedSuspects)) {
      const criticalUnresolved = riskReport.unverifiedSuspects.filter(s =>
        s.type === "CONTEXTO_SENSIVEL_NAO_ANONIMIZADO" || s.type === "DOCUMENTO_INVALIDO_SUSPEITO"
      );
      if (criticalUnresolved.length > 0) {
        reasons.push({
          code: "UNRESOLVED_RISK_SUSPECT",
          message: `${criticalUnresolved.length} suspeita(s) crítica(s) não resolvida(s) pelo Detector impedem a liberação automática.`
        });
      }
    }

    const approved = reasons.length === 0;
    return {
      approved,
      status: approved ? "LIBERADO_COM_RESSALVA" : "BLOQUEADO",
      reasons,
      residualCount: residualFindings.length + independentIssues.length,
      guaranteesZeroPII: false // Ausência de detecções nunca prova 0% de PII
    };
  }

  ns.OutputValidator = {
    validateOutput,
    runIndependentChecks
  };
})(typeof window !== "undefined" ? window : globalThis);
