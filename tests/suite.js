/**
 * Suíte de Testes Automatizados — Anonimizador Local (Presidio-JS).
 *
 * Cobre casos positivos, negativos, adversariais (evasão), segurança criptográfica,
 * reversão e política fail-closed. A aprovação da suíte NÃO prova detecção universal:
 * valida apenas os cenários explicitamente cobertos.
 */
(function (root) {
  "use strict";

  const ns = root.PresidioLocal;
  const { Detector, RiskAnalyzer, Anonymizer, OutputValidator, Crypto } = ns;

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || "Asserção falhou");
  }

  function hasEntity(findings, entity, expectedValue) {
    return findings.some(f => f.entity === entity && (expectedValue === undefined || f.value === expectedValue));
  }

  function apenasEntidades(findings) {
    return Array.from(new Set(findings.map(f => f.entity))).sort();
  }

  // Todos os testes de fluxo usam a mesma facade da interface web e da extensão,
  // para que o contrato público do núcleo seja exercitado continuamente.
  async function pipeline(text, options = {}) {
    const res = await ns.Pipeline.run(text, options);
    return {
      findings: res.findings,
      risk: res.risk,
      anon: res.anonymized,
      validation: res.validation,
      approved: res.approved,
      error: res.error,
      mode: res.mode
    };
  }

  function motivoBloqueio(validation) {
    return validation.reasons.map(r => r.code).join(",");
  }

  const tests = [
    // ==================== DOCUMENTOS ====================
    {
      name: "CPF válido (formatado e numérico) deve ser detectado",
      run: () => {
        const f = Detector.detect("CPF 529.982.247-25 e sem máscara 52998224725");
        assert(hasEntity(f, "CPF", "529.982.247-25"), "CPF formatado válido não detectado");
        assert(hasEntity(f, "CPF", "52998224725"), "CPF numérico válido não detectado");
      }
    },
    {
      name: "CPF com espaços, largura total e caracteres invisíveis é detectado e removido",
      run: async () => {
        const variantes = [
          "CPF 529 982 247 25",
          "CPF ５２９.９８２.２４７-２５",
          "CPF 529\u200B.982\u200B.247-25"
        ];
        for (const txt of variantes) {
          const f = Detector.detect(txt);
          assert(hasEntity(f, "CPF"), "CPF evadido não detectado: " + JSON.stringify(txt));
          const res = await Anonymizer.anonymize(txt, f, { mode: "tag" });
          assert(res.text === "CPF <CPF>", "Substituição de CPF evadido falhou: " + res.text);
          assert(!/\d/.test(res.text), "Sobraram dígitos do CPF evadido: " + res.text);
        }
      }
    },
    {
      name: "CPF inválido não deve ser aceito como CPF válido e deve gerar suspeita no RiskAnalyzer",
      run: () => {
        const txt = "CPF inválido: 123.456.789-00 e 111.111.111-11";
        const f = Detector.detect(txt);
        assert(!hasEntity(f, "CPF"), "CPF inválido foi incorretamente classificado como CPF válido");
        const risk = RiskAnalyzer.analyzeRisk(txt, f);
        assert(risk.unverifiedSuspects.some(s => s.type === "DOCUMENTO_INVALIDO_SUSPEITO"), "RiskAnalyzer não sinalizou CPF formatado inválido");
      }
    },
    {
      name: "CPF numérico válido não é reclassificado como telefone",
      run: () => {
        const f = Detector.detect("52998224725");
        assert(hasEntity(f, "CPF"), "CPF numérico não detectado");
        assert(!hasEntity(f, "TELEFONE"), "CPF foi incorretamente classificado como telefone");
      }
    },
    {
      name: "CNPJ válido (formatado, com espaços e numérico) deve ser detectado",
      run: () => {
        const f = Detector.detect("CNPJ 11.222.333/0001-81 e 11 222 333 0001 81 e 11222333000181");
        const valores = f.filter(x => x.entity === "CNPJ").map(x => x.value);
        assert(valores.includes("11.222.333/0001-81"), "CNPJ formatado não detectado");
        assert(valores.includes("11 222 333 0001 81"), "CNPJ com espaços não detectado");
        assert(valores.includes("11222333000181"), "CNPJ numérico não detectado");
      }
    },
    {
      name: "CNPJ inválido não deve ser aceito como CNPJ válido",
      run: () => {
        const f = Detector.detect("CNPJ falso 11.222.333/0001-99");
        assert(!hasEntity(f, "CNPJ"), "CNPJ inválido foi aceito como válido");
      }
    },
    {
      name: "Cartão com Luhn válido detectado (com e sem separador) e Luhn inválido rejeitado",
      run: () => {
        assert(hasEntity(Detector.detect("Cartão: 4532-0151-1283-0366"), "CARTAO", "4532-0151-1283-0366"), "Cartão com hífen não detectado");
        assert(hasEntity(Detector.detect("Cartão: 4532015112830366"), "CARTAO", "4532015112830366"), "Cartão numérico não detectado");
        assert(!hasEntity(Detector.detect("Protocolo: 4532-0151-1283-0367"), "CARTAO"), "Número com Luhn inválido foi aceito como cartão");
      }
    },
    {
      name: "RG, CNH, PIS e matrícula com contexto detectados",
      run: () => {
        const f = Detector.detect("RG: 12.345.678-9 | CNH: 04321987654 | PIS: 120.56789.12-3 | Matrícula: 12345678");
        assert(f.filter(x => x.entity === "DOCUMENTO").length === 4, "RG/CNH/PIS/Matrícula não detectados corretamente");
      }
    },
    {
      name: "Número de processo judicial (CNJ) válido detectado e ano inválido rejeitado",
      run: () => {
        assert(hasEntity(Detector.detect("Processo 0001234-56.2024.8.26.0100 em segredo."), "PROCESSO", "0001234-56.2024.8.26.0100"), "Processo CNJ válido não detectado");
        assert(!hasEntity(Detector.detect("Processo 0001234-56.1800.8.26.0100."), "PROCESSO"), "Processo CNJ com ano inválido foi aceito");
      }
    },
    {
      name: "Data de nascimento válida detectada; data impossível ou sem contexto ignorada",
      run: () => {
        assert(hasEntity(Detector.detect("Data de nascimento: 14/05/1991"), "DATA_NASC", "14/05/1991"), "Data de nascimento válida não detectada");
        assert(hasEntity(Detector.detect("Ela nasceu em 14/05/1991."), "DATA_NASC", "14/05/1991"), "Data após 'nasceu em' não detectada");
        assert(hasEntity(Detector.detect("Ele nascerá em 14/05/1991."), "DATA_NASC") === false, "Data futura sem contexto de nascimento aceita");
        assert(!hasEntity(Detector.detect("Data de nascimento: 31/02/1991"), "DATA_NASC"), "Data impossível aceita");
        assert(!hasEntity(Detector.detect("Prazo de entrega: 14/05/2026"), "DATA_NASC"), "Data comum sem contexto de nascimento marcada como DATA_NASC");
      }
    },
    {
      name: "CEP detectado e sequência fora do padrão ignorada",
      run: () => {
        assert(hasEntity(Detector.detect("Endereço CEP 01310-100"), "CEP", "01310-100"), "CEP não detectado");
        assert(!hasEntity(Detector.detect("Código 1234-567"), "CEP"), "Falso positivo de CEP");
      }
    },

    // ==================== CONTATO E REDE ====================
    {
      name: "E-mail válido detectado, ofuscado detectado e strings incompletas rejeitadas",
      run: () => {
        assert(hasEntity(Detector.detect("Contato: maria.souza+ti@empresa.com.br"), "EMAIL", "maria.souza+ti@empresa.com.br"), "E-mail válido não detectado");
        assert(hasEntity(Detector.detect("Contato: maria [arroba] empresa.com.br"), "EMAIL"), "E-mail ofuscado não detectado");
        assert(!hasEntity(Detector.detect("Incompleto: usuario@ ou @dominio"), "EMAIL"), "Falso positivo de e-mail");
      }
    },
    {
      name: "Telefones BR (formatado, +55, sem máscara) e internacionais detectados; DDD inválido rejeitado",
      run: () => {
        const f = Detector.detect("BR: (11) 98765-4321, +55 21 3333-4444, 11987654321 | Intl: +1 415-555-2671, +351 912 345 678");
        assert(f.filter(x => x.entity === "TELEFONE").length >= 5, "Nem todos os telefones BR/Intl foram detectados");
        assert(!hasEntity(Detector.detect("Pedido 1234-56 sem DDD"), "TELEFONE"), "Falso positivo de telefone em número curto");
        assert(!hasEntity(Detector.detect("Número 09987654321"), "TELEFONE"), "Telefone sem máscara com DDD inválido foi aceito");
      }
    },
    {
      name: "IPv4 e IPv6 válidos detectados; IPv4 fora de faixa rejeitado",
      run: () => {
        const f = Detector.detect("Servidor 192.168.15.42 e IPv6 2001:db8::1 e fe80::1");
        assert(hasEntity(f, "IP", "192.168.15.42"), "IPv4 não detectado");
        assert(hasEntity(f, "IP", "2001:db8::1"), "IPv6 não detectado");
        assert(hasEntity(f, "IP", "fe80::1"), "IPv6 link-local não detectado");
        assert(!hasEntity(Detector.detect("Versão 999.999.1.1"), "IP"), "IPv4 inválido detectado");
      }
    },
    {
      name: "Placas Mercosul e antiga detectadas",
      run: () => {
        const f = Detector.detect("Veículos ABC1D23 e XYZ-9876");
        assert(hasEntity(f, "PLACA", "ABC1D23"), "Placa Mercosul não detectada");
        assert(hasEntity(f, "PLACA", "XYZ-9876"), "Placa antiga não detectada");
      }
    },
    {
      name: "Tokens de API, JWT, Bearer e senha inline detectados",
      run: () => {
        const f = Detector.detect("Chave sk-live1234567890abcdef | Bearer abcdefghijklmnop1234 | senha=MinhaSenhaSegura1 | eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop");
        assert(f.filter(x => x.entity === "CREDENCIAL").length >= 4, "Credenciais/tokens não detectados");
        const comQualificador = Detector.detect("API_KEY: sk_test_exemplo000000000000\nSenha temporária: Exemplo@2026\nToken: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
        assert(hasEntity(comQualificador, "CREDENCIAL", "sk_test_exemplo000000000000"), "API key com prefixo sk_test_ não detectada");
        assert(hasEntity(comQualificador, "CREDENCIAL", "Exemplo@2026"), "Senha com qualificador não detectada");
        assert(comQualificador.filter(x => x.entity === "CREDENCIAL").length >= 3, "Token Bearer não detectado junto dos demais");
      }
    },
    {
      name: "Chave privada PEM é detectada, removida e a saída é liberada",
      run: async () => {
        const txt = "Token:\n-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----";
        const res = await pipeline(txt);
        assert(res.findings.some(f => f.entity === "CREDENCIAL"), "Chave privada não detectada");
        assert(!res.anon.text.includes("PRIVATE KEY"), "Chave privada permaneceu na saída");
        assert(res.validation.approved === true, "Saída com chave removida foi bloqueada: " + motivoBloqueio(res.validation));
      }
    },

    // ==================== ENDEREÇO ====================
    {
      name: "Endereço com número detectado; logradouro sem número não é marcado",
      run: () => {
        const f = Detector.detect("Rua das Flores, 123 - Centro, São Paulo - SP");
        assert(hasEntity(f, "ENDERECO"), "Endereço não detectado");
        const quadra = Detector.detect("- Endereço: SQN 204, Bloco B, Apartamento 305, Asa Norte, Brasília - DF, CEP 70842-020.");
        assert(hasEntity(quadra, "ENDERECO"), "Endereço com quadra/setor não detectado");
        assert(!hasEntity(Detector.detect("Rua das Flores, Centro"), "ENDERECO"), "Logradouro sem número marcado como endereço");
      }
    },
    {
      name: "Endereço prevalece sobre PII contida nele e não deixa logradouro parcial",
      run: async () => {
        const txt = "Rua X, 123, CPF 529.982.247-25, tel (11) 98765-4321";
        const res = await pipeline(txt);
        assert(res.findings.length === 1 && res.findings[0].entity === "ENDERECO", "Endereço não absorveu as entidades internas: " + JSON.stringify(apenasEntidades(res.findings)));
        assert(res.anon.text === "<ENDERECO>", "Saída inesperada: " + res.anon.text);
        assert(res.validation.approved === true, "Saída bloqueada indevidamente: " + motivoBloqueio(res.validation));
      }
    },
    {
      name: "Endereço para no fim da frase sem engolir o restante do texto",
      run: () => {
        const f = Detector.detect("Rua X, 123. Obrigado pela atenção.");
        const end = f.find(x => x.entity === "ENDERECO");
        assert(end && end.value === "Rua X, 123", "Endereço capturou além da frase: " + (end && end.value));
      }
    },

    // ==================== NOMES ====================
    {
      name: "Nomes em linguagem natural PT-BR (Maria, João, Ana e nome composto)",
      run: () => {
        assert(hasEntity(Detector.detect("Conversei com Maria ontem."), "PESSOA", "Maria"), "Falhou em detectar 'Maria' em frase natural");
        assert(hasEntity(Detector.detect("O responsável foi João."), "PESSOA", "João"), "Falhou em detectar 'João' em frase natural");
        assert(hasEntity(Detector.detect("Encaminhar para o departamento de Ana."), "PESSOA", "Ana"), "Falhou em detectar 'Ana' em frase natural");
        assert(hasEntity(Detector.detect("Carlos Rocha enviou o relatório."), "PESSOA", "Carlos Rocha"), "Falhou em detectar nome composto 'Carlos Rocha'");
      }
    },
    {
      name: "Nome em caixa baixa após gatilho forte é detectado; sem gatilho não é marcado",
      run: () => {
        assert(hasEntity(Detector.detect("conversei com maria ontem"), "PESSOA", "maria"), "Nome em caixa baixa não detectado");
        const semGatilho = Detector.detect("segundo relatos, maria saiu cedo");
        assert(!hasEntity(semGatilho, "PESSOA"), "Nome em caixa baixa sem gatilho foi marcado");
        const composto = Detector.detect("falei com maria souza agora");
        assert(hasEntity(composto, "PESSOA", "maria souza"), "Nome composto em caixa baixa não detectado");
      }
    },
    {
      name: "Nome isolado em contexto de identificação pessoal preservando empresa e cidade",
      run: async () => {
        const txt = "Meu nome é Carlos, trabalho na empresa Acme, moro em Brasília e meu CPF é 529.982.247-25.";
        const f = Detector.detect(txt);
        assert(hasEntity(f, "PESSOA", "Carlos"), "Falhou em detectar 'Carlos' em 'Meu nome é Carlos'");
        assert(hasEntity(f, "CPF", "529.982.247-25"), "CPF não detectado");
        assert(!f.some(x => x.value === "Acme" || x.value === "Brasília"), "Empresa ou cidade foram incorretamente marcadas");
        const res = await Anonymizer.anonymize(txt, f, { mode: "tag" });
        assert(res.text === "Meu nome é <PESSOA>, trabalho na empresa Acme, moro em Brasília e meu CPF é <CPF>.", "Saída inesperada: " + res.text);
      }
    },
    {
      name: "Variações de identificação pessoal (titular, me chamo, se chama, será o)",
      run: () => {
        assert(hasEntity(Detector.detect("O titular da conta é a Ana."), "PESSOA", "Ana"), "Falhou em detectar 'Ana' em 'O titular da conta é a Ana'");
        const f2 = Detector.detect("Me chamo Pedro e ele se chama Lucas.");
        assert(hasEntity(f2, "PESSOA", "Pedro"), "Falhou em detectar 'Pedro'");
        assert(hasEntity(f2, "PESSOA", "Lucas"), "Falhou em detectar 'Lucas'");
        assert(hasEntity(Detector.detect("O responsável será o Bruno."), "PESSOA", "Bruno"), "Falhou em detectar 'Bruno'");
      }
    },
    {
      name: "Falsos positivos de nomes: meses, países, sistemas, empresas e cidades homônimas preservados",
      run: () => {
        assert(!hasEntity(Detector.detect("Reunião marcada para Janeiro no Brasil pelo Sistema Interno."), "PESSOA"), "Falso positivo de PESSOA em Janeiro/Brasil/Sistema Interno");
        assert(!hasEntity(Detector.detect("O nome do sistema é Portal e o nome do projeto é Atlas."), "PESSOA"), "Falso positivo de PESSOA em Portal/Atlas");
        assert(!hasEntity(Detector.detect("Moro em Vitória e trabalho na empresa Clara."), "PESSOA"), "Falso positivo de PESSOA em cidade Vitória ou empresa Clara");
        assert(!hasEntity(Detector.detect("Meu nome é importante para o cadastro."), "PESSOA"), "Falso positivo de PESSOA em palavra comum 'importante'");
      }
    },
    {
      name: "Limitação conhecida (falso negativo): nome incomum gera aviso e guaranteesZeroPII=false",
      run: () => {
        const txt = "Conversei com Xyzqwert ontem.";
        const f = Detector.detect(txt);
        const risk = RiskAnalyzer.analyzeRisk(txt, f);
        assert(risk.guaranteesZeroPII === false, "RiskAnalyzer nunca deve garantir 0% PII");
        assert(risk.warnings.some(w => w.code === "NO_DETECTIONS_NOT_PROOF"), "Faltou aviso de que 0 detecções não é prova de segurança");
      }
    },

    // ==================== TERMOS PERSONALIZADOS E SOBREPOSIÇÃO ====================
    {
      name: "Termos personalizados detectados sem sensibilidade a maiúsculas",
      run: () => {
        const f = Detector.detect("O projeto Projetox da EmpresaY está confidencial.", { customTerms: "ProjetoX, EmpresaY" });
        assert(hasEntity(f, "CUSTOM", "Projetox"), "Termo customizado ProjetoX não detectado");
        assert(hasEntity(f, "CUSTOM", "EmpresaY"), "Termo customizado EmpresaY não detectado");
      }
    },
    {
      name: "Termo personalizado com metacaracteres de regex é tratado como texto literal",
      run: () => {
        const f = Detector.detect("valor a+b e a.b aqui", { customTerms: "a+b" });
        assert(hasEntity(f, "CUSTOM", "a+b"), "Termo 'a+b' não detectado literalmente");
        assert(!hasEntity(Detector.detect("valor axb aqui", { customTerms: "a+b" }), "CUSTOM"), "Metacaractere '+' interpretado como regex");
      }
    },
    {
      name: "Termo personalizado curto (<2 caracteres) é ignorado",
      run: () => {
        assert(!hasEntity(Detector.detect("x marca x", { customTerms: "x" }), "CUSTOM"), "Termo curto foi aplicado");
      }
    },
    {
      name: "Sobreposição entre entidades resolvida sem corromper índices",
      run: () => {
        const txt = "E-mail corporativo: maria.souza@empresa.com.br";
        const f = Detector.detect(txt, { customTerms: "maria.souza" });
        for (let i = 1; i < f.length; i++) {
          assert(f[i].start >= f[i - 1].end, "Entidades sobrepostas retornadas pelo Detector");
        }
      }
    },
    {
      name: "Anonimizador aceita findings desordenados/sobrepostos sem corromper o texto",
      run: async () => {
        const findings = [
          { entity: "X", start: 3, end: 5, value: "de", score: 0.9 },
          { entity: "X", start: 1, end: 3, value: "bc", score: 0.9 },
          { entity: "X", start: 0, end: 2, value: "ab", score: 0.9 }
        ];
        const res = await Anonymizer.anonymize("abcdef", findings, { mode: "tag" });
        assert(res.text === "<X>c<X>f", "Substituição defensiva falhou: " + res.text);
        assert(res.findings.length === 2, "Sobreposição não foi descartada: " + res.findings.length);
      }
    },

    // ==================== MODOS DE ANONIMIZAÇÃO ====================
    {
      name: "Modo tag substitui por tipo preservando a estrutura do texto",
      run: async () => {
        const txt = "Início [CPF: 529.982.247-25] meio (tel: (11) 98765-4321) fim.";
        const res = await Anonymizer.anonymize(txt, Detector.detect(txt), { mode: "tag" });
        assert(res.text === "Início [CPF: <CPF>] meio (tel: <TELEFONE>) fim.", "Texto ao redor corrompido: " + res.text);
      }
    },
    {
      name: "Modo redact substitui tudo por [REMOVIDO]",
      run: async () => {
        const txt = "CPF 529.982.247-25 e maria@empresa.com";
        const res = await Anonymizer.anonymize(txt, Detector.detect(txt), { mode: "redact" });
        assert(res.text === "CPF [REMOVIDO] e [REMOVIDO]", "Saída de redact inesperada: " + res.text);
      }
    },
    {
      name: "Modo mask preserva finais/domínio, sinaliza risco e passa na validação",
      run: async () => {
        assert(Anonymizer.maskValue("CPF", "529.982.247-25") === "***.***.***-25", "Máscara de CPF inesperada");
        assert(Anonymizer.maskValue("EMAIL", "maria@empresa.com.br") === "m***@empresa.com.br", "Máscara de e-mail inesperada");
        assert(Anonymizer.maskValue("EMAIL", "maria [arroba] empresa.com.br") === "***@empresa.com.br", "Máscara de e-mail ofuscado inesperada");
        const res = await pipeline("CPF 529.982.247-25 e maria@empresa.com.br", { mode: "mask" });
        assert(res.anon.text.includes("***.***.***-25"), "Máscara de CPF não aplicada");
        assert(res.validation.approved === true, "Validação bloqueou mask mode: " + motivoBloqueio(res.validation));
        assert(res.risk.warnings.some(w => w.code === "PARTIAL_MASKING_RESIDUAL"), "Faltou aviso de mascaramento parcial");
      }
    },
    {
      name: "Modo tag_num mantém numeração estável para valores repetidos",
      run: async () => {
        const txt = "CPF 529.982.247-25 repetido 529.982.247-25 e 111.444.777-35";
        const res = await Anonymizer.anonymize(txt, Detector.detect(txt), { mode: "tag_num" });
        assert(res.text === "CPF <CPF_1> repetido <CPF_1> e <CPF_2>", "Numeração inesperada: " + res.text);
        assert(res.reversalMap === null, "Mapa criado sem autorização explícita");
      }
    },
    {
      name: "Reversão desabilitada por padrão e funcional apenas com autorização explícita",
      run: async () => {
        const txt = "CPF 529.982.247-25 e e-mail maria@empresa.com";
        const det = Detector.detect(txt);
        const resNoRev = await Anonymizer.anonymize(txt, det, { mode: "tag_num" });
        assert(resNoRev.reversalMap === null && resNoRev.reversalEnabled === false, "Mapa criado sem autorização explícita");

        const resRev = await Anonymizer.anonymize(txt, det, { mode: "tag_num", allowReversal: true });
        assert(resRev.reversalMap instanceof Map && resRev.reversalMap.size === 2, "Mapa não criado quando autorizado");

        let blockedConsent = false;
        try {
          Anonymizer.revert(resRev.text, resRev.reversalMap, {});
        } catch (_) {
          blockedConsent = true;
        }
        assert(blockedConsent, "revert() executou sem explicitUserConsent");
        assert(Anonymizer.revert(resRev.text, resRev.reversalMap, { explicitUserConsent: true }) === txt, "Texto revertido difere do original");

        Anonymizer.clearReversalMap(resRev.reversalMap);
        assert(resRev.reversalMap.size === 0, "clearReversalMap() não limpou o mapa");

        let emptyMapBlocked = false;
        try {
          Anonymizer.revert("<CPF_1>", new Map(), { explicitUserConsent: true });
        } catch (_) {
          emptyMapBlocked = true;
        }
        assert(emptyMapBlocked, "revert() aceitou mapa vazio");
      }
    },
    {
      name: "HMAC-SHA-256 completo (64 hex), determinístico na sessão e rotativo após limpar chave",
      run: async () => {
        Crypto.clearSessionKey();
        const txt = "CPF 529.982.247-25 repetido 529.982.247-25";
        const det = Detector.detect(txt);
        const res1 = await Anonymizer.anonymize(txt, det, { mode: "hmac" });
        const matches1 = res1.text.match(/<CPF:[0-9a-f]{64}>/g) || [];
        assert(matches1.length === 2, "HMAC não produziu 64 chars hex completos");
        assert(matches1[0] === matches1[1], "HMAC não foi determinístico dentro da mesma sessão");

        Crypto.clearSessionKey();
        const res2 = await Anonymizer.anonymize(txt, det, { mode: "hmac" });
        const matches2 = res2.text.match(/<CPF:[0-9a-f]{64}>/g) || [];
        assert(matches2.length === 2 && matches2[0] !== matches1[0], "Chave de sessão não rotacionou");
      }
    },
    {
      name: "HMAC permanece determinístico quando um provedor criptográfico explícito é usado",
      run: async () => {
        Crypto.clearSessionKey();
        const txt = "CPF 529.982.247-25";
        const det = Detector.detect(txt);
        const a = await Anonymizer.anonymize(txt, det, { mode: "hmac", cryptoProvider: root.crypto });
        const b = await Anonymizer.anonymize(txt, det, { mode: "hmac", cryptoProvider: root.crypto });
        assert(a.text === b.text, "HMAC com provedor explícito não foi determinístico");
      }
    },
    {
      name: "HMAC separa domínio por tipo de entidade (mesmo valor, digests diferentes)",
      run: async () => {
        Crypto.clearSessionKey();
        const a = await Crypto.hmacSha256Hex("CPF", "52998224725", { cryptoProvider: root.crypto });
        const b = await Crypto.hmacSha256Hex("TELEFONE", "52998224725", { cryptoProvider: root.crypto });
        assert(/^[0-9a-f]{64}$/.test(a) && /^[0-9a-f]{64}$/.test(b), "Digest não tem 64 hex");
        assert(a !== b, "Digest não variou entre tipos de entidade");
      }
    },
    {
      name: "Falha criptográfica (Web Crypto indisponível) interrompe sem fallback e bloqueia a saída",
      run: async () => {
        const txt = "CPF 529.982.247-25";
        const det = Detector.detect(txt);
        let caught = null;
        try {
          await Anonymizer.anonymize(txt, det, { mode: "hmac", cryptoProvider: null });
        } catch (err) {
          caught = err;
        }
        assert(caught !== null && caught.code === "CRYPTO_UNAVAILABLE", "Não lançou CRYPTO_UNAVAILABLE sem Web Crypto");
        assert(!caught.message.includes("529.982.247-25"), "Mensagem de erro vazou dado sensível");

        const val = OutputValidator.validateOutput({
          originalText: txt,
          outputText: null,
          findings: det,
          mode: "hmac",
          pipelineError: caught
        });
        assert(val.approved === false && val.status === "BLOQUEADO", "Validador não bloqueou em falha criptográfica");
      }
    },
    {
      name: "Entradas inválidas são rejeitadas com erro de tipo",
      run: async () => {
        let detectorThrew = false;
        try { Detector.detect(null); } catch (err) { detectorThrew = err instanceof TypeError; }
        assert(detectorThrew, "Detector aceitou entrada não-string");

        let anonThrew = false;
        try { await Anonymizer.anonymize(123, []); } catch (err) { anonThrew = err instanceof TypeError; }
        assert(anonThrew, "Anonimizador aceitou texto não-string");
      }
    },
    {
      name: "Texto vazio não gera detecções nem corrompe a saída",
      run: async () => {
        assert(Detector.detect("").length === 0, "Texto vazio gerou detecção");
        const res = await Anonymizer.anonymize("", [], { mode: "tag" });
        assert(res.text === "", "Texto vazio foi alterado");
      }
    },

    // ==================== VALIDADOR / RISCO / FAIL-CLOSED ====================
    {
      name: "Pipeline limpo é aprovado com ressalva e nunca declara guaranteesZeroPII=true",
      run: async () => {
        const res = await pipeline("CPF 529.982.247-25");
        assert(res.validation.approved === true && res.validation.status === "LIBERADO_COM_RESSALVA", "Pipeline limpo não aprovado: " + motivoBloqueio(res.validation));
        assert(res.validation.guaranteesZeroPII === false, "Validador declarou garantia de 0% PII");
      }
    },
    {
      name: "Regressão E6: nascimento, endereço e senha qualificada são removidos antes do envio",
      run: async () => {
        const txt = "Cliente Ana Souza nasceu em 15/08/1987. Endereço: SQN 204, Bloco B, Apartamento 305, Asa Norte, Brasília - DF, CEP 70842-020.\nSenha temporária: Exemplo@2026";
        const res = await pipeline(txt);
        assert(hasEntity(res.findings, "DATA_NASC"), "Data após 'nasceu em' não foi detectada no fluxo");
        assert(hasEntity(res.findings, "ENDERECO"), "Endereço com quadra/setor não foi detectado no fluxo");
        assert(hasEntity(res.findings, "CREDENCIAL"), "Senha com qualificador não foi detectada no fluxo");
        assert(!res.anon.text.includes("15/08/1987"), "Data de nascimento permaneceu na saída");
        assert(!res.anon.text.includes("SQN 204"), "Endereço permaneceu na saída");
        assert(!res.anon.text.includes("Exemplo@2026"), "Senha permaneceu na saída");
        assert(res.validation.approved === true, "Saída anonimizada foi bloqueada: " + motivoBloqueio(res.validation));
      }
    },
    {
      name: "Palavra-chave 'senha' com valor anonimizado não bloqueia a saída (contexto resolvido)",
      run: async () => {
        const res = await pipeline("senha=MinhaSenhaSegura1");
        assert(res.findings.some(f => f.entity === "CREDENCIAL"), "Senha não detectada");
        assert(res.validation.approved === true, "Saída corretamente anonimizada foi bloqueada: " + motivoBloqueio(res.validation));
      }
    },
    {
      name: "Contexto sensível não anonimizável ('salário') mantém bloqueio fail-closed",
      run: async () => {
        const txt = "O salário do cargo é confidencial.";
        const res = await pipeline(txt);
        assert(res.risk.level === "ALTO", "Risco deveria ser ALTO para contexto sensível isolado");
        assert(res.validation.approved === false, "Saída foi liberada apesar de contexto sensível não resolvido");
        assert(res.validation.reasons.some(r => r.code === "UNRESOLVED_RISK_SUSPECT"), "Motivo de bloqueio ausente");
      }
    },
    {
      name: "Validador bloqueia token vazado mesmo sem findings declarados",
      run: () => {
        const val = OutputValidator.validateOutput({
          originalText: "Token sk-live1234567890abcdef",
          outputText: "Token sk-live1234567890abcdef",
          findings: [],
          mode: "tag"
        });
        assert(val.approved === false && val.status === "BLOQUEADO", "Validador não bloqueou token vazado");
        assert(val.reasons.some(r => r.code === "LEAK_TOKEN"), "Motivo LEAK_TOKEN ausente");
      }
    },
    {
      name: "Validador bloqueia documentos formatados inválidos remanescentes",
      run: () => {
        const val = OutputValidator.validateOutput({
          originalText: "CPF 123.456.789-00",
          outputText: "CPF 123.456.789-00",
          findings: [],
          mode: "tag"
        });
        assert(val.approved === false && val.reasons.some(r => r.code === "LEAK_FORMATTED_DOC"), "Documento formatado inválido não bloqueou a saída");
      }
    },
    {
      name: "Validador bloqueia e-mail, telefone, CEP e IP residuais (checagens independentes)",
      run: () => {
        const casos = [
          ["contato maria@empresa.com", "LEAK_EMAIL"],
          ["ligar (11) 98765-4321", "LEAK_PHONE_FORMATTED"],
          ["CEP 01310-100", "LEAK_CEP"],
          ["origem 192.168.0.10", "LEAK_IP"],
          ["contato maria [arroba] empresa.com", "LEAK_EMAIL_OFUSCADO"]
        ];
        for (const [txt, code] of casos) {
          const val = OutputValidator.validateOutput({ originalText: txt, outputText: txt, findings: [], mode: "tag" });
          assert(val.approved === false, "Saída não bloqueada para: " + txt);
          assert(val.reasons.some(r => r.code === code), "Motivo " + code + " ausente para: " + txt);
        }
      }
    },
    {
      name: "Token com caractere invisível na saída é bloqueado pela revarredura normalizada",
      run: () => {
        const txt = "Token sk-\u200Blive1234567890abcdef";
        const val = OutputValidator.validateOutput({ originalText: txt, outputText: txt, findings: [], mode: "tag" });
        assert(val.approved === false, "Token com caractere invisível não bloqueou a saída");
      }
    },
    {
      name: "Saída idêntica ao original com findings é bloqueada",
      run: () => {
        const txt = "CPF 529.982.247-25";
        const val = OutputValidator.validateOutput({
          originalText: txt,
          outputText: txt,
          findings: Detector.detect(txt),
          mode: "tag"
        });
        assert(val.approved === false && val.reasons.some(r => r.code === "UNCHANGED_ORIGINAL_TEXT"), "Saída inalterada não foi bloqueada");
      }
    },
    {
      name: "Valor sensível que é substring de palavra comum não gera falso bloqueio",
      run: () => {
        const findings = [{ entity: "PESSOA", start: 0, end: 3, value: "Ana", score: 0.9, source: "teste", replacement: "<PESSOA>" }];
        const val = OutputValidator.validateOutput({
          originalText: "Ana Análise",
          outputText: "<PESSOA> Análise",
          findings,
          mode: "tag"
        });
        assert(val.approved === true, "Falso bloqueio por substring: " + motivoBloqueio(val));
      }
    },
    {
      name: "Erro de pipeline bloqueia com mensagem genérica sem vazar dado sensível",
      run: () => {
        const val = OutputValidator.validateOutput({
          originalText: "CPF 529.982.247-25",
          outputText: null,
          findings: [],
          mode: "tag",
          pipelineError: { code: "PROCESSING_ERROR", message: "Falha interna" }
        });
        assert(val.approved === false, "Falha de pipeline não bloqueou");
        assert(val.reasons.every(r => !r.message.includes("529.982.247-25")), "Mensagem de bloqueio vazou dado sensível");
      }
    },
    {
      name: "Nenhuma detecção nunca é tratada como prova de segurança",
      run: () => {
        const txt = "Texto absolutamente comum sobre o clima.";
        const f = Detector.detect(txt);
        assert(f.length === 0, "Texto comum gerou detecção inesperada");
        const risk = RiskAnalyzer.analyzeRisk(txt, f);
        assert(risk.level === "BAIXO", "Risco deveria ser BAIXO sem suspeitas");
        assert(risk.warnings.some(w => w.code === "NO_DETECTIONS_NOT_PROOF"), "Faltou aviso de ausência de detecções");
        assert(risk.guaranteesZeroPII === false, "RiskAnalyzer garantiu 0% PII");
      }
    },
    {
      name: "Entrada grande mantém detecção consistente e tempo linear aceitável",
      run: () => {
        let big = "";
        for (let i = 0; i < 300; i++) {
          big += "Linha " + i + ": CPF 529.982.247-25 e maria" + i + "@empresa.com\n";
        }
        const t0 = performance.now();
        const f = Detector.detect(big);
        const ms = performance.now() - t0;
        assert(f.filter(x => x.entity === "CPF").length === 300, "CPFs em entrada grande não detectados integralmente");
        assert(f.filter(x => x.entity === "EMAIL").length === 300, "E-mails em entrada grande não detectados integralmente");
        assert(ms < 15000, "Detecção lenta demais: " + ms.toFixed(0) + " ms");
      }
    },

    // ==================== FACADE PIPELINE / NÚCLEO COMPARTILHADO ====================
    {
      name: "Pipeline.run expõe o contrato completo e aprova saída limpa",
      run: async () => {
        const res = await ns.Pipeline.run("CPF 529.982.247-25", { mode: "tag" });
        assert(res.approved === true, "Saída limpa não aprovada: " + motivoBloqueio(res.validation));
        assert(res.mode === "tag" && res.allowReversal === false, "Metadados de modo incorretos");
        assert(res.text === "CPF 529.982.247-25", "Texto de entrada foi alterado no resultado");
        assert(res.findings.some(f => f.entity === "CPF"), "Findings ausentes no resultado");
        assert(res.risk && typeof res.risk.level === "string", "Relatório de risco ausente");
        assert(res.anonymized && res.anonymized.text === "CPF <CPF>", "Saída anonimizada inesperada");
        assert(res.error === null, "Pipeline limpo retornou erro");
        assert(res.validation.status === "LIBERADO_COM_RESSALVA", "Status de validação inesperado");
      }
    },
    {
      name: "Pipeline.run converte bloqueio de risco em approved=false sem lançar exceção",
      run: async () => {
        const res = await ns.Pipeline.run("O salário do cargo é confidencial.");
        assert(res.approved === false, "Pipeline liberou saída com contexto sensível não resolvido");
        assert(res.validation.approved === false && res.validation.status === "BLOQUEADO", "Validação inconsistente");
        assert(res.risk.level === "ALTO", "Risco deveria ser ALTO");
      }
    },
    {
      name: "Pipeline.run transforma falha criptográfica em pipelineError sem fallback",
      run: async () => {
        const res = await ns.Pipeline.run("CPF 529.982.247-25", { mode: "hmac", cryptoProvider: null });
        assert(res.approved === false, "Falha criptográfica não bloqueou a saída");
        assert(res.anonymized === null, "Anonimizador produziu saída sem provedor criptográfico");
        assert(res.error && res.error.code === "CRYPTO_UNAVAILABLE", "Código de erro inesperado: " + JSON.stringify(res.error));
        assert(res.validation.reasons.some(r => r.code === "CRYPTO_UNAVAILABLE"), "Motivo de bloqueio criptográfico ausente");
        assert(!JSON.stringify(res.error).includes("529.982.247-25"), "Erro do pipeline vazou dado sensível");
      }
    },
    {
      name: "Pipeline.run respeita entidades desabilitadas",
      run: async () => {
        const habilitadas = new Set(Detector.ENTITIES.filter(e => e.id !== "PESSOA").map(e => e.id));
        const res = await ns.Pipeline.run("Maria Clara Souza", { enabledEntities: habilitadas });
        assert(!res.findings.some(f => f.entity === "PESSOA"), "PESSOA detectada apesar de desabilitada");
        assert(res.anonymized.text === "Maria Clara Souza", "Texto alterado sem entidade habilitada");
        assert(res.approved === true, "Saída sem detecções foi bloqueada: " + motivoBloqueio(res.validation));
      }
    },
    {
      name: "Pipeline.run aplica termos personalizados até a validação da saída",
      run: async () => {
        const res = await ns.Pipeline.run("O ProjetoX deve ser tratado.", { customTerms: "ProjetoX" });
        assert(res.findings.some(f => f.entity === "CUSTOM"), "Termo personalizado não detectado");
        assert(res.anonymized.text.includes("<CUSTOM>"), "Termo personalizado não substituído: " + res.anonymized.text);
        assert(res.approved === true, "Saída com termo personalizado bloqueada: " + motivoBloqueio(res.validation));
      }
    },
    {
      name: "Pipeline.run preserva o comportamento do modo mask",
      run: async () => {
        const res = await ns.Pipeline.run("CPF 529.982.247-25", { mode: "mask" });
        assert(res.anonymized.text === "CPF ***.***.***-25", "Máscara inesperada: " + res.anonymized.text);
        assert(res.approved === true, "Máscara correta bloqueada: " + motivoBloqueio(res.validation));
        assert(res.risk.warnings.some(w => w.code === "PARTIAL_MASKING_RESIDUAL"), "Aviso de mascaramento parcial ausente");
      }
    },
    {
      name: "Pipeline.run rejeita entrada não-string e normaliza modo desconhecido",
      run: async () => {
        let threw = false;
        try { await ns.Pipeline.run(null); } catch (err) { threw = err instanceof TypeError; }
        assert(threw, "Pipeline aceitou entrada não-string");

        const res = await ns.Pipeline.run("CPF 529.982.247-25", { mode: "modo-inexistente" });
        assert(res.mode === "tag", "Modo desconhecido não caiu para tag");
        assert(res.anonymized.text === "CPF <CPF>", "Fallback de modo não aplicou tag");
      }
    },

    // ==================== INDEPENDÊNCIA DO VALIDADOR ====================
    {
      name: "Checksums independentes detectam CPF/CNPJ/cartão válidos mesmo sem Detector",
      run: () => {
        const detectorOriginal = ns.Detector;
        ns.Detector = null;
        try {
          const issues = OutputValidator.runIndependentChecks("52998224725 11222333000181 4532015112830366");
          const codigos = issues.map(i => i.code);
          assert(codigos.includes("LEAK_RAW_CPF"), "CPF válido não sinalizado sem Detector");
          assert(codigos.includes("LEAK_RAW_CNPJ"), "CNPJ válido não sinalizado sem Detector");
          assert(codigos.includes("LEAK_CARD"), "Cartão Luhn válido não sinalizado sem Detector");
        } finally {
          ns.Detector = detectorOriginal;
        }
      }
    },
    {
      name: "Checksums independentes não geram falso positivo para documentos inválidos",
      run: () => {
        const issues = OutputValidator.runIndependentChecks("12345678900 11222333000199 4532015112830367");
        const codigos = issues.map(i => i.code);
        assert(!codigos.includes("LEAK_RAW_CPF"), "CPF inválido foi sinalizado como válido");
        assert(!codigos.includes("LEAK_RAW_CNPJ"), "CNPJ inválido foi sinalizado como válido");
        assert(!codigos.includes("LEAK_CARD"), "Cartão com Luhn inválido foi sinalizado como válido");
      }
    },
    {
      name: "Validador bloqueia número de processo CNJ remanescente (LEAK_PROCESSO)",
      run: () => {
        const txt = "Processo 0001234-56.2024.8.26.0100 em andamento";
        const val = OutputValidator.validateOutput({ originalText: txt, outputText: txt, findings: [], mode: "tag" });
        assert(val.approved === false, "Processo CNJ remanescente não bloqueou a saída");
        assert(val.reasons.some(r => r.code === "LEAK_PROCESSO"), "Motivo LEAK_PROCESSO ausente");
      }
    }
  ];

  async function runAll() {
    const report = { passed: 0, failed: 0, total: tests.length, results: [] };
    for (const t of tests) {
      try {
        await t.run();
        report.passed++;
        report.results.push({ name: t.name, ok: true });
      } catch (err) {
        report.failed++;
        report.results.push({ name: t.name, ok: false, error: err && err.message ? err.message : String(err) });
      }
    }
    return report;
  }

  ns.TestSuite = { runAll };
})(typeof window !== "undefined" ? window : globalThis);
