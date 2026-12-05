# Anonimizador Local — Presidio-JS

**Detecção, análise de risco e anonimização de dados sensíveis diretamente no navegador.**

Uma ferramenta independente, desenvolvida em JavaScript puro, para identificar e transformar informações pessoais (PII) e credenciais localmente, sem backend, dependências externas ou transmissão de dados para servidores.

[![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?logo=javascript&logoColor=black)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![Privacy](https://img.shields.io/badge/Privacy-Offline-2ea44f)](#segurança-e-privacidade)
[![Testes](https://github.com/TyagoAlves/Anonimizador-Local-Presidio-JS/actions/workflows/tests.yml/badge.svg)](https://github.com/TyagoAlves/Anonimizador-Local-Presidio-JS/actions/workflows/tests.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

> **Independência:** projeto independente, com implementação própria em JavaScript, inspirado conceitualmente na arquitetura Analyzer + Anonymizer do [Microsoft Presidio](https://presidio.dataprivacystack.org/). Não é uma versão oficial nem possui vínculo com a Microsoft ou com a Data Privacy Stack.

> **Limitações:** a ferramenta não garante anonimização total nem detecção universal de informações pessoais em texto livre. Sua implementação utiliza validadores matemáticos, regras, léxico e heurísticas em português brasileiro, sem modelo NER neural. É uma camada auxiliar de redução de risco. Revise sempre o resultado antes de compartilhar conteúdo com serviços externos de IA. Consulte [Segurança e Limitações](docs/SEGURANCA-E-LIMITACOES.md).

---

## Visão geral

O Anonimizador Local foi desenvolvido para reduzir a exposição de informações sensíveis antes do compartilhamento de textos com ferramentas externas, especialmente modelos de inteligência artificial.

O processamento acontece localmente no navegador. A aplicação não depende de backend e não utiliza serviços externos para analisar o conteúdo.

### Principais recursos

- **Processamento offline:** execução local, sem transmissão externa de dados.
- **Detecção de PII:** identificação de documentos, contatos, endereços, dados pessoais e credenciais.
- **Validação matemática:** verificações por checksum para CPF, CNPJ e cartões.
- **Normalização defensiva:** tratamento de caracteres invisíveis, homóglifos numéricos e Unicode NFKC.
- **Análise de risco:** avaliação de confiança e identificação de possíveis informações não classificadas.
- **Múltiplas estratégias:** anonimização, mascaramento e pseudonimização.
- **Validação independente:** checksums de CPF/CNPJ/Luhn reimplementados no validador, além da revarredura da saída antes de liberá-la.
- **Falha segura:** operações críticas são bloqueadas quando os mecanismos necessários não estão disponíveis.
- **Núcleo reutilizável:** o pipeline pode ser consumido pela interface web, pelos testes e por uma extensão de navegador.

## Demonstração

**Aplicação ao vivo:** [tyagoalves.github.io/Anonimizador-Local-Presidio-JS](https://tyagoalves.github.io/Anonimizador-Local-Presidio-JS/)

Interface principal, com texto de exemplo processado:

![Interface principal do Anonimizador Local, tema escuro](docs/images/interface-principal.png)

Análise de risco, validação da saída e tabela de detecções:

![Análise de risco e detecções](docs/images/analise-de-risco.png)

Tema claro:

![Interface no tema claro](docs/images/tema-claro.png)

> As capturas usam apenas dados fictícios e foram geradas da aplicação real.

## Exemplo de funcionamento

**Texto original:**

```text
Olá, meu nome é Maria Silva.
Meu CPF é 123.456.789-09.
Meu e-mail é maria@example.com.
```

**Saída ilustrativa:**

```text
Olá, meu nome é <PESSOA>.
Meu CPF é <CPF>.
Meu e-mail é <EMAIL>.
```

O resultado efetivo depende das entidades detectadas, das regras aplicadas e do modo de transformação selecionado.

## Arquitetura

A aplicação utiliza quatro componentes independentes, orquestrados por um pipeline sem dependência de DOM:

```mermaid
flowchart TD
    A["Texto de entrada"] --> P["pipeline.js"]
    P --> B["detector.js"]
    B --> C["risk-analyzer.js"]
    C --> D["anonymizer.js"]
    D --> E["crypto.js"]
    E --> F["output-validator.js"]
    F --> G{"Saída aprovada?"}
    G -->|Sim| H["Resultado anonimizado"]
    G -->|Não| I["Bloqueio fail-closed"]
```

### Componentes

| Componente | Arquivo | Responsabilidade |
|---|---|---|
| Pipeline | `js/pipeline.js` | Orquestra as etapas e converte falhas internas em bloqueio fail-closed. |
| Detector | `js/detector.js` | Identificação de entidades sensíveis e normalização defensiva. |
| Analisador de Risco | `js/risk-analyzer.js` | Avaliação de confiança e suspeitas não classificadas. |
| Anonimizador | `js/anonymizer.js` | Aplicação das estratégias de transformação. |
| Validador de Saída | `js/output-validator.js` | Revarredura independente, checksums próprios e bloqueio de saídas inseguras. |

Componentes auxiliares:

- `js/crypto.js`: implementação de HMAC-SHA-256 usando Web Crypto API.
- `js/app.js`: controle da interface e apresentação dos resultados.
- `index.html`: interface web, incluindo modos claro e escuro.

### API do núcleo

O pipeline é exposto sem depender do DOM:

```javascript
const resultado = await PresidioLocal.Pipeline.run(texto, {
  mode: "tag",
  enabledEntities: new Set(["CPF", "EMAIL"]),
  customTerms: "ProjetoX"
});

resultado.approved;      // true somente se a validação liberar a saída
resultado.anonymized;    // null quando a saída é bloqueada
resultado.risk;          // nível, contagens, avisos e suspeitas
resultado.validation;    // status e motivos de bloqueio
```

Falhas internas não lançam exceção: viram `resultado.error` e a validação bloqueia a saída. A única exceção prevista é `TypeError` para entrada que não seja string, indicando erro de programação do chamador.


### Normalização defensiva

Antes da detecção, o texto passa por uma representação normalizada que:

- Remove caracteres invisíveis, como zero-width, soft hyphen e BOM.
- Converte homóglifos numéricos, incluindo caracteres de largura total e arábico-índicos.
- Aplica normalização Unicode NFKC.
- Preserva o mapeamento para os índices do texto original.

Essa abordagem ajuda a identificar tentativas simples de evasão sem perder a correspondência entre os trechos detectados e suas posições originais.

## Entidades detectadas

| Entidade | Cobertura e validação |
|---|---|
| `CPF` | Formatos variados, caracteres invisíveis e checksum obrigatório. |
| `CNPJ` | Formatos variados e checksum obrigatório. |
| `CARTAO` | 13–19 dígitos, com validação Luhn obrigatória. |
| `DOCUMENTO` | RG, CNH, PIS/PASEP/NIT, passaporte, matrícula, OAB, CRM, CREA e outros, mediante contexto. |
| `PROCESSO` | Número único CNJ, com validação de ano, segmento e tribunal. |
| `ENDERECO` | Logradouro e restante da linha contendo número. |
| `CEP` | Formato `NNNNN-NNN`. |
| `EMAIL` | Formato convencional e formas ofuscadas, como `[arroba]`. |
| `TELEFONE` | Formatos brasileiros e internacionais. |
| `PESSOA` | Léxico curado PT-BR e gatilhos contextuais. |
| `IP` | Endereços IPv4 e IPv6 válidos. |
| `PLACA` | Padrões Mercosul e antigo. |
| `CREDENCIAL` | Tokens, Bearer, senhas, API keys e chaves privadas PEM. |
| `DATA_NASC` | Datas válidas associadas a contexto de nascimento. |
| `CUSTOM` | Termos definidos pelo usuário, tratados como texto literal. |

A detecção de pessoas utiliza léxico e heurísticas contextuais. Não equivale a reconhecimento universal de nomes próprios e não substitui um modelo NER.

## Modos de transformação

| Modo | Estratégia | Comportamento |
|---|---|---|
| `tag` / `redact` | Anonimização | Substitui entidades por marcadores ou `[REMOVIDO]`. |
| `mask` | Mascaramento | Preserva parte dos caracteres, como `***.***.***-25`. |
| `hmac` | Pseudonimização | Gera identificadores HMAC-SHA-256 de 64 caracteres hexadecimais. |
| `tag_num` | Pseudonimização numerada | Produz marcadores como `<CPF_1>` e `<PESSOA_1>`. |

### Considerações importantes

- **Anonimização:** substitui os dados identificados sem manter um mapa de reversão.
- **Mascaramento:** oculta parte da informação, mas ainda pode permitir identificação.
- **HMAC:** utiliza chave gerada em memória, não exportável (`extractable: false`), por sessão. A consistência não é preservada entre sessões.
- **Pseudonimização numerada:** a reversão é desabilitada por padrão e depende de autorização explícita na sessão. O mapa é limpo ao sair ou limpar os dados.

O modo HMAC não utiliza fallback criptográfico mais fraco. Se a Web Crypto API estiver indisponível, a operação falha de forma segura.

## Segurança e privacidade

A aplicação foi projetada para processar conteúdo localmente e reduzir a exposição de informações sensíveis.

### Medidas implementadas

- Content Security Policy restritiva declarada via `<meta>`.
- `connect-src 'none'`, bloqueando conexões de rede iniciadas pelo conteúdo da página conforme a política aplicada.
- `object-src 'none'` e `form-action 'none'`.
- Política `no-referrer`.
- Scripts e estilos locais.
- Ausência de dependências externas, CDNs, fontes remotas e analytics.
- Limite de 5 MB para arquivos de entrada.
- Tratamento de erros de leitura sem processar conteúdo parcial.
- Validação independente da saída.
- Bloqueio de operações críticas em caso de falha.

### O que a ferramenta não garante

- Detecção de todas as informações pessoais em qualquer contexto.
- Identificação universal de nomes próprios.
- Anonimização irreversível de todo conteúdo.
- Proteção contra comprometimento do navegador ou do dispositivo.
- Ausência de todos os riscos de reidentificação.

A segurança depende também do ambiente de execução, da revisão humana e do contexto em que os dados serão utilizados.

Leia a documentação completa: [`docs/SEGURANCA-E-LIMITACOES.md`](docs/SEGURANCA-E-LIMITACOES.md).

## Instalação e utilização

### Requisitos

- Navegador moderno, como Microsoft Edge ou Google Chrome.
- Nenhuma instalação de dependências JavaScript.
- Python 3 apenas para utilizar o runner automatizado de testes.

### Executar localmente

Clone o repositório:

```bash
git clone https://github.com/TyagoAlves/Anonimizador-Local-Presidio-JS.git

cd Anonimizador-Local-Presidio-JS
```

Abra `index.html` diretamente no navegador ou utilize um servidor HTTP local:

```bash
python -m http.server 8000
```

Acesse:

```text
http://localhost:8000
```

### Processar um arquivo

A interface permite carregar arquivos de até 5 MB nos formatos:

- `.txt`
- `.csv`
- `.json`
- `.log`
- `.md`

Após o processamento, revise a análise de risco e a saída validada antes de copiar ou baixar o resultado.

### Observação sobre Web Crypto API

O modo HMAC-SHA-256 depende de `window.crypto.subtle`. Alguns navegadores exigem contexto seguro, como HTTPS ou localhost. Quando o recurso não estiver disponível, a operação é bloqueada por meio do mecanismo fail-closed.

## Extensão de navegador

A pasta [`extension/`](extension/README.md) contém uma extensão MV3 que reutiliza exatamente o mesmo núcleo da aplicação web, copiado para `extension/vendor/` e verificado pelo CI. Ela intercepta o envio em ChatGPT, Claude e Gemini, executa o pipeline localmente e só substitui o campo após a validação fail-closed e a autorização explícita do usuário.

- Sem rede, sem telemetria e sem backend.
- `chrome.storage.local` guarda apenas preferências não sensíveis (`enabled`, `mode`, `allowReversal`, `sites`, `entities`).
- Prompt, resposta, termos extras e mapa de reidentificação nunca são persistidos.
- A reidentificação é manual, somente no modo de tags numeradas autorizado, e aparece apenas no painel.
- O Shadow DOM fechado isola a interface da extensão, mas **não é uma fronteira de segurança** contra a página. O site ainda pode ler o texto digitado no campo antes da substituição.
- A detecção é heurística e não garante 0% de PII.

Leia [`docs/EXTENSION-ARCHITECTURE.md`](docs/EXTENSION-ARCHITECTURE.md) e [`docs/EXTENSION-SECURITY.md`](docs/EXTENSION-SECURITY.md).

## Testes

O projeto possui uma suíte declarada de **64 testes**, incluindo cenários positivos, negativos, adversariais, de falha segura, do contrato público do pipeline e da independência dos checksums do validador.

### Executar no navegador

Abra:

```text
tests/tests.html
```

### Executar pelo terminal

```bash
python tests/run_tests.py
```

O runner:

- Localiza automaticamente Edge, Chrome ou Chromium.
- Permite indicar um navegador específico por meio de `ANON_BROWSER`.
- Inicializa um servidor HTTP local.
- Seleciona uma porta CDP disponível.
- Executa os testes automatizados.

**Importante:** uma aprovação de 64/64 testes valida somente os cenários cobertos pela suíte. Não comprova detecção universal de dados pessoais nem segurança absoluta.

### Testes da extensão

```bash
python tests/extension/run_adapter_tests.py
python tests/extension/run_page_tests.py
python tools/validate_extension.py
python tools/sync_extension_core.py --check
python tools/make_extension_icons.py --check
```

A suíte da extensão cobre settings, guarda de envio, sessão/reidentificação e os três adaptadores com fixtures DOM locais (28 cenários). O runner de páginas carrega a extensão descompactada no Chrome headless e valida o service worker, o popup e as opções reais (9 cenários). Nenhum dos testes substitui a validação manual nos sites reais.

### Integração contínua

O workflow [`.github/workflows/tests.yml`](.github/workflows/tests.yml) executa a suíte a cada push em `main` e na branch de desenvolvimento da extensão, além de pull requests, usando Chrome headless em Ubuntu. O processo é o mesmo do comando local, sem serviços externos além da instalação do navegador. O mesmo workflow verifica a sincronização do núcleo vendorizado, os ícones, a validação estática do manifest, os testes de adaptadores e os testes das páginas reais da extensão.

## Estrutura do projeto

```text
.
├── index.html
├── js/
│   ├── crypto.js
│   ├── detector.js
│   ├── risk-analyzer.js
│   ├── anonymizer.js
│   ├── output-validator.js
│   ├── pipeline.js
│   └── app.js
├── extension/
│   ├── manifest.json
│   ├── background/
│   ├── shared/
│   ├── content/
│   │   └── adapters/        # ChatGPT, Claude e Gemini
│   ├── popup/
│   ├── options/
│   ├── icons/               # PNGs reproduzíveis
│   └── vendor/              # cópias geradas de js/*.js
├── tools/
│   ├── sync_extension_core.py
│   ├── validate_extension.py
│   ├── make_extension_icons.py
│   └── capture_screenshots.py
├── tests/
│   ├── suite.js
│   ├── tests.html
│   ├── run_tests.py
│   └── extension/
│       ├── adapters.html
│       ├── run_adapter_tests.py
│       └── run_page_tests.py
├── docs/
│   ├── SEGURANCA-E-LIMITACOES.md
│   ├── REVISAO-TECNICA.md
│   ├── EXTENSION-ARCHITECTURE.md
│   ├── EXTENSION-SECURITY.md
│   └── images/
├── .github/
│   └── workflows/
│       └── tests.yml
├── .gitignore
└── LICENSE
```

## Contribuição

Contribuições são bem-vindas, especialmente em:

- Novos casos de teste para falsos positivos e falsos negativos.
- Melhorias nos validadores e regras para português brasileiro.
- Cobertura de caracteres Unicode e tentativas de evasão.
- Melhorias na análise de risco.
- Integração futura com provedores NER locais.

O projeto também disponibiliza o ponto de extensão:

```javascript
PresidioLocal.Detector.registerNerProvider
```

### Como contribuir

1. Faça um fork do repositório.
2. Crie uma branch para sua alteração.
3. Adicione testes positivos e negativos em `tests/suite.js`.
4. Execute a suíte no navegador ou pelo terminal.
5. Garanta que não existam falhas nos testes.
6. Abra um Pull Request descrevendo a alteração e seus riscos residuais.

## Licença

Distribuído sob a licença MIT. Consulte o arquivo [`LICENSE`](LICENSE) para mais detalhes.
