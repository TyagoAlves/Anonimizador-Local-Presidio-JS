/**
 * Auditoria local da resposta visível do site.
 *
 * Roda o mesmo Detector do núcleo sobre o texto da última resposta e devolve
 * apenas contagens por entidade. Nenhum valor sensível é incluído no retorno,
 * no painel ou em mensagens: o objetivo é avisar que a resposta contém PII
 * detectável antes de o usuário reidentificá-la ou copiá-la.
 *
 * A detecção é heurística. Ausência de achados não prova ausência de PII.
 */
(function (root) {
  "use strict";

  const ns = (root.AnonAudit = root.AnonAudit || {});

  function auditText(text, options) {
    const detector = root.PresidioLocal && root.PresidioLocal.Detector;
    if (!detector || typeof detector.detect !== "function") {
      return { ok: false, findings: [], counts: new Map(), labels: "", total: 0 };
    }

    const entrada = String(text == null ? "" : text);
    if (!entrada.trim()) {
      return { ok: true, findings: [], counts: new Map(), labels: "", total: 0 };
    }

    try {
      const findings = detector.detect(entrada, options || {});
      const counts = new Map();
      for (const finding of findings) {
        counts.set(finding.entity, (counts.get(finding.entity) || 0) + 1);
      }
      const labels = Array.from(counts.entries())
        .map(([entity, count]) => `${entity}×${count}`)
        .join(", ");
      return { ok: true, findings, counts, labels, total: findings.length };
    } catch (_) {
      return { ok: false, findings: [], counts: new Map(), labels: "", total: 0 };
    }
  }

  ns.auditText = auditText;
})(typeof window !== "undefined" ? window : globalThis);
