# Revisão Técnica — Achados, Correções e Riscos Residuais

Revisão do código a partir do commit `dd2df37`, com foco em **detecção (falsos negativos/positivos)**, **independência da validação**, **fail-closed**, **superfície do navegador** e **apresentação do produto**. Este documento registra o que foi encontrado, o que foi corrigido e o que permanece como risco conhecido.

> A aprovação da suíte (`64/64`) valida apenas os cenários cobertos. Não é prova de detecção universal nem de segurança para produção.

---

## 1. Achados e correções aplicadas

### 1.1 Evasão trivial por normalização (alto impacto)

**Achado.** O Detector aplicava regex diretamente no texto recebido. Um CPF válido com um `U+200B` (zero-width space) entre dígitos, ou com dígitos de largura total (`５２９`), não era detectado — embora continuasse perfeitamente legível para um humano e para um modelo de IA.

**Correção.** Camada de normalização em `js/detector.js`:

- remove `U+00AD`, `U+200B`–`U+200D`, `U+2060`, `U+FEFF`;
- mapeia dígitos arábico-índicos e de largura total para ASCII;
- aplica `NFKC` por caractere;
- mantém vetores `inicios`/`fins` que mapeiam cada índice normalizado para o trecho **original**, de modo que a substituição ocorre nas posições corretas.

Todas as regras passam a rodar sobre a visão normalizada; provedores NER externos continuam recebendo o texto original e seus índices são tratados como coordenadas originais (`addRawMatch`).

**Cobertura.** Teste "CPF com espaços, largura total e caracteres invisíveis é detectado e removido" e "Token com caractere invisível na saída é bloqueado".

### 1.2 Não determinismo do HMAC com provedor explícito (alto impacto)

**Achado.** `ensureSessionKey` só memorizava a chave quando `cryptoProvider` era `undefined`. Com um provedor explícito (usado em testes e integrações), cada chamada gerava uma chave nova; o mesmo CPF recebia digests diferentes na mesma sessão.

**Correção.** `WeakMap` (`chavesPorProvedor`) indexado pelo objeto `subtle`, limpo por `clearSessionKey()`. A chave continua `extractable: false` e restrita a `sign`.

**Cobertura.** Teste "HMAC permanece determinístico quando um provedor criptográfico explícito é usado".

### 1.3 Falso bloqueio do validador por substring (alto impacto em usabilidade)

**Achado.** O validador usava `outputText.includes(f.value)`. Um nome curto como "Ana" bloqueava qualquer saída contendo "Análise", impedindo liberar textos corretamente anonimizados.

**Correção.** `contemValorDelimitado()` exige fronteira de palavra antes/depois do valor. Valores com menos de 3 caracteres não entram nessa checagem.

**Cobertura.** Teste "Valor sensível que é substring de palavra comum não gera falso bloqueio".

### 1.4 Deadlock do fail-closed em contexto sensível resolvido

**Achado.** "senha=MinhaSenhaSegura1" era detectado e substituído, mas a palavra "senha" continuava no texto. O RiskAnalyzer marcava a palavra como suspeita crítica e o Validador bloqueava a saída — apesar da anonimização correta.

**Correção.** `temAchadoSensivelProximo()` resolve a suspeita quando existe entidade de alta sensibilidade (`CPF`, `CNPJ`, `CARTAO`, `CREDENCIAL`, `DOCUMENTO`, `PROCESSO`) a até 80 caracteres na mesma linha.

**Cobertura.** Testes "Palavra-chave 'senha' com valor anonimizado não bloqueia a saída" e "Contexto sensível não anonimizável ('salário') mantém bloqueio fail-closed" (o bloqueio legítimo foi preservado).

### 1.5 Exposição parcial de endereço (alto impacto)

**Achado.** Um endereço como `Rua X, 123, CPF 529.982.247-25` tinha o CPF substituído isoladamente, deixando o logradouro e o número visíveis — combinação suficiente para reidentificação.

**Correção.** Nova entidade `ENDERECO`:

