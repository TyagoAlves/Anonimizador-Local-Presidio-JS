# Extensão MV3 — Arquitetura

Este documento descreve a extensão de navegador do **Anonimizador Local**
(`extension/`). Ela reutiliza o mesmo núcleo da aplicação web, sem reescrever
detecção, risco, anonimização ou validação.

## Objetivo e escopo

A extensão protege o envio de prompts para ChatGPT, Claude e Gemini:

1. intercepta o envio (Enter, clique no botão ou submit do formulário);
2. lê o texto do campo do site;
3. executa `PresidioLocal.Pipeline.run` localmente;
4. bloqueia o envio quando o validador fail-closed reprova a saída;
5. mostra uma prévia com risco, entidades e saída validada;
6. só substitui o campo e envia após autorização explícita do usuário;
7. permite reidentificar a última resposta usando um mapa volátil, somente
   quando o modo de tags numeradas foi autorizado.

Fora do escopo: contornar a política de privacidade do site, garantir 0% de
PII, persistir prompts, enviar dados para qualquer servidor ou alterar a
resposta do site na página.

## E1–E6

| Etapa | Entrega |
|---|---|
| E1 | Fundação MV3: manifest, service worker, content scripts, settings, permissões mínimas e CSP. |
| E2 | ChatGPT: adaptador de campo, botão e resposta; guarda de envio. |
| E3 | Tokens e reidentificação: sessão volátil, numeração global por entidade, prévia e autorização. |
| E4 | Claude e Gemini: adaptadores próprios, seletores e fallback para o maior campo editável. |
| E5 | Segurança e publicação: validador estático, testes locais, documentação, ícones e CI. |
| E6 | Verificação pós-teste: último texto aplicado no campo, auditoria da resposta visível e regressões de nascimento, endereço e senha. |

## Mapa de arquivos

```text
extension/
├── manifest.json
├── background/
│   └── service-worker.js        # settings, mensagens e badge por aba
├── shared/
│   ├── settings.js              # esquema e sanitização das preferências
│   └── theme.css                # tema de popup/options
├── content/
│   ├── content.js               # UI, guarda de envio, prévia e sessão
│   ├── guard.js                 # helpers puros de campo/evento/hash
│   ├── session.js               # mapa volátil e remapeamento de tokens
│   ├── response-audit.js        # auditoria local da resposta (contagens)
│   ├── overlay.css              # painel em Shadow DOM fechado
│   └── adapters/
│       ├── chatgpt.js
│       ├── claude.js
│       └── gemini.js
├── popup/
│   ├── index.html
│   ├── popup.js
│   └── popup.css
├── options/
│   ├── index.html
│   ├── options.js
│   └── options.css
├── icons/                       # PNGs gerados por tools/make_extension_icons.py
└── vendor/                      # cópias geradas de js/*.js
```

## Contextos de execução

- **Service worker** (`background/service-worker.js`): inicializa e sanitiza
  `chrome.storage.local.settings`; responde a mensagens; atualiza o badge.
  Usa `importScripts(chrome.runtime.getURL("shared/settings.js"))`, sem módulos
  externos.
- **Content script** (mundo isolado da extensão): carrega o núcleo vendorizado,
  as configurações, os helpers, os três adaptadores e `content.js`. Não
  compartilha o JavaScript da página; compartilha o DOM.
- **Popup**: lê o estado da aba ativa via `chrome.tabs.sendMessage`, mas não
  recebe prompt nem resposta. Permite ligar/desligar, trocar o modo, abrir o
  painel e limpar a sessão.
- **Options**: edita sites, entidades e modo; persiste apenas preferências.

Ordem dos content scripts (definida no manifest):

```text
vendor/crypto.js
vendor/detector.js
vendor/risk-analyzer.js
vendor/anonymizer.js
vendor/output-validator.js
vendor/pipeline.js
shared/settings.js
content/guard.js
content/session.js
content/response-audit.js
content/adapters/chatgpt.js
content/adapters/claude.js
content/adapters/gemini.js
content/content.js
```

`run_at` é `document_idle`. Os adaptadores são funções puras sobre
`document`/`location` e podem ser testados sem os sites reais.

## Fluxo de envio

