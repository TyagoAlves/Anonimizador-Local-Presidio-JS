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
│   ├── detector.js                 # Componente 1: Detector (CPF, CNPJ, Luhn, PT-BR, credenciais, gancho NER)
│   ├── risk-analyzer.js            # Componente 2: Analisador de Risco (confiança e suspeitas não classificadas)
│   ├── anonymizer.js               # Componente 3: Anonimizador (Anonimização, Mascaramento e Pseudonimização)
│   ├── output-validator.js         # Componente 4: Validador de Saída (revarredura independente e fail-closed)
│   └── app.js                      # Controlador de interface
├── tests/
│   ├── suite.js                    # Suíte com 25 testes automatizados (positivos, negativos e fail-closed)
│   ├── tests.html                  # Runner visual direto no navegador
│   └── run_tests.py                # Runner CLI usando Edge headless + servidor local
├── docs/
│   └── SEGURANCA-E-LIMITACOES.md   # Limitações conhecidas, riscos da reversão e riscos residuais
├── .gitignore
└── LICENSE                         # Licença MIT
```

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
3. Cole o texto ou carregue um arquivo (`.txt`, `.csv`, `.json`, `.log`, `.md`).
4. Revise a **Análise de Risco** e a **Saída validada** antes de copiar ou baixar.

## Testes automatizados

- **No navegador:** abra [`tests/tests.html`](tests/tests.html).
- **Via terminal (Windows + Python 3 + Microsoft Edge):**
  ```bash
  python tests/run_tests.py
  ```
- **Nota:** aprovação de 100% dos testes (`25/25`) valida os cenários cobertos pela suíte, mas **não prova** detecção universal de todos os dados pessoais em texto livre.

## Contribuição

Contribuições são bem-vindas (especialmente novos casos de teste de falsos positivos/negativos em português brasileiro, melhorias de validação e integração futura com provedores NER locais via `PresidioLocal.Detector.registerNerProvider`).

1. Faça um fork e crie uma branch para sua alteração.
2. Adicione testes em `tests/suite.js` cobrindo casos positivos e negativos.
3. Execute `tests/tests.html` ou `python tests/run_tests.py` e garanta `0 FAIL`.
4. Abra um Pull Request descrevendo o cenário e eventuais riscos residuais.

## Licença

Distribuído sob a licença **MIT**. Veja [LICENSE](LICENSE) para mais detalhes.
