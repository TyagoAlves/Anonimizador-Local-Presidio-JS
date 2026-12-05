/**
 * Controlador de UI — consome o Pipeline do núcleo (Detector, Analisador de Risco,
 * Anonimizador e Validador de Saída) e cuida apenas de apresentação e interação.
 *
 * Política fail-closed na interface:
 * - Se a validação de saída falhar, o pipeline retornar erro ou ocorrer uma exceção
 *   inesperada, o campo de saída é limpo e os botões Copiar / Baixar / Reverter são
 *   bloqueados (UI + guarda lógica).
 * - Nunca exibe nem registra em console os dados sensíveis originais em mensagens de erro.
 * - Mapa de reversão é opt-in explícito e limpo automaticamente em mudanças de estado e saída da página.
 */
(function (root) {
  "use strict";

  const ns = root.PresidioLocal;
  const { Detector, Anonymizer, OutputValidator, Pipeline, Crypto } = ns;

  const inputEl = document.getElementById("inputText");
  const outputEl = document.getElementById("outputText");
  const highlightEl = document.getElementById("highlightView");
  const opSelect = document.getElementById("opSelect");
  const customTermsEl = document.getElementById("customTerms");
  const allowReversalEl = document.getElementById("allowReversalCheck");
  const reversalWrapEl = document.getElementById("reversalOptWrap");
  const findingsBody = document.getElementById("findingsBody");
  const statusMsg = document.getElementById("statusMsg");
  const chipsEl = document.getElementById("entityChips");
  const validationBanner = document.getElementById("validationBanner");
  const riskPanel = document.getElementById("riskPanel");
  const btnCopy = document.getElementById("btnCopy");
  const btnDownload = document.getElementById("btnDownload");
  const btnRevert = document.getElementById("btnRevert");
  const btnWipeSession = document.getElementById("btnWipeSession");
  const btnToggleHighlight = document.getElementById("btnToggleHighlight");
  const sampleSelect = document.getElementById("sampleSelect");

  const activeEntities = new Set(Detector.ENTITIES.filter(e => e.defaultOn).map(e => e.id));
  let highlightMode = false;
  let lastState = {
    approved: false,
    outputText: "",
    findings: [],
    reversalMap: null,
    mode: "tag"
  };

  // Cenários fictícios para demonstrar entidades e contextos diferentes.
  // Nenhum dado aqui é real; CPF/CNPJ/cartão usam dígitos verificadores válidos.
  const SAMPLE_SCENARIOS = {
    atendimento: `Chamado #50042 - Atendimento Interno
Conversei com Maria ontem sobre a conta do cliente.
O responsável foi João e precisamos encaminhar para o departamento de Ana.
Cliente: Maria Clara Souza | CPF: 529.982.247-25 | RG: 12.345.678-9
Data de nascimento: 14/05/1991
E-mail: maria.souza@empresa.com.br
Telefone BR: (11) 98765-4321 | Intl: +1 415-555-2671
Endereço: Rua das Flores, 123 - Centro, São Paulo - SP
CEP: 01310-100 | Placa: ABC1D23
Empresa (CNPJ): 11.222.333/0001-81
Processo: 0001234-56.2024.8.26.0100
IP de origem: 192.168.15.42
Token informado: sk-live1234567890abcdef`,

    contrato: `CONTRATO DE PRESTAÇÃO DE SERVIÇOS
Contratante: João Batista Ferreira | CPF: 529.982.247-25
Endereço: Rua das Flores, 123 - Centro, São Paulo - SP
Contato: joao.ferreira@empresa.com.br | Telefone: (11) 98765-4321
Contratada: Empresa Exemplo Ltda. | CNPJ: 11.222.333/0001-81
Data de assinatura: 14/05/2024`,

    log: `2024-05-14T09:12:33Z INFO inicio do processamento
2024-05-14T09:12:34Z WARN usuario=maria.souza@empresa.com.br ip=192.168.15.42
2024-05-14T09:12:35Z INFO cliente=Maria Clara Souza cpf=529.982.247-25
2024-05-14T09:12:36Z INFO pagamento cartao=4532 0151 1283 0366
2024-05-14T09:12:37Z DEBUG token=sk-live1234567890abcdef
2024-05-14T09:12:38Z INFO fim do processamento`,

    financeiro: `Fatura #2024-0514
Cliente: Ana Paula Ribeiro | CPF: 529.982.247-25
E-mail: ana.ribeiro@empresa.com.br
Empresa: Empresa Exemplo Ltda. | CNPJ: 11.222.333/0001-81
Cartão: 4532 0151 1283 0366 | Validade: 05/2027
Endereço de cobrança: Rua das Flores, 123 - Centro, São Paulo - SP
CEP: 01310-100 | Telefone: (11) 98765-4321`
  };

  function clearVolatileState() {
    if (lastState.reversalMap) {
      Anonymizer.clearReversalMap(lastState.reversalMap);
    }
    lastState = {
      approved: false,
      outputText: "",
      findings: [],
      reversalMap: null,
      mode: opSelect.value
    };
  }

  function setReleaseControlsEnabled(approved, canRevert) {
    btnCopy.disabled = !approved;
    btnDownload.disabled = !approved;
    btnRevert.disabled = !(approved && canRevert);
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function renderChips() {
    chipsEl.innerHTML = "";
    Detector.ENTITIES.forEach(ent => {
      const lbl = document.createElement("label");
      lbl.className = "chip" + (activeEntities.has(ent.id) ? " active" : "");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = activeEntities.has(ent.id);
      cb.addEventListener("change", () => {
        if (cb.checked) activeEntities.add(ent.id);
        else activeEntities.delete(ent.id);
        lbl.classList.toggle("active", cb.checked);
        executar();
      });
      lbl.append(cb, document.createTextNode(ent.label));
      chipsEl.appendChild(lbl);
    });
  }

  function updateReversalVisibility() {
    const isTagNum = opSelect.value === "tag_num";
    reversalWrapEl.classList.toggle("hidden", !isTagNum);
    if (!isTagNum) {
      allowReversalEl.checked = false;
    }
  }

  function renderHighlight(text, findings) {
    let html = "";
    let cursor = 0;
    for (const f of findings) {
      if (f.start < cursor) continue;
      html += escapeHtml(text.slice(cursor, f.start));
      html += `<span class="ent" title="${escapeHtml(f.entity)} (${Math.round(f.score * 100)}%)">${escapeHtml(f.value)}<span class="ent-tag">${escapeHtml(f.entity)}</span></span>`;
      cursor = f.end;
    }
    html += escapeHtml(text.slice(cursor));
    highlightEl.innerHTML = html || '<span style="color: var(--muted);">Sem texto.</span>';
  }

  function renderFindings(findings) {
    findingsBody.innerHTML = "";
    if (!findings || findings.length === 0) {
      findingsBody.innerHTML = '<tr><td colspan="5" style="color: var(--muted);">Nenhuma entidade detectada.</td></tr>';
      return;
    }
    findings.forEach(f => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><code>${escapeHtml(f.entity)}</code></td>
        <td>${escapeHtml(f.source || "-")}</td>
        <td><code>${escapeHtml(f.replacement)}</code></td>
        <td>${f.start}–${f.end}</td>
        <td><span class="score-pill">${Math.round(f.score * 100)}%</span></td>
      `;
      findingsBody.appendChild(tr);
    });
  }

  function renderRisk(riskReport) {
    riskPanel.innerHTML = "";
    if (!riskReport) {
      const vazio = document.createElement("p");
      vazio.className = "risk-empty";
      vazio.textContent = "Processe um texto para ver a análise de risco.";
      riskPanel.appendChild(vazio);
      return;
    }

    const nivel = String(riskReport.level || "BAIXO").toUpperCase();
    const head = document.createElement("div");
    head.className = "risk-head";

    const badge = document.createElement("span");
    badge.className = "risk-badge risk-" + nivel.toLowerCase();
    badge.textContent = "Risco " + nivel;

    const contagens = document.createElement("span");
    contagens.className = "risk-counts";
    contagens.textContent =
      `${riskReport.totalFindings} entidade(s) · ` +
      `${riskReport.highSensitivityCount} de alta sensibilidade`;

    head.append(badge, contagens);
    riskPanel.appendChild(head);

    const itens = [];
    for (const w of riskReport.warnings || []) {
      itens.push({ texto: w.message, tipo: w.severity === "high" ? "suspect" : "warning" });
    }
    for (const s of riskReport.unverifiedSuspects || []) {
      itens.push({ texto: `Suspeita (${s.type}): ${s.reason}`, tipo: "suspect" });
    }

    if (itens.length === 0) {
      const vazio = document.createElement("p");
      vazio.className = "risk-empty";
      vazio.textContent = "Nenhum aviso adicional para este texto. A ausência de avisos não garante ausência de dados pessoais.";
      riskPanel.appendChild(vazio);
      return;
    }

    const lista = document.createElement("ul");
    lista.className = "risk-list";
    for (const item of itens) {
      const li = document.createElement("li");
      li.className = "risk-item risk-item-" + item.tipo;
      li.textContent = item.texto;
      lista.appendChild(li);
    }
    riskPanel.appendChild(lista);
  }

  function renderValidation(validation, mode) {
    if (!validation) {
      validationBanner.className = "banner hidden";
      validationBanner.textContent = "";
      return;
    }

    if (!validation.approved) {
      validationBanner.className = "banner banner-blocked";
      const motivos = (validation.reasons || []).map(r => `• [${r.code}] ${r.message}`).join("\n");
      validationBanner.textContent =
        "SAÍDA BLOQUEADA (Fail-Closed) — cópia, download e reversão foram impedidos:\n" + motivos;
      return;
    }

    const modoInfo = Anonymizer.MODES[mode] || { category: "PROCESSAMENTO" };
    validationBanner.className = "banner banner-ok";
    validationBanner.textContent =
      `Validação concluída (${modoInfo.category}) — sem vazamentos residuais detectados. ` +
      "Atenção: ausência de detecções não prova ausência total de dados pessoais; revise antes de enviar para IA.";
  }

  function falhaFechada(validation) {
    // Fail-closed: limpar saída, limpar mapa e impedir qualquer caminho de cópia/download.
    lastState = { approved: false, outputText: "", findings: [], reversalMap: null, mode: opSelect.value };
    outputEl.value = "";
    setReleaseControlsEnabled(false, false);
    renderValidation(validation, opSelect.value);
  }

  async function executar() {
    const txt = inputEl.value;
    clearVolatileState();
    setReleaseControlsEnabled(false, false);

    if (!txt.trim()) {
      outputEl.value = "";
      renderFindings([]);
      renderHighlight("", []);
      renderRisk(null);
      renderValidation(null, opSelect.value);
      statusMsg.textContent = "Aguardando texto...";
      return;
    }

    const mode = opSelect.value;
    const allowReversal = mode === "tag_num" && allowReversalEl.checked === true;
    const t0 = performance.now();

    let result;
    try {
      result = await Pipeline.run(txt, {
        mode,
        allowReversal,
        enabledEntities: activeEntities,
        customTerms: customTermsEl.value
      });
    } catch (err) {
      // Pipeline.run só lança TypeError para entrada não-string; ainda assim a UI
      // nunca deve liberar saída após uma exceção inesperada.
      const validation = OutputValidator.validateOutput({
        originalText: txt,
        outputText: null,
        findings: [],
        mode,
        pipelineError: { code: "UI_PIPELINE_ERROR", message: "Falha inesperada na interface." }
      });
      renderRisk(null);
      renderFindings([]);
      renderHighlight(txt, []);
      falhaFechada(validation);
      statusMsg.textContent = "Bloqueado por falha inesperada na interface (fail-closed).";
      return;
    }

    const ms = (performance.now() - t0).toFixed(1);
    const detected = result.findings || [];
    const anonResult = result.anonymized;

    renderRisk(result.risk);
    renderValidation(result.validation, result.mode);

    if (!result.approved || !anonResult) {
      if (anonResult && anonResult.reversalMap) {
        Anonymizer.clearReversalMap(anonResult.reversalMap);
      }
      falhaFechada(result.validation);
      renderFindings(anonResult ? anonResult.findings : detected);
      renderHighlight(txt, detected);
      statusMsg.textContent = `Bloqueado pela política fail-closed (${ms} ms).`;
      return;
    }

    lastState = {
      approved: true,
      outputText: anonResult.text,
      findings: anonResult.findings,
      reversalMap: anonResult.reversalMap,
      mode: result.mode
    };

    outputEl.value = anonResult.text;
    renderFindings(anonResult.findings);
    renderHighlight(txt, anonResult.findings);
    setReleaseControlsEnabled(true, Boolean(anonResult.reversalMap && anonResult.reversalMap.size > 0));
    statusMsg.textContent = `${anonResult.findings.length} entidade(s) processada(s) em ${ms} ms.`;
  }

  let debounceTimer = null;
  inputEl.addEventListener("input", () => {
    clearVolatileState();
    setReleaseControlsEnabled(false, false);
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(executar, 220);
  });

  opSelect.addEventListener("change", () => {
    updateReversalVisibility();
    executar();
  });

  allowReversalEl.addEventListener("change", executar);

  customTermsEl.addEventListener("input", () => {
    clearVolatileState();
    setReleaseControlsEnabled(false, false);
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(executar, 240);
  });

  document.getElementById("btnRun").addEventListener("click", executar);

  sampleSelect.addEventListener("change", () => {
    const cenario = SAMPLE_SCENARIOS[sampleSelect.value];
    if (!cenario) return;
    inputEl.value = cenario;
    customTermsEl.value = "";
    if (highlightMode) {
      highlightMode = false;
      inputEl.classList.remove("hidden");
      highlightEl.classList.add("hidden");
      btnToggleHighlight.textContent = "Ver destaques";
    }
    executar();
  });

  document.getElementById("btnClear").addEventListener("click", () => {
    inputEl.value = "";
    customTermsEl.value = "";
    allowReversalEl.checked = false;
    sampleSelect.value = "";
    clearVolatileState();
    executar();
  });

  btnWipeSession.addEventListener("click", () => {
    clearVolatileState();
    Crypto.clearSessionKey();
    allowReversalEl.checked = false;
    outputEl.value = "";
    setReleaseControlsEnabled(false, false);
    statusMsg.textContent = "Chave HMAC de sessão e mapa de reversão limpos da memória.";
  });

  btnCopy.addEventListener("click", async () => {
    if (!lastState.approved || !lastState.outputText) return;
    try {
      await navigator.clipboard.writeText(lastState.outputText);
      statusMsg.textContent = "Texto validado copiado para a área de transferência.";
    } catch (_) {
      statusMsg.textContent = "Não foi possível copiar automaticamente pela API do navegador.";
    }
  });

  btnDownload.addEventListener("click", () => {
    if (!lastState.approved || !lastState.outputText) return;
    const blob = new Blob([lastState.outputText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "texto-protegido.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  btnRevert.addEventListener("click", () => {
    if (!lastState.approved || !allowReversalEl.checked || !lastState.reversalMap) return;
    try {
      const reverted = Anonymizer.revert(lastState.outputText, lastState.reversalMap, {
        explicitUserConsent: true
      });
      outputEl.value = reverted;
      // Ao reverter, desabilitar cópia/download como saída protegida para evitar envio acidental do original
      lastState.approved = false;
      setReleaseControlsEnabled(false, false);
      statusMsg.textContent = "Texto revertido apenas para visualização local (cópia/download desabilitados por segurança).";
    } catch (err) {
      statusMsg.textContent = err.message;
    }
  });

  btnToggleHighlight.addEventListener("click", (e) => {
    highlightMode = !highlightMode;
    inputEl.classList.toggle("hidden", highlightMode);
    highlightEl.classList.toggle("hidden", !highlightMode);
    e.target.textContent = highlightMode ? "Editar texto" : "Ver destaques";
    if (highlightMode) renderHighlight(inputEl.value, lastState.findings);
  });

  const fileInput = document.getElementById("fileInput");
  const LIMITE_ARQUIVO_BYTES = 5 * 1024 * 1024;
  document.getElementById("btnUpload").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (f.size > LIMITE_ARQUIVO_BYTES) {
      statusMsg.textContent = "Arquivo ignorado: excede o limite de 5 MB para processamento local seguro.";
      fileInput.value = "";
      return;
    }
    try {
      inputEl.value = await f.text();
      sampleSelect.value = "";
      executar();
    } catch (_) {
      statusMsg.textContent = "Falha ao ler o arquivo selecionado. Nenhum conteúdo foi processado.";
    } finally {
      fileInput.value = "";
    }
  });

  document.getElementById("btnTheme").addEventListener("click", (e) => {
    const atual = document.body.getAttribute("data-theme");
    const prox = atual === "dark" ? "light" : "dark";
    document.body.setAttribute("data-theme", prox);
    e.target.textContent = prox === "dark" ? "Tema Claro" : "Tema Escuro";
  });

  // Limpeza automática de dados sensíveis voláteis ao sair da página
  window.addEventListener("pagehide", () => {
    clearVolatileState();
    Crypto.clearSessionKey();
  });

  renderChips();
  updateReversalVisibility();
  setReleaseControlsEnabled(false, false);
  renderRisk(null);
})(window);
