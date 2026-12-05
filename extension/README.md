# Extensão MV3 — Proteção de Prompt

Protótipo de segunda interface para o mesmo núcleo do **Anonimizador Local**.
O painel flutuante permite capturar o texto de um campo da página (ChatGPT,
Claude ou Gemini), anonimizá-lo localmente e copiar a saída somente depois da
validação fail-closed.

## O que a extensão faz

- Injeta um botão **Proteger prompt** nas páginas de ChatGPT, Claude e Gemini.
- Captura o texto do maior campo de texto visível (ou aceita texto colado).
- Executa `PresidioLocal.Pipeline.run` — o mesmo pipeline da aplicação web.
- Mostra nível de risco, entidades encontradas e o banner de validação.
- Libera a cópia apenas quando o Validador de Saída aprova o resultado.

## O que ela deliberadamente NÃO faz

- Não acessa a rede (sem `fetch`, sem telemetria, sem backend).
- Não usa `chrome.storage`, `localStorage` ou qualquer persistência.
- Não altera o campo da página hospedeira por manipulação de DOM/React.
- Não promete reidentificação automática de tokens na resposta da IA.

## Instalação local (modo desenvolvedor)

1. Rode `python tools/sync_extension_core.py` na raiz do repositório.
2. Abra `chrome://extensions`, ative o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e selecione a pasta `extension/`.
4. Abra ChatGPT, Claude ou Gemini e use o botão flutuante.

Não há build step: o manifest carrega os arquivos como estão.

## Limites de segurança (leia antes de usar)

- **O Shadow DOM fechado não é uma fronteira de segurança.** Ele isola o CSS e
  os eventos da interface da extensão, mas o campo de texto pertence à página
  hospedeira, que pode ler o que o usuário digitar nele. A proteção efetiva é
  revisar e copiar a saída validada em vez de digitar o dado sensível no site.
- A extensão não impede que o usuário cole o texto original no serviço de IA.
- A detecção continua sendo heurística/PT-BR, sem modelo NER: não garante 0% de
  PII. O próprio painel exibe esse aviso.
- Sites podem mudar de DOM e quebrar a captura automática; o painel continua
  utilizável com texto colado.

## Estrutura

```
extension/
├── manifest.json          # MV3, sem permissões e sem storage
├── content/overlay.js     # UI em Shadow DOM fechado + chamada ao Pipeline
└── vendor/                # cópias geradas de js/*.js (não editar)
```

## Sincronização do núcleo

O núcleo é copiado por `tools/sync_extension_core.py`. O workflow de CI usa
`--check` para impedir que a extensão divirja da aplicação web.
