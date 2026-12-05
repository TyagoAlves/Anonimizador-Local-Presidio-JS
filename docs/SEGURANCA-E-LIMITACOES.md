# Segurança, Limitações Conhecidas e Riscos Residuais

Este documento descreve as garantias implementadas e, principalmente, os **limites técnicos e riscos residuais** do Anonimizador Local (Presidio-JS).

## 1. Diferença entre Anonimização, Mascaramento e Pseudonimização

| Categoria | Modos na ferramenta | Comportamento | Observação de segurança |
| :--- | :--- | :--- | :--- |
| **Anonimização irreversível** | `tag` (`<CPF>`), `redact` (`[REMOVIDO]`) | Remove o valor original sem manter mapa de reversão. | Padrão da ferramenta. Não permite recuperar o original a partir da saída. |
| **Mascaramento parcial** | `mask` (`***.***.***-25`, `m***@empresa.com`) | Preserva parte dos caracteres para legibilidade. | **Não é anonimização completa**; pode facilitar reidentificação por correlação. |
| **Pseudonimização determinística** | `hmac` (HMAC-SHA-256 completo, 64 hex) | Substitui por `<TIPO:digest_64_hex>` usando chave aleatória (`extractable=false`) mantida apenas em memória. | **Chave por sessão:** não preserva consistência dos pseudônimos entre sessões diferentes. A chave nunca é salva nem exportada. |
| **Pseudonimização numerada** | `tag_num` (`<CPF_1>`) | Numera ocorrências iguais na mesma execução. | **Reversão desabilitada por padrão.** Só cria mapa volátil em memória se o usuário marcar explicitamente a autorização na interface. |

## 2. Riscos da Pseudonimização Reversível

- Enquanto o mapa de reversão estiver ativo em memória (somente mediante opt-in explícito), a reidentificação é possível localmente.
- A ferramenta limpa o mapa automaticamente ao editar o texto, trocar o modo, clicar em **Limpar** / **Limpar sessão** ou sair da página (`pagehide`), e nunca grava o mapa em `localStorage`, arquivos ou logs.
- Ao clicar em **Reverter**, a ferramenta bloqueia novamente os botões **Copiar** e **Baixar** para evitar envio acidental do texto original.

## 3. Política Fail-Closed (Falha Segura)

- Se `window.crypto.subtle` não estiver disponível ou falhar ao gerar/assinar com HMAC-SHA-256, **não existe fallback fraco**: a operação é interrompida com erro seguro e a saída é bloqueada.
- O **Validador de Saída** (`js/output-validator.js`) reanalisa o texto produzido pelo Anonimizador com o Detector e com verificações independentes de emergência (chaves privadas, tokens/API keys, CPFs/CNPJs formatados ou numéricos válidos, cartões Luhn, processos CNJ, e-mails e e-mails ofuscados, CEP, IPv4 e telefones formatados).
- Os checksums de CPF, CNPJ e Luhn usados pelo Validador são **reimplementados no próprio validador**, sem chamar funções do Detector. Assim, um bug de regex/regra no Detector não se reproduz automaticamente na validação de saída. Um teste zera `PresidioLocal.Detector` e confirma que as checagens continuam detectando documentos válidos.
- Qualquer erro no pipeline ou suspeita crítica não resolvida limpa o campo de saída e desabilita **Copiar**, **Baixar** e **Reverter** (tanto na UI quanto nos handlers).
- A comparação de valores residuais respeita limites de palavra, para não bloquear a saída quando o valor sensível é apenas substring de uma palavra comum (ex.: "Ana" dentro de "Análise").
- Uma palavra-chave de contexto ("senha", "chave privada") deixa de gerar suspeita crítica quando há uma entidade de alta sensibilidade já anonimizada próxima na mesma linha — caso contrário, o fail-closed bloquearia até textos corretamente protegidos.

## 4. Extensão de navegador (protótipo)

A pasta `extension/` contém um esqueleto MV3 que reutiliza o **mesmo núcleo** da aplicação web, copiado para `extension/vendor/` e verificado no CI por `tools/sync_extension_core.py --check`.

- **Sem rede:** a extensão não tem permissões, não usa `fetch`, `chrome.storage`, `localStorage` nem telemetria. O mapa de tokens e o texto vivem apenas em memória.
- **Sem alterar o site:** o painel não modifica o campo da página hospedeira. O usuário revisa e copia a saída validada para colar no serviço de IA.
- **Shadow DOM fechado:** isola o CSS e os eventos da interface, mas **não é uma fronteira de segurança**. O campo de texto pertence ao site, que pode ler o que o usuário digitar nele. A proteção efetiva é não digitar o dado sensível no site e usar a saída validada.
- **Captura frágil:** a seleção do maior campo visível depende do DOM de cada serviço e pode quebrar com mudanças de layout. O texto colado continua funcionando como alternativa.

## 5. Evasão por normalização e caracteres invisíveis