```text
keydown Enter / click no botão / submit
        │
        ▼
guard: é o campo do adaptador? evento ignorado? já aprovado?
        │ não                         │ sim
        ▼                             ▼
site segue normal          preventDefault + stopPropagation
                                      │
                                      ▼
                           Pipeline.run(texto, opções)
                                      │
              ┌───────────────────────┼───────────────────────┐
              ▼                       ▼                       ▼
        approved=false          approved=true            approved=true
        bloqueio fail-closed    com entidades            sem entidades
              │                       │                       │
              ▼                       ▼                       ▼
        painel bloqueado        sessão.integrate()      revisão com ressalva
        nada é liberado         prévia + autorização    autorização explícita
                                      │
                                      ▼
                         usuário marca "autorizo"
                                      │
                                      ▼
                 setEditableText(campo, saída validada)
                                      │
                         ┌────────────┴────────────┐
                         ▼                         ▼
                  "Só substituir"           "Substituir e enviar"
                         │                         │
                         ▼                         ▼
                 hash aprovado            clique/requestSubmit/Enter
                 Enter manual envia       com bypass temporário de 5 s
```

Regras importantes:

- O hash do texto aprovado é guardado apenas em memória. Se o campo mudar
  depois da prévia, a autorização é recusada e uma nova análise é exigida.
- `review-empty` (nenhuma entidade) nunca libera automaticamente: exige
  confirmação de que o usuário revisou o texto, porque ausência de detecção
  não é prova de ausência de PII.
- O bypass do guard dura poucos segundos e existe apenas para o envio
  programático disparado depois da autorização.
- Eventos originados no painel (via `composedPath()`) são ignorados pelo guard.

## Sessão e reidentificação

Cada execução do pipeline cria um mapa novo com contadores começando em 1
(`<CPF_1>`, `<CPF_2>`...). Se dois prompts gerassem `<CPF_1>` para pessoas
diferentes, reidentificar uma resposta poderia trocar valores. A sessão do
content script resolve isso:

- `session.integrate(result)` remapeia cada token para uma numeração única por
  entidade (`<CPF_1>`, `<CPF_2>`, ...), reutilizando o token quando o mesmo
  valor aparece de novo;
- o mapa `token → valor original` fica apenas em memória;
- `session.reidentify(texto)` só é chamado por clique explícito e usa
  `Anonymizer.revert(..., { explicitUserConsent: true })`;
- a substituição considera tokens mais longos primeiro, para `<CPF_1>` não
  corromper `<CPF_10>`;
- o texto reidentificado aparece somente no painel; o DOM do site não é
  alterado;
- `pagehide` e "Limpar sessão" descartam mapa e chave HMAC.

Reidentificação só existe no modo `tag_num` com `allowReversal: true`. Em
`tag`, `redact`, `mask` e `hmac` não há mapa.

## Verificação pós-envio e da resposta

O painel permite três verificações independentes, sem persistir nada:

1. **Último texto colocado no campo** — depois de aplicar a saída validada, a
   extensão guarda em memória o texto exato que escreveu no campo e o mostra em
   um `textarea` somente leitura, com botão de copiar. Isso permite conferir o
   que foi aplicado antes do envio, sem depender do DOM do site. O valor é
   descartado ao fechar o painel, limpar a sessão ou recarregar a página.
2. **Verificar última resposta** — `response-audit.js` roda o mesmo Detector
   sobre o texto visível da última resposta e devolve apenas contagens por
   entidade (`CPF×2`, `EMAIL×1`...). Os valores encontrados não são exibidos,
   copiados nem enviados. Uma resposta limpa mostra "nenhuma entidade"; achados
   mostram um aviso em amarelo.
3. **Reidentificar resposta** — além de reidentificar no painel, a auditoria é
   refeita sobre o texto bruto da resposta. Assim o usuário vê se a resposta
   original ainda contém PII detectável, mesmo que os tokens tenham sido
   revertidos.

A auditoria é heurística e informativa: uma resposta sem achados não prova
ausência de PII, e uma resposta com achados não é bloqueada automaticamente.
Ela serve para detectar casos em que o modelo reproduziu dados que não estavam
protegidos no texto enviado.

## Configurações

`shared/settings.js` é a única fonte do esquema persistido:

```js
{
  enabled: true,
  mode: "tag" | "redact" | "mask" | "hmac" | "tag_num",
  allowReversal: false,
  sites:   { chatgpt: true, claude: true, gemini: true },
  entities:{ CPF: true, /* ... */ }
}
```

