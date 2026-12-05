# Extensão MV3 — Segurança e Privacidade

Documento de ameaças, controles e limites da extensão em `extension/`.
Ele complementa [`EXTENSION-ARCHITECTURE.md`](EXTENSION-ARCHITECTURE.md) e
[`SEGURANCA-E-LIMITACOES.md`](SEGURANCA-E-LIMITACOES.md).

## Princípios

1. **Local por padrão:** nenhuma chamada de rede, telemetria, backend ou
   serviço de análise remota.
2. **Permissão mínima:** apenas `storage`, usado para preferências não
   sensíveis.
3. **Fail-closed:** qualquer dúvida no pipeline, na validação ou na substituição
   do campo bloqueia o envio.
4. **Sem conteúdo persistido:** prompt, resposta, termos extras e mapas de
   reidentificação nunca são serializados.
5. **Autorização explícita:** o campo só é substituído e enviado depois que o
   usuário marca a confirmação e aciona o botão correspondente.
6. **Não prometer 0% de PII:** a detecção é heurística e a interface repete essa
   ressalva.

## Modelo de ameaças

### Protegido

- Envio acidental de PII detectável para ChatGPT, Claude ou Gemini sem revisão.
- Saída do pipeline que ainda contenha documento, e-mail, telefone, CEP, IP,
  processo ou credencial residual.
- Persistência de prompt/mapa em disco por armazenamento da própria extensão.
- Rede não intencional a partir do código da extensão.
- Reidentificação silenciosa: só ocorre por clique e o resultado fica no painel.
- Injeção de script remoto nas páginas da extensão: CSP restritiva e ausência de
  código remoto.

### Fora do escopo

- Site hospedeiro malicioso lendo o campo antes da substituição.
- Navegador, sistema operacional ou extensão de terceiros comprometidos.
- Captura de tela, keylogger, malware ou acesso físico ao dispositivo.
- Detecção universal de PII ou reidentificação de dados não detectados.
- Garantia de que o site não reteve o texto enviado depois do envio.
- Autenticação, controle de acesso ou criptografia em repouso do dispositivo.

O limite mais importante: o campo de texto pertence ao site. Ao digitar ali, o
conteúdo já está sob controle da página. A extensão reduz o risco de enviar PII
detectável, mas não impede que a página leia o valor original antes da
substituição. O Shadow DOM fechado isola CSS e eventos da interface, não é uma
fronteira de segurança contra a página.

## Controles técnicos

### Manifesto e permissões

- `manifest_version: 3`.
- `permissions: ["storage"]`.
- Sem `host_permissions`, `tabs`, `scripting`, `cookies`, `webRequest`,
  `activeTab` ou `<all_urls>`.
- Content scripts apenas em `chatgpt.com`, `chat.openai.com`, `claude.ai` e
  `gemini.google.com`.
- `web_accessible_resources` expõe somente `content/overlay.css` a esses
  domínios.
- `options_ui.open_in_tab: true` para uma página de configuração completa.
- `minimum_chrome_version: 102`.

O validador `tools/validate_extension.py` falha se alguma dessas condições for
alterada.

### CSP

```text
script-src 'self'; object-src 'none'; connect-src 'none';
base-uri 'none'; form-action 'none'
```

- Nenhum script inline nas páginas da extensão.
- Nenhuma conexão de rede a partir das páginas da extensão.
- Sem `eval`, `new Function` ou carregamento remoto.
- O service worker usa `importScripts` apenas para um arquivo local.

### Armazenamento

A única chave persistida é `settings`, com:

```js
{ enabled, mode, allowReversal, sites, entities }
```

- Toda leitura e escrita passa por `AnonShared.sanitizeSettings`.
- Campos desconhecidos são removidos.
- Não há `localStorage`, `sessionStorage`, `IndexedDB` ou `chrome.storage.sync`.
- O popup não recebe prompt ou resposta; consulta apenas o estado resumido.
- A página de opções não carrega conteúdo de conversas.
- Termos extras digitados no painel ficam somente em memória por aba.

### Sessão e mapa de reversão

- A chave HMAC é gerada por sessão com `extractable: false` e mantida em
  memória volátil.
- O mapa `token → valor original` existe apenas no content script.
- O mapa nunca é enviado por mensagem, salvo em storage ou incluído no estado do
  badge.
