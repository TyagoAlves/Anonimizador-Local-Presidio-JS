/**
 * Componente 2 — Analisador de Risco.
 *
 * Avalia contexto, confiança das detecções e possíveis dados sensíveis NÃO identificados
 * pelo Detector. Nunca trata ausência de detecções como prova de segurança.
 */
(function (root) {
  "use strict";

  const ns = (root.PresidioLocal = root.PresidioLocal || {});

  const HIGH_SENSITIVITY_ENTITIES = new Set(["CPF", "CNPJ", "CARTAO", "CREDENCIAL", "DOCUMENTO", "PROCESSO"]);

  function rangeOverlapsFindings(start, end, findings) {
    return findings.some(f => !(end <= f.start || start >= f.end));
  }

  // Um termo de contexto ("senha", "chave privada") deixa de ser suspeita crítica
  // quando há uma entidade de alta sensibilidade próxima na mesma linha — caso
  // contrário o fail-closed bloquearia até textos corretamente anonimizados.
  function temAchadoSensivelProximo(text, start, end, findings, janela) {
    return findings.some(f => {
      if (!HIGH_SENSITIVITY_ENTITIES.has(f.entity)) return false;
      const distancia = f.start >= end ? f.start - end : (start >= f.end ? start - f.end : 0);
      if (distancia > janela) return false;
      const trecho = text.slice(Math.min(start, f.start), Math.max(end, f.end));
      return !trecho.includes("\n");
    });
  }

  function analyzeRisk(text, findings, options = {}) {
    const lista = Array.isArray(findings) ? findings : [];
    const warnings = [];
    const unverifiedSuspects = [];

    const hasText = typeof text === "string" && text.trim().length > 0;
    const mode = options.mode || "tag";
    const allowReversal = Boolean(options.allowReversal);

    // 1. Avaliar ausência de detecções (nunca é prova de anonimização)
    if (hasText && lista.length === 0) {
      warnings.push({
        code: "NO_DETECTIONS_NOT_PROOF",
        severity: "info",
        message: "Nenhuma entidade foi detectada. Ausência de detecção não garante ausência de dados pessoais."
      });
    }

    // 2. Avaliar confiança das detecções
    const lowConfidence = lista.filter(f => f.score < 0.82);
    if (lowConfidence.length > 0) {
      warnings.push({
        code: "LOW_CONFIDENCE_DETECTIONS",
        severity: "medium",
        message: `${lowConfidence.length} detecção(ões) com confiança moderada/baixa — recomenda-se revisão manual.`
      });
    }

    // 3. Avaliar modo de operação escolhido
    if (mode === "mask") {
      warnings.push({
        code: "PARTIAL_MASKING_RESIDUAL",
        severity: "medium",
        message: "Mascaramento parcial preserva caracteres (ex.: últimos dígitos ou domínio) e não constitui anonimização completa."
      });
    } else if (mode === "hmac") {
      warnings.push({
        code: "PSEUDONYMIZATION_SESSION_KEY",
        severity: "info",
        message: "HMAC-SHA-256 é pseudonimização determinística. A chave é gerada por sessão e não preserva consistência entre sessões."
      });
    } else if (mode === "tag_num" && allowReversal) {
      warnings.push({
        code: "REVERSIBLE_SESSION_MAP",
        severity: "medium",
        message: "Reversão autorizada nesta sessão: há mapa volátil em memória enquanto a sessão estiver ativa."
      });
    }

    // 4. Verificações independentes para possíveis dados NÃO detectados pelo Detector
    if (hasText) {
      // 4a. CPF/CNPJ com formato válido mas dígito verificador inválido (pode ser dado real com erro de digitação)
      const docFmtRe = /\b(?:\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\b/g;
      let m;
      while ((m = docFmtRe.exec(text)) !== null) {
        if (!rangeOverlapsFindings(m.index, m.index + m[0].length, lista)) {
          unverifiedSuspects.push({
            type: "DOCUMENTO_INVALIDO_SUSPEITO",
            start: m.index,
            end: m.index + m[0].length,
            reason: "Sequência com formato de CPF/CNPJ não passou na validação matemática (possível erro de digitação)."
          });
        }
      }

      // 4b. Sequências numéricas longas (>= 10 dígitos) não cobertas por nenhuma entidade
      const longNumRe = /\b\d{10,19}\b/g;
      while ((m = longNumRe.exec(text)) !== null) {
        if (!rangeOverlapsFindings(m.index, m.index + m[0].length, lista)) {
          unverifiedSuspects.push({
            type: "SEQUENCIA_NUMERICA_LONGA",
            start: m.index,
            end: m.index + m[0].length,
            reason: "Sequência numérica longa não classificada (pode ser documento, conta bancária ou telefone sem formatação)."
          });
        }
      }

      // 4c. Palavras-chave sensíveis (senha, chave privada, salário, prontuário) sem detecção próxima
      const sensitiveKwRe = /\b(?:-----BEGIN\s+[A-Z ]+PRIVATE KEY-----|chave\s+privada|private\s+key|segredo|prontu[áa]rio|sal[áa]rio)\b/gi;
      while ((m = sensitiveKwRe.exec(text)) !== null) {
        if (!rangeOverlapsFindings(m.index, m.index + m[0].length, lista) &&
            !temAchadoSensivelProximo(text, m.index, m.index + m[0].length, lista, 80)) {
          unverifiedSuspects.push({
            type: "CONTEXTO_SENSIVEL_NAO_ANONIMIZADO",
            start: m.index,
            end: m.index + m[0].length,
            reason: "Termo de contexto altamente sensível detectado sem entidade associada."
          });
        }
      }

      // 4d. Aviso de limitação estrutural (ausência de NER neural)
      const hasNames = lista.some(f => f.entity === "PESSOA");
      if (!hasNames && /[A-ZÁÀÂÃÉÈÊÍÏÓÔÕÖÚÇ][a-záàâãéèêíïóôõöúç]{2,}/.test(text)) {
        warnings.push({
          code: "HEURISTIC_NAME_LIMITATION",
          severity: "info",
          message: "Detecção de nomes usa léxico e heurísticas PT-BR (sem modelo NER); nomes incomuns ou estrangeiros podem exigir revisão manual."
        });
      }
    }

    if (unverifiedSuspects.length > 0) {
      warnings.push({
        code: "UNVERIFIED_SUSPECTS_FOUND",
        severity: "high",
        message: `${unverifiedSuspects.length} trecho(s) suspeito(s) não classificado(s) pelo Detector.`
      });
    }

    const highSensitivityCount = lista.filter(f => HIGH_SENSITIVITY_ENTITIES.has(f.entity)).length;
    const minScore = lista.length > 0 ? Math.min(...lista.map(f => f.score)) : null;
    const avgScore = lista.length > 0 ? lista.reduce((acc, f) => acc + f.score, 0) / lista.length : null;

    let level = "BAIXO";
    if (unverifiedSuspects.some(s => s.type === "CONTEXTO_SENSIVEL_NAO_ANONIMIZADO")) {
      level = "ALTO";
    } else if (unverifiedSuspects.length > 0 || lowConfidence.length > 0) {
      level = "MEDIO";
    }

    return {
      level,
      totalFindings: lista.length,
      highSensitivityCount,
      minScore,
      avgScore,
      unverifiedSuspects,
      warnings,
      guaranteesZeroPII: false // Explicitamente nunca garante 0% PII
    };
  }

  ns.RiskAnalyzer = {
    analyzeRisk
  };
})(typeof window !== "undefined" ? window : globalThis);
