# Extensão de navegador — Anonimizador Local

Extensão MV3 que reutiliza o mesmo núcleo da aplicação web para proteger
prompts enviados ao **ChatGPT**, **Claude** e **Gemini**.

- 100% local: sem rede, telemetria ou backend.
- Permissão única: `storage`, usada apenas para preferências.
- Detecta, anonimiza e valida antes de liberar o envio.
- Bloqueia o envio quando o validador fail-closed reprova a saída.
- Só substitui o campo e envia após autorização explícita.
- Reidentifica a última resposta com mapa volátil, somente no modo de tags
  numeradas autorizado.

Documentação detalhada:

- [`../docs/EXTENSION-ARCHITECTURE.md`](../docs/EXTENSION-ARCHITECTURE.md)
- [`../docs/EXTENSION-SECURITY.md`](../docs/EXTENSION-SECURITY.md)

## Instalação local (modo desenvolvedor)

1. Gere ou confirme o núcleo vendorizado:

   ```bash
   python tools/sync_extension_core.py
   ```

2. Abra `chrome://extensions` no Chrome/Edge (ou `edge://extensions`).
3. Ative **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação** e selecione a pasta `extension/`.
5. Abra ChatGPT, Claude ou Gemini. O botão **Proteção** aparece no canto
   inferior direito.

Ao atualizar o código, clique em **Recarregar** na página de extensões e
recarregue a aba do serviço de IA.

## Como usar

1. Digite ou cole o prompt no campo do site.
2. Pressione Enter ou clique no botão de enviar.
3. O envio é interceptado e o pipeline roda localmente.
4. Revise risco, entidades e saída validada no painel.
5. Marque a autorização e escolha **Substituir e enviar** ou **Só substituir**.
6. Se o envio não iniciar, pressione Enter no campo já substituído.

O botão **Proteção** também permite:

- analisar o prompt atual sem enviar;
- trocar o modo de transformação;
- copiar a saída validada;
- reidentificar a última resposta (modo `tag_num` com reversão autorizada);
- aplicar termos extras apenas naquela aba;
- limpar a sessão (mapa, chave HMAC e textos do painel).

## Modos

| Modo | Comportamento |
|---|---|
| `tag` | Substitui por tipo: `<CPF>`, `<EMAIL>`. Irreversível. |
| `redact` | Substitui por `[REMOVIDO]`. Irreversível. |
| `mask` | Mascaramento parcial; não é anonimização completa. |
| `hmac` | Pseudônimo HMAC-SHA-256 com chave volátil por sessão. |
| `tag_num` | Tags numeradas (`<CPF_1>`); permite reidentificação se autorizada. |

A reidentificação só existe em `tag_num` com **Permitir reidentificação nesta
sessão** marcado. O mapa fica na memória da aba, é descartado ao limpar a sessão
ou fechar/recarregar a página e nunca é enviado ao site.

## Configurações

O popup controla ativação, modo e abertura do painel. A página de opções
(`Configurações avançadas`) permite:

- ativar/desativar sites individualmente;
- escolher entidades detectadas;
- restaurar os padrões;
- revisar os limites de privacidade.

Preferências persistidas: `enabled`, `mode`, `allowReversal`, `sites` e
`entities`. Nada de prompt, resposta, termos extras ou mapa.

## O que a extensão não faz

- Não acessa a rede, não envia telemetria e não usa backend.
- Não armazena prompt, resposta ou mapa de reversão.
- Não altera a resposta da IA na página.
- Não injeta scripts na página hospedeira.
- Não impede que o site leia o campo antes da substituição.
- Não garante 0% de PII: a detecção é heurística e exige revisão humana.

O campo pertence ao site. O Shadow DOM fechado isola a interface da extensão,
mas não é uma fronteira de segurança contra a página.

## Desenvolvimento e testes

```bash
# Núcleo compartilhado
python tools/sync_extension_core.py --check

# 64 cenários do núcleo
python tests/run_tests.py

# 28 cenários de settings, guard, sessão e adaptadores com fixtures DOM
python tests/extension/run_adapter_tests.py

# 9 cenários que carregam a extensão real (service worker, popup e opções)
python tests/extension/run_page_tests.py

# Validação estática (manifest, permissões, CSP, listas, ícones, APIs proibidas)
python tools/validate_extension.py

# Ícones reproduzíveis
python tools/make_extension_icons.py --check

# Sintaxe de todo JavaScript da extensão
node --check extension/content/content.js
```

Os adaptadores são testados com fixtures locais; o CI não acessa os sites
reais. O runner de páginas carrega a extensão descompactada e, por isso, usa
Chrome for Testing no CI: o Chrome estável ignora `--load-extension` desde a
versão 137. Mudanças de layout nos serviços podem exigir atualização dos
seletores.

## Solução de problemas

| Sintoma | Ação |
|---|---|
| Botão não aparece | Confirme o domínio suportado e recarregue a aba. |
| Popup diz que o content script não respondeu | Recarregue a página do serviço de IA. |
| "Campo de prompt não encontrado" | O site mudou o layout; atualize o adaptador e os testes. |
| Envio bloqueado | Leia os motivos no painel; corrija o texto ou reative entidades e analise de novo. |
| "O texto do campo mudou" | A prévia expirou; pressione Enter para analisar novamente. |
| Reidentificação indisponível | Use `tag_num`, autorize a reversão e envie um prompt na mesma sessão. |
