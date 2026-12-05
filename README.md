# Anonimizador Local (Presidio-JS)

Mecanismo web **100% JavaScript puro e offline** de detecção, transformação e validação de dados sensíveis (PII e credenciais) diretamente no navegador — sem instalação, sem backend e sem transmissão externa de dados.

> **Aviso de independência:** este é um **projeto independente com implementação própria em JavaScript**, inspirado conceitualmente na arquitetura (`Analyzer` + `Anonymizer`) do [Presidio](https://presidio.dataprivacystack.org/). **Não é uma versão oficial** nem possui vínculo com a Microsoft ou com a Data Privacy Stack.

> **Aviso de limitações:** esta ferramenta **não garante anonimização total** nem 100% de detecção de informações pessoais em texto livre. Ela atua como uma **camada auxiliar de redução de risco** baseada em validadores matemáticos, regras e léxico/heurísticas em português brasileiro (sem modelo NER neural). **Revise sempre o conteúdo antes de enviar para modelos externos de IA.** Leia [docs/SEGURANCA-E-LIMITACOES.md](docs/SEGURANCA-E-LIMITACOES.md) antes de usar.

## Arquitetura em 4 componentes independentes

```text
.
├── index.html                      # Interface web (Modo Claro/Escuro e bloqueio fail-closed)
├── js/
│   ├── crypto.js                   # HMAC-SHA-256 completo (Web Crypto API, chave volátil por sessão, fail-closed)
│   ├── detector.js                 # Componente 1: Detector (CPF, CNPJ, Luhn, PT-BR, endereço, processo, credenciais, gancho NER)
│   ├── risk-analyzer.js            # Componente 2: Analisador de Risco (confiança e suspeitas não classificadas)
│   ├── anonymizer.js               # Componente 3: Anonimizador (Anonimização, Mascaramento e Pseudonimização)
│   ├── output-validator.js         # Componente 4: Validador de Saída (revarredura independente e fail-closed)
│   └── app.js                      # Controlador de interface
├── tests/
│   ├── suite.js                    # Suíte com 54 testes (positivos, negativos, adversariais e fail-closed)
│   ├── tests.html                  # Runner visual direto no navegador
│   └── run_tests.py                # Runner CLI (Edge/Chrome/Chromium headless + servidor local)
├── docs/
│   ├── SEGURANCA-E-LIMITACOES.md   # Limitações conhecidas, riscos da reversão e riscos residuais
│   └── REVISAO-TECNICA.md          # Revisão técnica: achados, correções aplicadas e riscos residuais
├── .gitignore
└── LICENSE                         # Licença MIT
```

## Entidades detectadas

| Entidade | Exemplos / validação |
| :--- | :--- |
| `CPF` | Formato com máscara, com espaços, numérico, largura total e com caracteres invisíveis. **Checksum obrigatório.** |
| `CNPJ` | Formatado, com espaços e numérico. **Checksum obrigatório.** |
| `CARTAO` | 13–19 dígitos com separadores opcionais. **Luhn obrigatório.** |
| `DOCUMENTO` | RG, CNH, PIS/PASEP/NIT, passaporte, **matrícula**, registro, inscrição, OAB, CRM, CREA (exige rótulo de contexto). |
| `PROCESSO` | Número único CNJ (`NNNNNNN-DD.AAAA.J.TR.OOOO`) com ano, segmento e tribunal validados. |
| `ENDERECO` | Logradouro + restante da linha contendo número; consome a frase até o ponto final. |
| `CEP` | `NNNNN-NNN`. |
| `EMAIL` | Formato padrão e forma ofuscada (`maria [arroba] empresa.com`). |
| `TELEFONE` | BR com máscara, com `+55`, celular sem máscara (DDD válido + nono dígito `9`) e internacional. |
| `PESSOA` | Léxico curado PT-BR + gatilhos contextuais; nomes em caixa baixa apenas após gatilho forte e com confiança menor. |
| `IP` | IPv4 e IPv6 válidos. |
| `PLACA` | Mercosul (`ABC1D23`) e antiga (`XYZ-9876`). |
| `CREDENCIAL` | Tokens (`sk-`, `ghp_`, AWS, Google, JWT), Bearer, senha/API key inline e **chave privada PEM**. |
| `DATA_NASC` | Data válida apenas com contexto de nascimento. |
| `CUSTOM` | Termos definidos pelo usuário (tratados como texto literal). |

### Normalização defensiva

Antes da detecção, o texto passa por uma visão normalizada que remove caracteres invisíveis (zero-width, soft hyphen, BOM), converte homóglifos numéricos (largura total e arábico-índico) e aplica NFKC — **preservando o mapeamento para os índices do texto original**. Assim, tentativas simples de evasão continuam sendo detectadas e a substituição ocorre nas posições corretas.

## Modos suportados

| Categoria | Modo | Comportamento | Observação |
| :--- | :--- | :--- | :--- |
| **Anonimização irreversível** *(padrão)* | `tag` / `redact` | Substitui por `<CPF>`, `<EMAIL>`, `<PESSOA>` ou `[REMOVIDO]`. | Sem mapa de reversão. |
| **Mascaramento parcial** | `mask` | Preserva parte dos caracteres (`***.***.***-25`, `m***@empresa.com.br`). | Não é anonimização completa. |
| **Pseudonimização determinística** | `hmac` | **HMAC-SHA-256 completo** (64 hex) via Web Crypto API com chave gerada em memória (`extractable: false`) por sessão. | Sem fallback fraco (fail-closed). Chave por sessão não preserva consistência entre sessões. |
| **Pseudonimização numerada** | `tag_num` | Substitui por `<CPF_1>`, `<PESSOA_1>`. | Reversão **desabilitada por padrão**; exige autorização explícita na sessão e limpa o mapa ao sair/limpar. |

## Instalação e uso

1. Clone ou baixe este repositório:
   ```bash
   git clone https://github.com/TyagoAlves/Anonimizador-Local-Presidio-JS.git
   ```
2. Abra [`index.html`](index.html) diretamente no navegador (Edge ou Chrome) — funciona offline, sem dependências externas.
   - *Nota sobre Web Crypto:* o modo `HMAC-SHA-256` requer `window.crypto.subtle`, que em alguns navegadores exige contexto seguro (`https://` ou `http://localhost`). Caso indisponível, a operação falha de forma segura (**fail-closed**).
3. Cole o texto ou carregue um arquivo (`.txt`, `.csv`, `.json`, `.log`, `.md`) de até **5 MB**.
4. Revise a **Análise de Risco** e a **Saída validada** antes de copiar ou baixar.

## Segurança do navegador

- A página declara uma **Content Security Policy** restritiva via `<meta>`: `default-src 'none'`, apenas scripts/estilos locais, `connect-src 'none'` (nenhuma requisição de rede), `object-src 'none'` e `form-action 'none'`.
- `referrer` é fixado em `no-referrer`.
- Nenhuma dependência externa (CDN, fonte, analytics) é carregada; a aplicação funciona por `file://` ou servidor local.
- O campo de arquivo é limitado a 5 MB e erros de leitura são tratados sem processar conteúdo parcial.

## Testes automatizados

- **No navegador:** abra [`tests/tests.html`](tests/tests.html).
- **Via terminal (Windows, Linux ou macOS):**
  ```bash
  python tests/run_tests.py
  ```
  O runner localiza automaticamente Edge, Chrome ou Chromium (use `ANON_BROWSER` para indicar um executável específico), sobe um servidor HTTP local e escolhe uma porta CDP livre.
- **Nota:** aprovação de 100% dos testes (`54/54`) valida apenas os cenários cobertos pela suíte (incluindo casos adversariais de evasão) e **não prova** detecção universal de todos os dados pessoais em texto livre.

## Contribuição

Contribuições são bem-vindas (especialmente novos casos de teste de falsos positivos/negativos em português brasileiro, melhorias de validação e integração futura com provedores NER locais via `PresidioLocal.Detector.registerNerProvider`).

1. Faça um fork e crie uma branch para sua alteração.
2. Adicione testes em `tests/suite.js` cobrindo casos positivos e negativos.
3. Execute `tests/tests.html` ou `python tests/run_tests.py` e garanta `0 FAIL`.
4. Abra um Pull Request descrevendo o cenário e eventuais riscos residuais.

## Licença

Distribuído sob a licença **MIT**. Veja [LICENSE](LICENSE) para mais detalhes.
