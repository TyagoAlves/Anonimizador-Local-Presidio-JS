/**
 * Orquestração do núcleo — Pipeline de proteção.
 *
 * Encadeia os quatro componentes na ordem correta:
 *   Detector -> Analisador de Risco -> Anonimizador -> Validador de Saída
 *
 * Regras de projeto:
 * - 100% JavaScript puro, sem DOM e sem rede: pode ser reutilizado pela interface
 *   web, por testes e por uma futura extensão de navegador sem duplicar lógica.
 * - Falhas internas NÃO lançam exceção: são convertidas em `pipelineError` e o
 *   Validador bloqueia a saída (fail-closed). A única exceção é entrada não-string,
 *   que indica erro de programação do chamador.
 * - Nunca registra nem devolve os valores sensíveis em mensagens de erro.
 */
(function (root) {
  "use strict";

  const ns = (root.PresidioLocal = root.PresidioLocal || {});

  const MENSAGEM_ERRO_SEGURA = "Erro seguro durante o processamento.";

  function normalizarErro(err) {
    const codigo = err && typeof err.code === "string" && err.code ? err.code : "PROCESSING_ERROR";
    const mensagemOriginal = err && typeof err.message === "string" ? err.message : "";
    // Mensagens de erro do núcleo são genéricas; ainda assim limitamos o tamanho
    // para nunca propagar conteúdo de entrada por acidente.
    const mensagem = mensagemOriginal.slice(0, 200) || MENSAGEM_ERRO_SEGURA;
    return { code: codigo, message: mensagem };
  }

  function resolverModo(options) {
    const modos = ns.Anonymizer && ns.Anonymizer.MODES ? ns.Anonymizer.MODES : {};
    const modo = options.mode;
    return modos[modo] ? modo : "tag";
  }

  /**
   * Executa o pipeline completo.
   *
   * @param {string} text Texto de entrada.
   * @param {object} [options]
   * @param {string}  [options.mode="tag"]            tag | redact | mask | hmac | tag_num
   * @param {boolean} [options.allowReversal=false]    Só tem efeito em tag_num.
   * @param {Set}     [options.enabledEntities]        Entidades habilitadas.
   * @param {string}  [options.customTerms=""]         Termos extras separados por vírgula.
   * @param {object}  [options.cryptoProvider]         Provedor criptográfico explícito.
   * @returns {Promise<{
   *   text: string, mode: string, allowReversal: boolean,
   *   findings: Array, risk: object|null, anonymized: object|null,
   *   validation: object, error: object|null, approved: boolean
   * }>}
   */
  async function run(text, options = {}) {
    if (typeof text !== "string") {
      throw new TypeError("Pipeline recebeu entrada inválida (esperado string).");
    }

    const mode = resolverModo(options);
    const allowReversal = mode === "tag_num" && options.allowReversal === true;
    const enabledEntities = options.enabledEntities;
    const customTerms = typeof options.customTerms === "string" ? options.customTerms : "";

    let findings = [];
    let risk = null;
    let anonymized = null;
    let pipelineError = null;

    try {
      findings = ns.Detector.detect(text, { enabledEntities, customTerms });
      risk = ns.RiskAnalyzer.analyzeRisk(text, findings, { mode, allowReversal });
      anonymized = await ns.Anonymizer.anonymize(text, findings, {
        mode,
        allowReversal,
        cryptoProvider: options.cryptoProvider
      });
    } catch (err) {
      pipelineError = normalizarErro(err);
    }

    const validation = ns.OutputValidator.validateOutput({
      originalText: text,
      outputText: anonymized ? anonymized.text : null,
      findings: anonymized ? anonymized.findings : findings,
      mode,
      enabledEntities,
      customTerms,
      pipelineError,
      riskReport: risk
    });

    return {
      text,
      mode,
      allowReversal,
      findings,
      risk,
      anonymized,
      validation,
      error: pipelineError,
      approved: validation.approved === true
    };
  }

  ns.Pipeline = { run };
})(typeof window !== "undefined" ? window : globalThis);