- exige logradouro reconhecido seguido de número;
- consome o restante da linha até o fim da frase (`. ` + maiúscula) e apara pontuação final;
- score `0.995`, acima de CPF (`0.99`) e telefone (`0.91`), para prevalecer na resolução de sobreposição.

**Cobertura.** Testes "Endereço prevalece sobre PII contida nele e não deixa logradouro parcial" e "Endereço para no fim da frase".

### 1.6 Anonimizador confiava cegamente nos findings (médio impacto)

**Achado.** `anonymize()` percorria o array na ordem recebida. Findings sobrepostos, desordenados ou fora dos limites corrompiam a saída ou geravam índices inconsistentes.

**Correção.** `normalizarFindings()` valida inteiros e limites, ordena por `start` e descarta sobreposições antes de transformar. A defesa é redundante com a resolução do Detector — intencional (defesa em profundidade).

**Cobertura.** Teste "Anonimizador aceita findings desordenados/sobrepostos sem corromper o texto".

### 1.7 Máscara de CPF revelava 4 dígitos e contrariava a documentação

**Achado.** O README e a UI prometiam `***.***.***-25`, mas o código preservava os últimos 4 caracteres (`***.***.***7-25`), revelando mais dígitos que o anunciado.

**Correção.** `mascararDigitos()` preserva apenas os últimos **2 dígitos** de CPF/CNPJ e os últimos **4** de telefone/cartão, mantendo a pontuação e a estrutura visual.

### 1.8 Validador dependente das mesmas regras do Detector

**Achado.** As verificações de emergência cobriam documentos, tokens e chave privada, mas não e-mail, CEP, IP e telefone — justamente classes em que o Detector poderia ter falso negativo. Além disso, os checksums de CPF/CNPJ/Luhn eram chamados diretamente do Detector: um bug de regex/regra poderia se reproduzir no validador.

**Correção.** Checagens independentes por regex para `EMAIL`, e-mail ofuscado, `CEP`, IPv4 e telefone formatado, com códigos de motivo próprios (`LEAK_*`). Na rodada atual, os checksums de CPF, CNPJ e Luhn foram **reimplementados dentro de `js/output-validator.js`**, sem reutilizar funções do Detector, e foi adicionada a checagem `LEAK_PROCESSO`. A revarredura com o Detector continua existindo como uma segunda camada (defesa em profundidade), mas não é mais a única barreira.

### 1.9 Superfície do navegador

**Achados.** Ausência de CSP, upload sem limite de tamanho, ausência de tratamento de erro na leitura de arquivo e `revokeObjectURL` imediato (que pode cancelar o download em alguns navegadores).

**Correções.**

- `Content-Security-Policy` restritiva em `index.html` (`default-src 'none'`, scripts/estilos locais, `connect-src 'none'`, `object-src 'none'`, `form-action 'none'`, `base-uri 'none'`).
- `referrer` = `no-referrer`.
- Limite de 5 MB no upload, com mensagem explícita e sem processamento parcial.
- `try/catch` na leitura do arquivo.
- `revokeObjectURL` adiado em 1 s.

**Verificação manual.** A página real foi servida em `http://127.0.0.1:8765` e exercitada via navegador integrado: "Inserir exemplo" → "Processar" produziu a saída anonimizada com **zero mensagens de console** e sem violação de CSP.

### 1.10 Novas capacidades de detecção (S2 parcial)

| Adição | Detalhe |
| :--- | :--- |
| `PROCESSO` | Número CNJ com validação de ano/segmento/tribunal. |
| `ENDERECO` | Logradouro + número, absorvendo PII interna. |
| `DOCUMENTO` | Matrícula, registro, inscrição, OAB, CRM, CREA. |
| CPF/CNPJ com espaços | `529 982 247 25`, `11 222 333 0001 81`. |
| Celular sem máscara | `11987654321`, exigindo DDD válido e nono dígito `9`. |
| E-mail ofuscado | `maria [arroba] empresa.com`, `(at)`. |
| Chave privada PEM | Bloco `BEGIN/END ... PRIVATE KEY` completo. |
| Nomes em caixa baixa | Somente após gatilho forte, com score menor e revisão recomendada. |

