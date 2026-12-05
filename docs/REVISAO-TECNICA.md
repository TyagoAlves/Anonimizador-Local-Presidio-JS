# Revisão Técnica — Achados, Correções e Riscos Residuais

Revisão do código no commit `dd2df37`, com foco em **detecção (falsos negativos/positivos)**, **independência da validação**, **fail-closed** e **superfície do navegador**. Este documento registra o que foi encontrado, o que foi corrigido e o que permanece como risco conhecido.

> A aprovação da suíte (`54/54`) valida apenas os cenários cobertos. Não é prova de detecção universal nem de segurança para produção.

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

**Achado.** As verificações de emergência cobriam documentos, tokens e chave privada, mas não e-mail, CEP, IP e telefone — justamente classes em que o Detector poderia ter falso negativo.

**Correção.** Checagens independentes por regex adicionadas para `EMAIL`, e-mail ofuscado, `CEP`, IPv4 e telefone formatado, com códigos de motivo próprios (`LEAK_*`).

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

---

## 2. Suíte de testes

- De **25** para **54** testes: positivos, negativos, adversariais (evasão por zero-width/largura total), sobreposição, mascaramento, reversão, HMAC (determinismo/rotação/domínio), fail-closed, validador independente e volume.
- Runner `tests/run_tests.py` agora localiza Edge/Chrome/Chromium (ou `ANON_BROWSER`) e escolhe porta CDP livre, em vez de assumir caminho fixo do Edge e porta `9240`.

```bash
python tests/run_tests.py
# TOTAL: 54 | PASS: 54 | FAIL: 0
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
| Volume alto | Desempenho | Limite de 5 MB; o custo é linear por regra, mas entradas muito grandes aumentam a latência. |

---

## 4. Status do roadmap

| Item | Status |
| :--- | :--- |
| **S1 — Fortalecimento do núcleo** | Concluído nesta rodada: 54 testes, casos adversariais, defesa de sobreposição, validador independente. |
| **S2 — Detecção contextual brasileira** | Parcial: endereço, processo CNJ, matrícula/conselhos, nomes em caixa baixa. Falta NER e quase-identificadores. |
| **S3 — Processamento de documentos** | Não iniciado: PDF/DOCX/CSV/JSON estruturado. |
| **S4 — NER local** | Ponto de extensão existe (`registerNerProvider`), modelo não integrado. |
| **S5 — Auditoria de segurança** | Parcial: revisão de código, CSP e testes de vazamento do validador. Falta revisão independente externa. |

---

## 5. Recomendações para a próxima rodada

1. **S3**: parser de JSON/CSV que preserve estrutura e anonimize apenas valores; extração de texto de PDF/DOCX sem dependências externas é o maior esforço.
2. **S4**: avaliar modelo NER leve executável localmente (WASM/ONNX) mantendo a política offline e o fail-closed.
3. **Validador**: ampliar checagens independentes para padrões CNJ e endereço, hoje dependentes do Detector.
4. **Testes**: casos com homóglifos de letras (documentando o limite) e *fuzzing* de findings malformados.
5. **Publicação**: decidir se a 5 MB de upload e a CSP `'unsafe-inline'` para estilos permanecem (a CSP atual permite estilos inline por causa do CSS embutido na página).
