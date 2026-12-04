/**
 * Suíte de Testes Automatizados — Anonimizador Local (Presidio-JS).
 * Cobre casos positivos, negativos, segurança criptográfica, reversão e política fail-closed.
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

  const tests = [
    // 1. CPF válido e inválido
    {
      name: "CPF válido (formatado e numérico) deve ser detectado",
      run: () => {
        const f = Detector.detect("CPF 529.982.247-25 e sem máscara 52998224725");
        assert(hasEntity(f, "CPF", "529.982.247-25"), "CPF formatado válido não detectado");
        assert(hasEntity(f, "CPF", "52998224725"), "CPF numérico válido não detectado");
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

    // 2. CNPJ válido e inválido
    {
      name: "CNPJ válido (formatado e numérico) deve ser detectado",
      run: () => {
        const f = Detector.detect("CNPJ 11.222.333/0001-81 e 11222333000181");
        assert(hasEntity(f, "CNPJ", "11.222.333/0001-81"), "CNPJ formatado não detectado");
        assert(hasEntity(f, "CNPJ", "11222333000181"), "CNPJ numérico não detectado");
      }
    },
    {
      name: "CNPJ inválido não deve ser aceito como CNPJ válido",
      run: () => {
        const f = Detector.detect("CNPJ falso 11.222.333/0001-99");
        assert(!hasEntity(f, "CNPJ"), "CNPJ inválido foi aceito como válido");
      }
    },

    // 3. E-mails
    {
      name: "E-mail válido detectado e strings incompletas rejeitadas",
      run: () => {
        const f1 = Detector.detect("Contato: maria.souza+ti@empresa.com.br");
        assert(hasEntity(f1, "EMAIL", "maria.souza+ti@empresa.com.br"), "E-mail válido não detectado");
        const f2 = Detector.detect("Incompleto: usuario@ ou @dominio");
        assert(!hasEntity(f2, "EMAIL"), "Falso positivo de e-mail");
      }
    },

    // 4. Telefones BR e internacionais
    {
      name: "Telefones brasileiros e internacionais detectados; números curtos ignorados",
      run: () => {
        const f = Detector.detect("BR: (11) 98765-4321, +55 21 3333-4444 | Intl: +1 415-555-2671, +351 912 345 678");
        assert(f.filter(x => x.entity === "TELEFONE").length >= 4, "Nem todos os telefones BR/Intl foram detectados");
        const fNeg = Detector.detect("Pedido 1234-56 sem DDD");
        assert(!hasEntity(fNeg, "TELEFONE"), "Falso positivo de telefone em número curto");
      }
    },

    // 5. Cartão de crédito (Luhn)
    {
      name: "Cartão com Luhn válido detectado e número com Luhn inválido rejeitado",
      run: () => {
        const fOk = Detector.detect("Cartão: 4532-0151-1283-0366");
        assert(hasEntity(fOk, "CARTAO", "4532-0151-1283-0366"), "Cartão Luhn válido não detectado");
        const fBad = Detector.detect("Protocolo: 4532-0151-1283-0367");
        assert(!hasEntity(fBad, "CARTAO"), "Número com Luhn inválido foi aceito como cartão");
      }
    },

    // 6. RG, CNH e PIS
    {
      name: "RG, CNH e PIS com contexto detectados",
      run: () => {
        const f = Detector.detect("RG: 12.345.678-9 | CNH: 04321987654 | PIS: 120.56789.12-3");
        assert(f.filter(x => x.entity === "DOCUMENTO").length === 3, "RG/CNH/PIS não detectados corretamente");
      }
    },

    // 7. CEP
    {
      name: "CEP detectado e sequência fora do padrão ignorada",
      run: () => {
        const f = Detector.detect("Endereço CEP 01310-100");
        assert(hasEntity(f, "CEP", "01310-100"), "CEP não detectado");
        const fNeg = Detector.detect("Código 1234-567");
        assert(!hasEntity(fNeg, "CEP"), "Falso positivo de CEP");
      }
    },

    // 8. Endereços IP (IPv4 e IPv6)
    {
      name: "IPv4 e IPv6 válidos detectados; IPv4 fora de faixa rejeitado",
      run: () => {
        const f = Detector.detect("Servidor 192.168.15.42 e IPv6 2001:db8::1");
        assert(hasEntity(f, "IP", "192.168.15.42"), "IPv4 não detectado");
        assert(hasEntity(f, "IP", "2001:db8::1"), "IPv6 não detectado");
        const fNeg = Detector.detect("Versão 999.999.1.1");
        assert(!hasEntity(fNeg, "IP"), "IPv4 inválido detectado");
      }
    },

    // 9. Placas de veículos
    {
      name: "Placas Mercosul e antiga detectadas",
      run: () => {
        const f = Detector.detect("Veículos ABC1D23 e XYZ-9876");
        assert(hasEntity(f, "PLACA", "ABC1D23"), "Placa Mercosul não detectada");
        assert(hasEntity(f, "PLACA", "XYZ-9876"), "Placa antiga não detectada");
      }
    },

    // 10. Tokens e credenciais
    {
      name: "Tokens de API, Bearer e senha inline detectados",
      run: () => {
        const f = Detector.detect("Chave sk-live1234567890abcdef | Bearer eyJhbGciOiJIUzI1NiJ9abc | senha=MinhaSenhaSegura1");
        assert(f.filter(x => x.entity === "CREDENCIAL").length >= 3, "Credenciais/tokens não detectados");
      }
    },

    // 11. Datas de nascimento
    {
      name: "Data de nascimento válida detectada; data impossível ou sem contexto ignorada",
      run: () => {
        const f1 = Detector.detect("Data de nascimento: 14/05/1991");
        assert(hasEntity(f1, "DATA_NASC", "14/05/1991"), "Data de nascimento válida não detectada");
        const f2 = Detector.detect("Data de nascimento: 31/02/1991");
        assert(!hasEntity(f2, "DATA_NASC"), "Data impossível aceita");
        const f3 = Detector.detect("Prazo de entrega: 14/05/2026");
        assert(!hasEntity(f3, "DATA_NASC"), "Data comum sem contexto de nascimento marcada como DATA_NASC");
      }
    },

    // 12. Nomes de pessoas em frases naturais PT-BR + falsos positivos + limitação documentada
    {
      name: "Nomes em linguagem natural PT-BR (Maria, João, Ana e nome composto)",
      run: () => {
        const f1 = Detector.detect("Conversei com Maria ontem.");
        assert(hasEntity(f1, "PESSOA", "Maria"), "Falhou em detectar 'Maria' em frase natural");

        const f2 = Detector.detect("O responsável foi João.");
        assert(hasEntity(f2, "PESSOA", "João"), "Falhou em detectar 'João' em frase natural");

        const f3 = Detector.detect("Encaminhar para o departamento de Ana.");
        assert(hasEntity(f3, "PESSOA", "Ana"), "Falhou em detectar 'Ana' em frase natural");

        const f4 = Detector.detect("Carlos Rocha enviou o relatório.");
        assert(hasEntity(f4, "PESSOA", "Carlos Rocha"), "Falhou em detectar nome composto 'Carlos Rocha'");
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
        const f1 = Detector.detect("O titular da conta é a Ana.");
        assert(hasEntity(f1, "PESSOA", "Ana"), "Falhou em detectar 'Ana' em 'O titular da conta é a Ana'");
        const f2 = Detector.detect("Me chamo Pedro e ele se chama Lucas.");
        assert(hasEntity(f2, "PESSOA", "Pedro"), "Falhou em detectar 'Pedro'");
        assert(hasEntity(f2, "PESSOA", "Lucas"), "Falhou em detectar 'Lucas'");
        const f3 = Detector.detect("O responsável será o Bruno.");
        assert(hasEntity(f3, "PESSOA", "Bruno"), "Falhou em detectar 'Bruno'");
      }
    },
    {
      name: "Falsos positivos de nomes: meses, países, sistemas, empresas e cidades homônimas preservados",
      run: () => {
        const f1 = Detector.detect("Reunião marcada para Janeiro no Brasil pelo Sistema Interno.");
        assert(!hasEntity(f1, "PESSOA"), "Falso positivo de PESSOA em Janeiro/Brasil/Sistema Interno");
        const f2 = Detector.detect("O nome do sistema é Portal e o nome do projeto é Atlas.");
        assert(!hasEntity(f2, "PESSOA"), "Falso positivo de PESSOA em Portal/Atlas");
        const f3 = Detector.detect("Moro em Vitória e trabalho na empresa Clara.");
        assert(!hasEntity(f3, "PESSOA"), "Falso positivo de PESSOA em cidade Vitória ou empresa Clara");
        const f4 = Detector.detect("Meu nome é importante para o cadastro.");
        assert(!hasEntity(f4, "PESSOA"), "Falso positivo de PESSOA em palavra comum 'importante'");
      }
    },
    {
      name: "Limitação conhecida (falso negativo): nome incomum fora do léxico gera aviso no RiskAnalyzer e guaranteesZeroPII=false",
      run: () => {
        const txt = "Conversei com Xyzqwert ontem.";
        const f = Detector.detect(txt);
        const risk = RiskAnalyzer.analyzeRisk(txt, f);
        assert(risk.guaranteesZeroPII === false, "RiskAnalyzer nunca deve garantir 0% PII");
        assert(risk.warnings.some(w => w.code === "NO_DETECTIONS_NOT_PROOF"), "Faltou aviso de que 0 detecções não é prova de segurança");
      }
    },

    // 13. Termos personalizados
    {
      name: "Termos personalizados detectados sem sensibilidade a maiúsculas",
      run: () => {
        const f = Detector.detect("O projeto Projetox da EmpresaY está confidencial.", {
          customTerms: "ProjetoX, EmpresaY"
        });
        assert(hasEntity(f, "CUSTOM", "Projetox"), "Termo customizado ProjetoX não detectado");
        assert(hasEntity(f, "CUSTOM", "EmpresaY"), "Termo customizado EmpresaY não detectado");
      }
    },

    // 14. Sobreposição entre entidades
    {
      name: "Sobreposição entre entidades resolvida sem corromper índices",
      run: () => {
        const txt = "E-mail corporativo: maria.souza@empresa.com.br";
        const f = Detector.detect(txt, { customTerms: "maria.souza" });
        // Verifica ausência de sobreposição entre entidades aceitas
        for (let i = 1; i < f.length; i++) {
          assert(f[i].start >= f[i - 1].end, "Entidades sobrepostas retornadas pelo Detector");
        }
      }
    },

    // 15. Reversão de dados (opt-in obrigatório + limpeza)
    {
      name: "Reversão desabilitada por padrão e funcional apenas com autorização explícita",
      run: async () => {
        const txt = "CPF 529.982.247-25 e e-mail maria@empresa.com";
        const det = Detector.detect(txt);

        // Sem allowReversal -> mapa deve ser null
        const resNoRev = await Anonymizer.anonymize(txt, det, { mode: "tag_num" });
        assert(resNoRev.reversalMap === null && resNoRev.reversalEnabled === false, "Mapa criado sem autorização explícita");

        // Com allowReversal -> mapa criado, mas revert() exige explicitUserConsent
        const resRev = await Anonymizer.anonymize(txt, det, { mode: "tag_num", allowReversal: true });
        assert(resRev.reversalMap instanceof Map && resRev.reversalMap.size === 2, "Mapa não criado quando autorizado");

        let blockedConsent = false;
        try {
          Anonymizer.revert(resRev.text, resRev.reversalMap, {});
        } catch (_) {
          blockedConsent = true;
        }
        assert(blockedConsent, "revert() executou sem explicitUserConsent");

        const reverted = Anonymizer.revert(resRev.text, resRev.reversalMap, { explicitUserConsent: true });
        assert(reverted === txt, "Texto revertido difere do original");

        Anonymizer.clearReversalMap(resRev.reversalMap);
        assert(resRev.reversalMap.size === 0, "clearReversalMap() não limpou o mapa");
      }
    },

    // 16. Integridade do texto após anonimização
    {
      name: "Integridade estrutural do texto preservada após anonimização",
      run: async () => {
        const txt = "Início [CPF: 529.982.247-25] meio (tel: (11) 98765-4321) fim.";
        const det = Detector.detect(txt);
        const res = await Anonymizer.anonymize(txt, det, { mode: "tag" });
        assert(res.text === "Início [CPF: <CPF>] meio (tel: <TELEFONE>) fim.", "Texto ao redor corrompido: " + res.text);
      }
    },

    // 17. HMAC-SHA-256 completo e falha criptográfica (fail-closed)
    {
      name: "HMAC-SHA-256 completo (64 hex), determinístico na sessão e diferente após limpar chave",
      run: async () => {
        Crypto.clearSessionKey();
        const txt = "CPF 529.982.247-25 repetido 529.982.247-25";
        const det = Detector.detect(txt);
        const res1 = await Anonymizer.anonymize(txt, det, { mode: "hmac" });
        const matches1 = res1.text.match(/<CPF:[0-9a-f]{64}>/g) || [];
        assert(matches1.length === 2, "HMAC não produziu 64 chars hex completos");
        assert(matches1[0] === matches1[1], "HMAC não foi determinístico dentro da mesma sessão");

        // Nova sessão -> chave nova -> digest diferente
        Crypto.clearSessionKey();
        const res2 = await Anonymizer.anonymize(txt, det, { mode: "hmac" });
        const matches2 = res2.text.match(/<CPF:[0-9a-f]{64}>/g) || [];
        assert(matches2.length === 2 && matches2[0] !== matches1[0], "Chave de sessão não rotacionou");
      }
    },
    {
      name: "Falha criptográfica (Web Crypto indisponível) deve interromper sem fallback fraco e bloquear saída",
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

    // 18. Validador de Saída (fail-closed contra vazamentos residuais)
    {
      name: "Validador de Saída bloqueia vazamento residual e nunca declara guaranteesZeroPII=true",
      run: () => {
        // Caso A: vazamento de token mesmo se saída alegasse estar limpa
        const valLeak = OutputValidator.validateOutput({
          originalText: "Token sk-live1234567890abcdef",
          outputText: "Token sk-live1234567890abcdef",
          findings: [],
          mode: "tag"
        });
        assert(valLeak.approved === false && valLeak.status === "BLOQUEADO", "Validador não bloqueou token vazado na saída");

        // Caso B: saída limpa aprovada com ressalva (guaranteesZeroPII sempre false)
        const valOk = OutputValidator.validateOutput({
          originalText: "CPF 529.982.247-25",
          outputText: "CPF <CPF>",
          findings: Detector.detect("CPF 529.982.247-25"),
          mode: "tag"
        });
        assert(valOk.approved === true && valOk.guaranteesZeroPII === false, "Validador deveria aprovar com guaranteesZeroPII=false");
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
