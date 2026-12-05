/**
 * Extensão MV3 — painel de proteção de prompt.
 *
 * Reutiliza exatamente o mesmo núcleo da aplicação web (vendor/pipeline.js).
 * Não faz rede, não usa storage e não modifica o campo da página hospedeira:
 * o usuário revisa/copia a saída validada e cola no serviço de IA.
 *
 * Limite de segurança conhecido: o campo de texto pertence ao site hospedeiro,
 * que pode ler o que o usuário digitar nele. O Shadow DOM fechado isola apenas
 * a interface desta extensão (CSS/eventos), não é uma fronteira de segurança
 * contra a página.
 */
(function () {
  "use strict";

  const ns = window.PresidioLocal;
  if (!ns || !ns.Pipeline) return;

  const { Pipeline } = ns;
  const HOST_ID = "anonimizador-local-host";
  if (document.getElementById(HOST_ID)) return;

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.all = "initial";
  host.style.position = "fixed";
  host.style.zIndex = "2147483647";
  host.style.right = "18px";
  host.style.bottom = "18px";
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: 'Segoe UI', system-ui, sans-serif; }
    .fab {
      position: static;
      display: inline-flex; align-items: center; gap: 7px;
      padding: 10px 14px; border-radius: 999px; cursor: pointer;
      border: 1px solid rgba(167,156,214,.45);
      background: #5e568a; color: #fff; font-size: 13px; font-weight: 700;
      box-shadow: 0 8px 24px rgba(0,0,0,.35);
    }
    .fab:hover { filter: brightness(1.08); }
    .fab[hidden] { display: none !important; }
    .panel {
      width: min(430px, calc(100vw - 36px));
      max-height: min(86vh, 720px);
      overflow-y: auto;
      background: #0e121a; color: #e2e8f0;
      border: 1px solid rgba(255,255,255,.12);
      border-radius: 14px; padding: 14px;
      box-shadow: 0 18px 48px rgba(0,0,0,.5);
      font-size: 13px; line-height: 1.45;
    }
    .panel[hidden] { display: none; }
    .head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
    .title { font-size: 14px; font-weight: 700; }
    .sub { display: block; color: #8b95a5; font-size: 11px; font-weight: 400; }
    .close { border: 0; background: transparent; color: #8b95a5; font-size: 20px; line-height: 1; cursor: pointer; padding: 0 4px; }
    label.block { display: block; color: #8b95a5; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; margin: 10px 0 5px; }
    textarea, select {
      width: 100%; border-radius: 8px; border: 1px solid rgba(255,255,255,.12);
      background: rgba(255,255,255,.05); color: #e2e8f0; font: inherit; padding: 8px 10px; outline: none;
    }
    textarea { min-height: 96px; resize: vertical; font-family: Consolas, monospace; font-size: 12px; }
    textarea[readonly] { color: #c7d2e0; }
    select option { background: #121722; color: #e2e8f0; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 8px; }
    .row > select { flex: 1 1 170px; }
    button.act {
      border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.08);
      color: #e2e8f0; padding: 7px 11px; border-radius: 8px; font: inherit; font-weight: 700; cursor: pointer;
    }
    button.act:hover:not(:disabled) { filter: brightness(1.1); }
    button.act:disabled { opacity: .4; cursor: not-allowed; }
    button.primary { background: #5e568a; border-color: rgba(167,156,214,.45); color: #fff; }
    button.success { background: #3f8662; border-color: rgba(110,186,147,.35); color: #fff; }
    .risk { margin-top: 10px; color: #8b95a5; font-size: 12px; }
    .risk .badge {
      display: inline-block; padding: 2px 8px; border-radius: 999px; font-weight: 700; margin-right: 6px;
    }
    .badge.baixo { color: #6ee7b7; background: rgba(63,134,98,.18); }
    .badge.medio { color: #fcd34d; background: rgba(199,146,56,.18); }
    .badge.alto { color: #fca5a5; background: rgba(185,78,78,.2); }
    .banner { margin-top: 8px; padding: 8px 10px; border-radius: 8px; font-size: 12px; white-space: pre-wrap; }
    .banner[hidden] { display: none; }
    .banner.ok { background: rgba(63,134,98,.16); border: 1px solid rgba(63,134,98,.4); color: #86efac; }
    .banner.blocked { background: rgba(185,78,78,.2); border: 1px solid rgba(239,68,68,.5); color: #fca5a5; }
    .note { margin-top: 10px; color: #8b95a5; font-size: 11px; }
    .status { min-height: 16px; margin-top: 6px; color: #8b95a5; font-size: 11px; }
  `;

  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <button class="fab" type="button" aria-expanded="false">🛡 Proteger prompt</button>
    <section class="panel" hidden role="dialog" aria-label="Anonimizador Local">
      <div class="head">
        <div>
          <div class="title">Anonimizador Local</div>
          <span class="sub">Detecção, anonimização e validação 100% locais</span>
        </div>
        <button class="close" type="button" aria-label="Fechar">×</button>
      </div>

      <label class="block" for="anon-in">Texto do prompt</label>
      <textarea id="anon-in" placeholder="Cole o prompt ou clique em Capturar campo..."></textarea>
      <div class="row">
        <button class="act" id="anon-capture" type="button">Capturar campo da página</button>
      </div>

      <label class="block" for="anon-mode">Modo de transformação</label>
      <div class="row">
        <select id="anon-mode">
          <option value="tag" selected>Substituir por tipo (&lt;CPF&gt;, &lt;EMAIL&gt;)</option>
          <option value="redact">Redigir ([REMOVIDO])</option>
          <option value="mask">Mascarar parcialmente</option>
          <option value="tag_num">Tags numeradas (&lt;CPF_1&gt;)</option>
        </select>
        <button class="act primary" id="anon-run" type="button">Anonimizar</button>
      </div>

      <div class="risk" id="anon-risk" aria-live="polite"></div>
      <div class="banner" id="anon-banner" role="status" aria-live="polite" hidden></div>

      <label class="block" for="anon-out">Saída validada</label>
      <textarea id="anon-out" readonly placeholder="A saída só é liberada após passar pelo validador fail-closed."></textarea>
      <div class="row">
        <button class="act success" id="anon-copy" type="button" disabled>Copiar saída</button>
        <button class="act" id="anon-clear" type="button">Limpar</button>
      </div>
      <div class="status" id="anon-status"></div>

      <p class="note">
        Nada é enviado para servidores. O campo original da página não é modificado:
        copie a saída validada e cole no serviço de IA. A página hospedeira ainda pode
        ler o que você digitar diretamente nela; este painel reduz o risco, mas não é
        uma fronteira de segurança contra o site.
      </p>
    </section>
  `;

  const fab = wrap.querySelector(".fab");
  const panel = wrap.querySelector(".panel");
  const closeBtn = wrap.querySelector(".close");
  const inEl = wrap.querySelector("#anon-in");
  const outEl = wrap.querySelector("#anon-out");
  const modeEl = wrap.querySelector("#anon-mode");
  const runBtn = wrap.querySelector("#anon-run");
  const copyBtn = wrap.querySelector("#anon-copy");
  const clearBtn = wrap.querySelector("#anon-clear");
  const captureBtn = wrap.querySelector("#anon-capture");
  const riskEl = wrap.querySelector("#anon-risk");
  const bannerEl = wrap.querySelector("#anon-banner");
  const statusEl = wrap.querySelector("#anon-status");

  shadow.append(style, wrap);

  function setStatus(text) {
    statusEl.textContent = text || "";
  }

  function resetResult() {
    outEl.value = "";
    copyBtn.disabled = true;
    bannerEl.hidden = true;
    bannerEl.className = "banner";
    bannerEl.textContent = "";
    riskEl.textContent = "";
  }

  function limparTudo() {
    inEl.value = "";
    resetResult();
    setStatus("");
  }

  // A página hospedeira não deve receber atalhos/eventos digitados neste painel.
  for (const tipo of ["click", "keydown", "keypress", "keyup", "paste", "input"]) {
    host.addEventListener(tipo, (ev) => ev.stopPropagation());
  }

  function campoVisivel() {
    const candidatos = Array.from(document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""]'));
    const visiveis = candidatos.filter((el) => {
      const r = el.getBoundingClientRect();
      const st = window.getComputedStyle(el);
      return r.width > 40 && r.height > 20 && st.visibility !== "hidden" && st.display !== "none";
    });
    visiveis.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width);
    return visiveis[0] || null;
  }

  function lerCampo(el) {
    if (!el) return "";
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") return el.value || "";
    return el.innerText || "";
  }

  function capturarCampo() {
    const el = campoVisivel();
    if (!el) {
      setStatus("Nenhum campo de texto visível encontrado nesta página.");
      return;
    }
    const texto = lerCampo(el);
    if (!texto.trim()) {
      setStatus("O campo encontrado está vazio. Digite ou cole o prompt no painel.");
      return;
    }
    inEl.value = texto;
    resetResult();
    setStatus("Texto capturado do campo da página. Revise antes de anonimizar.");
  }

  function renderResultado(res) {
    resetResult();

    if (res.risk) {
      const nivel = String(res.risk.level || "BAIXO").toLowerCase();
      const badge = document.createElement("span");
      badge.className = "badge " + nivel;
      badge.textContent = "Risco " + nivel.toUpperCase();
      riskEl.append(
        badge,
        document.createTextNode(
          `${res.risk.totalFindings} entidade(s) · ${res.risk.highSensitivityCount} de alta sensibilidade`
        )
      );
    }

    if (!res.approved || !res.anonymized) {
      bannerEl.hidden = false;
      bannerEl.className = "banner blocked";
      const motivos = (res.validation && res.validation.reasons ? res.validation.reasons : [])
        .map((r) => `[${r.code}] ${r.message}`)
        .join("\n");
      bannerEl.textContent = "Saída bloqueada (fail-closed).\n" + (motivos || "Falha no processamento.");
      setStatus("Nada foi liberado para cópia.");
      return;
    }

    outEl.value = res.anonymized.text;
    copyBtn.disabled = false;
    bannerEl.hidden = false;
    bannerEl.className = "banner ok";
    bannerEl.textContent = "Validação concluída sem vazamentos residuais detectados. Revise antes de enviar.";
    setStatus("");
  }

  async function executar() {
    const texto = inEl.value;
    if (!texto.trim()) {
      setStatus("Cole ou capture um texto antes de anonimizar.");
      return;
    }

    runBtn.disabled = true;
    setStatus("Processando localmente...");
    try {
      const res = await Pipeline.run(texto, { mode: modeEl.value });
      renderResultado(res);
    } catch (_) {
      resetResult();
      setStatus("Falha inesperada no processamento local. Nada foi liberado.");
    } finally {
      runBtn.disabled = false;
    }
  }

  function abrir() {
    panel.hidden = false;
    fab.hidden = true;
    fab.setAttribute("aria-expanded", "true");
    if (!inEl.value.trim()) capturarCampo();
    inEl.focus();
  }

  function fechar() {
    panel.hidden = true;
    fab.hidden = false;
    fab.setAttribute("aria-expanded", "false");
    limparTudo();
  }

  fab.addEventListener("click", abrir);
  closeBtn.addEventListener("click", fechar);
  captureBtn.addEventListener("click", capturarCampo);
  runBtn.addEventListener("click", executar);
  clearBtn.addEventListener("click", limparTudo);

  copyBtn.addEventListener("click", async () => {
    if (!outEl.value) return;
    try {
      await navigator.clipboard.writeText(outEl.value);
      setStatus("Saída validada copiada. Cole no campo do serviço de IA.");
    } catch (_) {
      outEl.focus();
      outEl.select();
      try {
        document.execCommand("copy");
        setStatus("Saída validada copiada. Cole no campo do serviço de IA.");
      } catch (__) {
        setStatus("Não foi possível copiar automaticamente. Selecione e copie manualmente.");
      }
    }
  });

  // Encerramento da página não deixa referências persistentes: não há storage.
  window.addEventListener("pagehide", limparTudo);
})();