Telefones formatados agora usam tabela de DDDs válidos; números com DDD inexistente recebem score baixo e não são aceitos quando sem máscara.

### 1.11 Rodada de produto e núcleo compartilhado (Etapa 1)

**Achados.** A orquestração `detectar → risco → anonimizar → validar` vivia em `js/app.js`; interface e testes duplicavam a sequência. A análise de risco era exibida como texto corrido, sem hierarquia visual, e não havia cenários de exemplo. A extensão de navegador ainda não existia.

**Correções.**

- `js/pipeline.js`: facade `PresidioLocal.Pipeline.run(texto, opções)` sem DOM e sem rede. Falhas internas não lançam exceção: viram `error` e a validação bloqueia a saída; apenas entrada não-string lança `TypeError`.
- `js/app.js`: passou a consumir o pipeline; risco com badge (`BAIXO`/`MEDIO`/`ALTO`), contagens, avisos e suspeitas em lista; quatro cenários fictícios de exemplo; `aria-live` no status e no banner; exceção inesperada de UI também cai em fail-closed.
- `js/output-validator.js`: checksums independentes e `LEAK_PROCESSO` (ver 1.8).
- `tests/suite.js`: **64 testes**, incluindo o contrato do pipeline e uma prova de independência que zera `PresidioLocal.Detector` antes de chamar `runIndependentChecks`.
- `extension/`: esqueleto MV3 com painel em Shadow DOM fechado, sem rede e sem `storage`, reutilizando o núcleo via `extension/vendor/`. `tools/sync_extension_core.py --check` impede drift no CI.
- `tools/capture_screenshots.py`: capturas do README reproduzíveis em headless, com dados fictícios.

**Limite.** O Shadow DOM fechado isola CSS e eventos da interface da extensão, mas o campo de texto pertence à página hospedeira, que pode ler o que for digitado nele. Ele **não é uma fronteira de segurança**, e a extensão não altera o campo automaticamente: o usuário revisa e copia a saída validada.

---

## 2. Suíte de testes

- De **25** para **64** testes: positivos, negativos, adversariais (evasão por zero-width/largura total), sobreposição, mascaramento, reversão, HMAC (determinismo/rotação/domínio), fail-closed, validador independente, volume e contrato do núcleo compartilhado.
- Todos os testes de fluxo passam pela facade `PresidioLocal.Pipeline.run`, a mesma consumida pela interface web e pela extensão. O contrato público deixa de ser um caminho separado dos testes.
- Prova de independência: um teste zera `PresidioLocal.Detector` e confirma que `OutputValidator.runIndependentChecks` ainda sinaliza CPF, CNPJ e cartão válidos; outro confirma que documentos com checksum inválido não geram falso positivo.
- Runner `tests/run_tests.py` localiza Edge/Chrome/Chromium (ou `ANON_BROWSER`) e escolhe porta CDP livre, em vez de assumir caminho fixo do Edge e porta `9240`.

```bash
python tests/run_tests.py
# TOTAL: 64 | PASS: 64 | FAIL: 0
```

---

## 3. Riscos residuais (não corrigidos nesta rodada)