- `Anonymizer.revert` exige `{ explicitUserConsent: true }`; a extensão só
  passa essa opção após um clique no botão de reidentificação.
- A reidentificação escreve o resultado apenas no `textarea` do painel.
- `pagehide` e "Limpar sessão" descartam mapa, chave e textos do painel.
- Tokens são substituídos do maior para o menor, evitando colisão entre
  `<CPF_1>` e `<CPF_10>`.

### Interface e DOM

- Painel em Shadow DOM fechado, para isolar CSS e eventos da página.
- Construção da interface via `createElement`/`textContent`, sem `innerHTML`,
  para funcionar em páginas que impõem Trusted Types.
- Eventos do painel não propagam para a página.
- O guard ignora eventos cujo `composedPath()` contém o host da extensão.
- O guard só intercepta Enter sem Shift/Alt e ignora composição de IME.
- O guard só age quando o alvo é o campo do adaptador, ou um descendente dele.
- O envio programático usa um bypass curto, limitado a 5 segundos.
- Se o texto mudar após a prévia, a autorização é invalidada pelo hash em
  memória.

### Conteúdo e mensagens

- Nenhuma mensagem contém prompt, resposta, termos extras ou mapa.
- O content script envia ao worker apenas booleanos, modo e contagem de tokens.
- O worker não registra mensagens em log.
- O popup usa `chrome.tabs.sendMessage`; não injeta scripts.
- Se o content script não responder, o popup orienta a recarregar a página em vez
  de tentar contornar a ausência do script.

### Código e dependências

- JavaScript puro, sem bundler, sem pacotes npm e sem código remoto.
- `extension/vendor/` é cópia exata de `js/*.js`, verificada no CI.
- Ícones são PNGs gerados por script local reproduzível.
- O validador rejeita `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`,
  `sendBeacon`, `eval`, `new Function`, `document.write`, storages alternativos,
  URLs remotas e sinks de HTML perigosos no JavaScript da extensão.

## Fluxos de risco e respostas

| Risco | Resposta |
|---|---|
| Validação reprova a saída | Envio bloqueado; nada é copiado ou enviado. |
| Erro inesperado no pipeline | `error` seguro, sem valores sensíveis, e bloqueio. |
| Falha ao preparar tokens da sessão | Bloqueio com `SESSION_INTEGRATION_FAILED`. |
| Falha ao substituir o campo | Bloqueio; texto original permanece. |
| Texto mudou depois da prévia | Autorização descartada; nova análise obrigatória. |
| Web Crypto indisponível em HMAC | Bloqueio, sem fallback inseguro. |
| Content script ausente | Popup avisa; usuário recarrega a página. |
| Storage indisponível | Preferências valem na aba, com aviso de falha ao salvar. |
| Site muda o layout | Adaptador pode não achar campo/botão; usuário vê aviso e o envio não é liberado. |

## Publicação

Antes de publicar em uma loja de extensões:

1. Rodar `python tools/validate_extension.py`.
2. Rodar `python tests/run_tests.py`,
   `python tests/extension/run_adapter_tests.py` e
   `python tests/extension/run_page_tests.py`.
3. Rodar `python tools/sync_extension_core.py --check` e
   `python tools/make_extension_icons.py --check`.
4. Revisar manualmente o painel em cada site suportado.
5. Declarar uso de dados: a extensão não coleta, não transmite e não vende
   dados; preferências ficam no navegador.
6. Declarar finalidade única: proteção local de prompts.
7. Justificar a permissão `storage` e confirmar ausência de código remoto.
8. Publicar a política de privacidade com os limites descritos neste documento.

## Limitações residuais

- A detecção depende de regras e léxico; falsos negativos são possíveis.
- Nomes incomuns, estrangeiros ou sem contexto podem não ser detectados.
- O site pode mudar o DOM e quebrar os seletores.
- O site pode ler o campo antes da substituição.
- A resposta é lida como texto visível; conteúdo virtualizado ou em canvas pode
  não ser encontrado.
- O mapa vive só na memória: recarregar a página impede reidentificar respostas
  anteriores.
- A extensão não protege contra captura de tela, malware ou navegador
  comprometido.
- Nenhuma aprovação de teste comprova segurança absoluta ou 0% de PII.
