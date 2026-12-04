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
- O **Validador de Saída** (`js/output-validator.js`) reanalisa o texto produzido pelo Anonimizador com o Detector e com verificações independentes de emergência (chaves privadas, tokens/API keys, CPFs/CNPJs formatados ou numéricos válidos e cartões Luhn).
- Qualquer erro no pipeline ou suspeita crítica não resolvida limpa o campo de saída e desabilita **Copiar**, **Baixar** e **Reverter** (tanto na UI quanto nos handlers).

## 4. Limitações Conhecidas e Riscos Residuais

1. **Detecção de nomes sem NER neural:** o Detector usa rótulos, léxico curado de nomes brasileiros e heurísticas contextuais em PT-BR. Nomes incomuns, estrangeiros, apelidos, sobrenomes isolados fora de contexto ou erros de digitação/caixa baixa (*"conversei com maria"*) **podem não ser detectados (falsos negativos)**.
2. **Dados indiretos / quase-identificadores:** combinações de cargo, cidade, data específica, matrícula interna, número de processo judicial ou contexto narrativo podem identificar uma pessoa mesmo sem CPF ou nome explícito.
3. **Ausência de detecção não é prova de anonimização:** a aprovação do Validador de Saída significa apenas que os filtros implementados não encontraram vazamentos residuais — **nunca** prova matemática de 0% de PII.
4. **Inconsistência de pseudônimos HMAC entre sessões:** como a chave HMAC-SHA-256 é gerada aleatoriamente em memória a cada sessão, o mesmo CPF gerará digests diferentes se a aba for recarregada.
5. **Contexto do navegador:** embora nenhum dado seja transmitido pela aplicação, a segurança do ambiente depende do navegador e do sistema operacional (extensões de terceiros ou malware na máquina podem ler o DOM).

> **Conclusão:** esta ferramenta atua como **camada auxiliar de redução de risco**, mas **não deve ser considerada pronta para produção sem validação humana adicional** (e, para cenários críticos em texto livre, integração futura com um modelo NER local).