O Detector monta uma **visão normalizada** do texto antes de aplicar as regras:

- remove caracteres invisíveis (`U+00AD`, `U+200B`–`U+200D`, `U+2060`, `U+FEFF`);
- converte dígitos de largura total (`５２９`) e arábico-índicos (`٥٢٩`) para ASCII;
- aplica `NFKC` por caractere, preservando um mapa de índices para o texto original.

Isso cobre evasões simples como `529<b>.<zero-width>982.247-25` sem deslocar as posições de substituição. **Limite conhecido:** homóglifos de *letras* (cirílico/grego visualmente idênticos ao latino) não são transliterados; um nome escrito com `а` cirílico pode escapar do léxico. Também não há correção de erros de digitação.

## 6. Endereço e número de processo

- **`ENDERECO`** exige um logradouro reconhecido (`Rua`, `Av.`, `Alameda`, `Rodovia`, `Estrada`, `Largo`, `Viela`, `Servidão`, `Travessa`, `Praça`) seguido de texto contendo **número**. O trecho consome o restante da linha até o fim da frase (`. ` seguido de maiúscula) e recebe score **0.995**, acima de CPF/telefone. O objetivo é que PII contida no endereço (CPF, telefone, nome) **não seja substituída em separado**, deixando o logradouro parcialmente exposto. Logradouro sem número não é marcado.
- **`PROCESSO`** valida o formato CNJ (`NNNNNNN-DD.AAAA.J.TR.OOOO`) com ano entre 1900–2099, segmento 1–9 e tribunal 0–27. Números fora desse padrão não são classificados.

## 7. Limitações Conhecidas e Riscos Residuais

1. **Detecção de nomes sem NER neural:** o Detector usa rótulos, léxico curado de nomes brasileiros e heurísticas contextuais em PT-BR. Nomes incomuns, estrangeiros, apelidos, sobrenomes isolados fora de contexto ou erros de digitação **podem não ser detectados (falsos negativos)**. Nomes em caixa baixa só são marcados após gatilho forte ("conversei com", "falei com", "prezado" etc.) e com confiança menor.
2. **Dados indiretos / quase-identificadores:** combinações de cargo, cidade, data específica, matrícula interna, número de processo judicial ou contexto narrativo podem identificar uma pessoa mesmo sem CPF ou nome explícito.
3. **Documentos com checksum inválido:** CPF/CNPJ formatados que **não passam no checksum** não são classificados como documento válido (para evitar falsos positivos), mas o Detector os sinaliza como suspeita e o Validador **bloqueia a saída** por conter documento formatado remanescente. Isso é intencional: o texto fica retido para revisão humana, em vez de ser liberado com um número potencialmente identificador.
4. **Ausência de detecção não é prova de anonimização:** a aprovação do Validador de Saída significa apenas que os filtros implementados não encontraram vazamentos residuais — **nunca** prova matemática de 0% de PII.
5. **Inconsistência de pseudônimos HMAC entre sessões:** como a chave HMAC-SHA-256 é gerada aleatoriamente em memória a cada sessão, o mesmo CPF gerará digests diferentes se a aba for recarregada. Quando um provedor criptográfico explícito é injetado (uso programático/testes), a chave é reutilizada para o mesmo provedor durante a sessão.
6. **Contexto do navegador:** embora nenhum dado seja transmitido pela aplicação, a segurança do ambiente depende do navegador e do sistema operacional (extensões de terceiros ou malware na máquina podem ler o DOM). O uso de `file://` reduz a superfície de rede, mas não elimina esse risco.
7. **Estrutura de arquivos não é preservada semanticamente:** a ferramenta trata o conteúdo como texto puro. JSON/CSV continuam sintaticamente legíveis apenas enquanto a substituição não quebrar aspas/escapes do formato. Não há parser dedicado a PDF/DOCX nem garantia de preservação de estrutura — isso pertence ao roadmap (S3).
8. **Mascaramento parcial:** os modos `mask` preservam finais de documentos/domínios por decisão de usabilidade. O RiskAnalyzer emite `PARTIAL_MASKING_RESIDUAL` e o Validador aprova com ressalva, mas **não é anonimização completa**.
9. **Termos personalizados são efêmeros:** os termos extras digitados na interface não são salvos em `localStorage`, cookie ou arquivo; vivem apenas na sessão e são limpos ao sair. Isso evita persistência acidental de PII, mas o usuário precisa redigitá-los em cada sessão.
10. **Extensão de navegador:** o Shadow DOM fechado não impede que a página hospedeira leia o texto digitado diretamente nela. A extensão reduz o risco ao liberar apenas a saída validada para cópia, mas não é uma fronteira de segurança contra o site.

> **Conclusão:** esta ferramenta atua como **camada auxiliar de redução de risco**, mas **não deve ser considerada pronta para produção sem validação humana adicional** (e, para cenários críticos em texto livre, integração futura com um modelo NER local).