- Toda entrada (storage, popup, options, mensagem) passa por
  `sanitizeSettings`; campos desconhecidos são descartados.
- Modo inválido cai para `tag`.
- `allowReversal` só permanece `true` em `tag_num`.
- `ENTITY_IDS` é comparado com `Detector.ENTITIES` no validador e nos testes.
- Termos extras digitados no painel ficam apenas em memória por aba e não
  entram em `settings` nem no storage.

## Mensagens

| Tipo | Origem → destino | Efeito |
|---|---|---|
| `anon:get-settings` | popup/options/content → worker | devolve settings sanitizadas |
| `anon:set-settings` | popup/options/content → worker | sanitiza e salva em `chrome.storage.local` |
| `anon:state` | content → worker | atualiza badge da aba, sem dados sensíveis |
| `anon:get-state` | popup → content | estado resumido (modo, tokens, pendência) |
| `anon:open-panel` | popup → content | abre o painel |
| `anon:clear-session` | popup → content | limpa mapa, chave e textos do painel |
| `anon:analyze` | popup → content | dispara análise do campo atual |
| `anon:ping` | popup → content | verifica se o content script responde |
| `anon:open-options` | página → worker | abre as opções |

Nenhuma mensagem transporta prompt, resposta, termos extras ou mapa de
reversão. O estado reportado contém apenas booleanos, modo e contagem de
tokens.

## Adaptadores

Contrato comum:

```js
{
  id, label,
  matches(location),
  findComposer(document),
  findSendButton(document),
  isSendButton(element),
  getLastResponse(document)
}
```

- Cada adaptador tem seletores específicos e um fallback para o maior campo
  editável visível.
- `isSendButton` exige botão visível, habilitado e com rótulo de envio;
  feedback/share/microfone são excluídos.
- `getLastResponse` retorna o último texto visível entre os seletores de
  resposta. É heurístico: mudanças de layout podem exigir atualização.
- Os testes usam fixtures DOM locais em `tests/extension/adapters.html`; não
  há acesso aos sites reais no CI.

## Falha fechada

- Erro no pipeline vira `result.error` e a validação bloqueia; nada é copiado ou
  enviado.
- Falha ao preparar a sessão (`integrate` falso) bloqueia o envio.
- Falha ao substituir o campo bloqueia o envio; o texto original permanece.
- Texto alterado depois da prévia invalida a autorização.
- Web Crypto indisponível bloqueia HMAC, sem fallback inseguro.
- Se o content script não responder, o popup informa que a aba precisa ser
  recarregada; não tenta injetar scripts por conta própria.

## Testes e validação

| Comando | Cobertura |
|---|---|
| `python tests/run_tests.py` | 65 cenários do núcleo no navegador |
| `python tests/extension/run_adapter_tests.py` | 33 cenários de settings, guard, sessão, auditoria e adaptadores com fixtures DOM |
| `python tests/extension/run_page_tests.py` | 9 cenários que carregam a extensão real: service worker, popup e opções |
| `python tools/validate_extension.py` | manifest, permissões, CSP, ordem dos scripts, listas, ícones e ausência de APIs proibidas |
| `python tools/sync_extension_core.py --check` | drift entre `js/` e `extension/vendor/` |
| `python tools/make_extension_icons.py --check` | ícones reproduzíveis |
| `node --check` | sintaxe de todo JavaScript da extensão |

O CI executa todos esses passos em Ubuntu com Chrome headless. Os testes de
páginas usam o Chrome for Testing, porque o Chrome estável ignora
`--load-extension` desde a versão 137; os demais testes usam o Chrome instalado
no sistema.

## Limitações conhecidas

- Os seletores dependem do DOM atual dos sites; uma mudança de layout pode
  quebrar a localização do campo, do botão ou da resposta.
- A extensão não lê a resposta via API interna do site; usa texto visível.
- O site hospedeiro pode ler o texto digitado antes da substituição. O Shadow
  DOM fechado protege apenas a interface da extensão.
- A detecção é heurística e não garante 0% de PII.
- A auditoria da resposta também é heurística: ela sinaliza entidades
  detectáveis, mas não impede que o modelo produza PII não reconhecida nem
  bloqueia a resposta automaticamente.
- Não há sincronização de preferências entre navegadores nem backup do mapa:
  o mapa é volátil por decisão de segurança.