| Risco | Impacto | Observação |
| :--- | :--- | :--- |
| Homóglifos de letras (cirílico/grego) | Falso negativo | `NFKC` não translitera letras visualmente idênticas. Um nome com `а` cirílico pode escapar do léxico. |
| Sem NER neural | Falso negativo em nomes/contexto | Nomes incomuns, estrangeiros, apelidos e sobrenomes isolados continuam fora de alcance. |
| Documentos com checksum inválido | Bloqueio por desenho | CPF/CNPJ formatado inválido não é classificado como válido, mas o validador bloqueia a saída (`LEAK_FORMATTED_DOC`) para revisão humana. |
| Estrutura de PDF/DOCX/CSV/JSON | Não tratada | S3 do roadmap: hoje o conteúdo é texto puro; não há parser nem preservação semântica de estrutura. |
| Endereço heurístico | Falso negativo/positivo | Exige número e logradouro da lista; endereços sem número, rurais ou com abreviações não listadas não são marcados. |
| Mascaramento parcial | Reidentificação por correlação | Aprovado com ressalva (`PARTIAL_MASKING_RESIDUAL`) por decisão de usabilidade. |
| Chave HMAC por sessão | Correlação entre sessões impossível | Decisão de privacidade; pseudônimos não são estáveis após recarregar a página. |
| Ambiente do navegador | Fora do controle da aplicação | Extensões e malware podem ler o DOM; CSP reduz rede, mas não elimina esse vetor. |
| Shadow DOM da extensão | Fronteira apenas visual | Isola CSS/eventos da interface, mas o campo de texto pertence ao site hospedeiro, que pode ler o conteúdo digitado. A proteção efetiva é revisar/copiar a saída. |
| Captura automática na extensão | Frágil a mudanças de DOM | A seleção do "maior campo visível" depende do layout dos sites; texto colado continua funcionando. |
| Núcleo vendorizado | Divergência silenciosa | `tools/sync_extension_core.py --check` no CI impede drift entre `js/` e `extension/vendor/`. |
| Termos personalizados | Persistência acidental | Não há armazenamento: os termos vivem apenas no campo da sessão e são limpos ao sair. Persistência em `localStorage` foi rejeitada por padrão. |
| Volume alto | Desempenho | Limite de 5 MB; o custo é linear por regra, mas entradas muito grandes aumentam a latência. |

---

## 4. Status do roadmap

| Item | Status |
| :--- | :--- |
| **Etapa 1 — Produto e núcleo compartilhado** | Concluída nesta rodada: facade `Pipeline.run`, risco estruturado, cenários de exemplo, acessibilidade (`aria-live`), CI e capturas reproduzíveis. |
| **S1 — Fortalecimento do núcleo** | Concluído: 64 testes, casos adversariais, defesa de sobreposição, validador independente (checksums próprios) e `LEAK_PROCESSO`. |
| **S2 — Detecção contextual brasileira** | Parcial: endereço, processo CNJ, matrícula/conselhos, nomes em caixa baixa. Falta NER e quase-identificadores. |
| **S3 — Processamento de documentos** | Não iniciado: PDF/DOCX/CSV/JSON estruturado. |
| **S4 — NER local** | Ponto de extensão existe (`registerNerProvider`), modelo não integrado. |
| **S5 — Auditoria de segurança** | Parcial: revisão de código, CSP e testes de vazamento do validador. Falta revisão independente externa. |
| **Segunda interface — extensão MV3** | Esqueleto funcional: núcleo vendorizado, painel em Shadow DOM fechado, sem rede/storage. Falta teste em páginas reais e empacotamento. |

---

## 5. Recomendações para a próxima rodada

1. **S3**: parser de JSON/CSV que preserve estrutura e anonimize apenas valores; extração de texto de PDF/DOCX sem dependências externas é o maior esforço.
2. **S4**: avaliar modelo NER leve executável localmente (WASM/ONNX) mantendo a política offline e o fail-closed.
3. **Validador**: ampliar checagens independentes para padrões de endereço e telefone, hoje dependentes do Detector; manter a reimplementação de checksums como requisito de independência.
4. **Testes**: casos com homóglifos de letras (documentando o limite), *fuzzing* de findings malformados e testes do pipeline com entradas extremas.
5. **Extensão**: testar a captura em ChatGPT/Claude/Gemini reais, documentar seletores frágeis e avaliar um botão de "copiar e substituir" com confirmação explícita, sem manipular o estado do React silenciosamente.
6. **Publicação**: decidir se o limite de 5 MB e a CSP `'unsafe-inline'` para estilos permanecem (a CSP atual permite estilos inline por causa do CSS embutido na página).
