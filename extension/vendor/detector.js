/**
 * Componente 1 — Detector de Dados Sensíveis (PII e Credenciais).
 *
 * 100% JavaScript puro e offline.
 * Combina validadores matemáticos (CPF, CNPJ, Luhn), expressões regulares contextuais,
 * léxico de nomes brasileiros e heurísticas sintáticas em PT-BR.
 *
 * AVISO: Detecção baseada em regras e léxico NÃO garante 100% de detecção de
 * informações pessoais em texto livre. Suporta registro de provedor NER local opcional.
 */
(function (root) {
  "use strict";

  const ns = (root.PresidioLocal = root.PresidioLocal || {});

  const ENTITIES = [
    { id: "CPF", label: "CPF", defaultOn: true },
    { id: "CNPJ", label: "CNPJ", defaultOn: true },
    { id: "EMAIL", label: "E-mail", defaultOn: true },
    { id: "TELEFONE", label: "Telefone (BR/Intl)", defaultOn: true },
    { id: "PESSOA", label: "Nome / Pessoa", defaultOn: true },
    { id: "CARTAO", label: "Cartão de Crédito", defaultOn: true },
    { id: "DOCUMENTO", label: "RG / CNH / PIS / Matrícula", defaultOn: true },
    { id: "PROCESSO", label: "Nº de Processo (CNJ)", defaultOn: true },
    { id: "ENDERECO", label: "Endereço", defaultOn: true },
    { id: "CEP", label: "CEP", defaultOn: true },
    { id: "IP", label: "Endereço IP", defaultOn: true },
    { id: "PLACA", label: "Placa Veículo", defaultOn: true },
    { id: "CREDENCIAL", label: "Token / Credencial", defaultOn: true },
    { id: "DATA_NASC", label: "Data Nasc.", defaultOn: true },
    { id: "CUSTOM", label: "Termos extras", defaultOn: true }
  ];

  function normKey(s) {
    return (s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  // Léxico curado de prenomes comuns no Brasil (normalizados sem acento)
  const PRENOMES_BR = new Set([
    "adriana", "adriano", "alan", "alberto", "alessandra", "alessandro", "alex", "alexandre",
    "alice", "aline", "amanda", "ana", "anderson", "andre", "andreia", "andressa", "angela",
    "angelica", "antonia", "antonio", "aparecida", "arthur", "artur", "augusto", "barbara",
    "beatriz", "bernardo", "bianca", "bruna", "bruno", "caio", "camila", "carla", "carlos",
    "carolina", "caroline", "cassia", "cassio", "catarina", "cauã", "caua", "cecilia", "celia",
    "celso", "cesar", "christian", "cintia", "clara", "clarice", "claudia", "claudio", "cleber",
    "cristiana", "cristiane", "cristiano", "cristina", "daiane", "daniel", "daniela", "danilo",
    "davi", "david", "debora", "denise", "diego", "diogo", "douglas", "ederson", "edson",
    "eduarda", "eduardo", "elaine", "eliana", "eliane", "elias", "elisa", "elisangela", "eloa",
    "emanuel", "emanuela", "emerson", "emilly", "emily", "enzo", "eric", "erica", "erick",
    "estela", "ester", "eva", "evandro", "everton", "fabiana", "fabiano", "fabio", "fabiola",
    "fabricio", "fatima", "felipe", "fernanda", "fernando", "filipe", "flavia", "flavio",
    "franciele", "francisca", "francisco", "gabriel", "gabriela", "gabrielle", "gael", "geovana",
    "geraldo", "gilberto", "gilmar", "giovana", "giovanna", "gisela", "gisele", "glaucia",
    "graziela", "guilherme", "gustavo", "heitor", "helena", "heloisa", "henrique", "hugo",
    "iago", "ian", "igor", "ingrid", "irene", "iris", "isabel", "isabela", "isabella", "isabelle",
    "isadora", "isaias", "isis", "italo", "ivan", "ivone", "izabel", "jaime", "jair", "janaina",
    "jaqueline", "jean", "jeferson", "jefferson", "jennifer", "jessica", "joana", "joao",
    "joaquim", "joel", "jonas", "jonatan", "jonathan", "jorge", "jose", "josefa", "josiane",
    "joyce", "julia", "juliana", "juliano", "julio", "junior", "karen", "karina", "karine",
    "karla", "kaua", "keila", "kelly", "kevin", "kleber", "lais", "lara", "larissa", "laura",
    "lavinia", "leandro", "leonardo", "leticia", "lidia", "ligia", "lilian", "liliane", "livia",
    "lorena", "lorenzo", "lourenco", "luan", "luana", "lucas", "lucca", "lucia", "luciana",
    "luciano", "lucilene", "luis", "luisa", "luiz", "luiza", "maicon", "maisa", "manoel",
    "manuela", "marcela", "marcelo", "marcia", "marcio", "marco", "marcos", "marcus", "margarete",
    "maria", "mariana", "mariane", "marilda", "marilia", "marina", "mario", "marisa", "marlene",
    "marta", "mateus", "matheus", "mauricio", "mauro", "mayara", "melissa", "michel", "michele",
    "michelle", "miguel", "milena", "mirela", "miriam", "mirian", "moises", "monica", "murilo",
    "nadia", "naiara", "natalia", "natanael", "nathalia", "nayara", "neide", "nelson", "neusa",
    "nicolas", "nicole", "nilson", "nilton", "noemi", "odair", "olivia", "orlando", "oscar",
    "osvaldo", "otavio", "pablo", "paloma", "pamela", "paola", "patricia", "paula", "paulo",
    "pedro", "pietro", "poliana", "priscila", "rafael", "rafaela", "raimundo", "raissa", "ramon",
    "raquel", "rayssa", "rebeca", "regiane", "regina", "reginaldo", "reinaldo", "renan", "renata",
    "renato", "ricardo", "rita", "roberta", "roberto", "robson", "rodolfo", "rodrigo", "rogerio",
    "romulo", "ronaldo", "rosa", "rosana", "rosangela", "roseli", "rosilene", "ruan", "rubens",
    "rute", "ruth", "sabrina", "samanta", "samantha", "samara", "samuel", "sandra", "sandro",
    "sara", "sarah", "saulo", "sebastiao", "selma", "sergio", "sheila", "silvana", "silvia",
    "silvio", "simone", "sofia", "solange", "sonia", "sophia", "stefany", "stella", "stephanie",
    "suelen", "sueli", "suzana", "taina", "tais", "talita", "tamara", "tamires", "tania",
    "tatiana", "tatiane", "telma", "teresa", "tereza", "terezinha", "thais", "thalita", "theo",
    "thiago", "thomas", "tiago", "tomas", "tyago", "ueliton", "ulisses", "valdecir", "valdemar",
    "valdir", "valeria", "valmir", "valter", "vanderlei", "vanessa", "vania", "vera", "veronica",
    "vicente", "victor", "victoria", "vilma", "vinicius", "vitor", "vitoria", "vivian", "viviane",
    "wagner", "wallace", "walter", "wanderley", "wanderson", "washington", "wellington", "wendel",
    "wesley", "william", "wilson", "yago", "yasmin", "yuri", "zelia", "zilda"
  ]);

  const SOBRENOMES_BR = new Set([
    "aguiar", "albuquerque", "alencar", "almeida", "alvarenga", "alves", "amaral", "amorim",
    "andrade", "antunes", "araujo", "arruda", "assuncao", "azevedo", "barbosa", "barreto",
    "barros", "bastos", "batista", "bezerra", "bitencourt", "borges", "braga", "brandao",
    "brito", "bueno", "cabral", "caetano", "caldeira", "camargo", "campos", "cardoso",
    "carneiro", "carvalho", "castro", "cavalcante", "cavalcanti", "chaves", "coelho", "correia",
    "correa", "costa", "coutinho", "cruz", "cunha", "dantas", "dias", "domingues", "duarte",
    "dutra", "esteves", "farias", "fernandes", "ferraz", "ferreira", "figueiredo", "fonseca",
    "fontes", "franco", "freire", "freitas", "furtado", "galvao", "garcia", "gomes", "goncalves",
    "goulart", "guedes", "guerra", "guimaraes", "henriques", "leal", "leite", "lemos", "lima",
    "lira", "lopes", "lourenco", "macedo", "machado", "maciel", "magalhaes", "maia", "marinho",
    "marques", "martins", "matos", "mattos", "medeiros", "meireles", "melo", "mello", "mendes",
    "mendonca", "menezes", "mesquita", "miranda", "monteiro", "moraes", "morais", "moreira",
    "mota", "motta", "moura", "muniz", "nascimento", "neves", "nobrega", "nogueira", "novaes",
    "nunes", "oliveira", "pacheco", "padilha", "paiva", "paula", "peixoto", "pereira", "pimentel",
    "pinheiro", "pinto", "pires", "pontes", "porto", "prado", "queiroz", "ramalho", "ramos",
    "rangel", "reis", "resende", "rezende", "ribeiro", "rocha", "rodrigues", "sales", "sampaio",
    "santana", "santiago", "santos", "saraiva", "seabra", "serra", "silva", "silveira",
    "simoes", "siqueira", "soares", "sousa", "souza", "tavares", "teixeira", "toledo", "torres",
    "trindade", "valente", "vasconcelos", "vaz", "veiga", "veloso", "viana", "vianna", "vieira",
    "vilela", "xavier"
  ]);

  const STOPWORDS_PESSOA = new Set([
    "janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro",
    "outubro", "novembro", "dezembro", "segunda", "terca", "quarta", "quinta", "sexta",
    "sabado", "domingo", "hoje", "ontem", "amanha", "brasil", "sao", "paulo", "rio",
    "sistema", "chamado", "chamados", "empresa", "projeto", "departamento", "equipe", "setor",
    "relatorio", "acesso", "senha", "token", "dados", "portal", "painel", "resumo", "status",
    "total", "observacao", "atendimento", "interno", "producao", "regiao", "seguranca", "rede",
    "infra", "suporte", "aplicacao", "triagem", "resolvido", "escalonado", "aberto", "andamento",
    "cliente", "analista", "nome", "titular", "responsavel", "solicitante", "contato", "autor",
    "gerente", "gestor", "diretor", "coordenador", "supervisor", "usuario", "servidor", "banco",
    "contrato", "fatura", "nota", "fiscal", "codigo", "numero", "protocolo", "pedido", "conta",
    "cartao", "cpf", "cnpj", "cep", "rg", "cnh", "pis", "email", "telefone", "placa", "data",
    "ola", "bom", "boa", "prezado", "prezada", "caro", "cara", "segue", "favor", "atencao",
    "urgente", "importante", "aviso", "alerta", "erro", "falha", "sucesso", "teste", "exemplo"
  ]);

  const CONECTORES_NOME = new Set(["de", "da", "do", "dos", "das", "e"]);

  const nerProviders = [];

  function registerNerProvider(fn) {
    if (typeof fn !== "function") {
      throw new TypeError("Provedor NER deve ser uma função.");
    }
    nerProviders.push(fn);
  }

  function clearNerProviders() {
    nerProviders.length = 0;
  }

  // ==================== VALIDADORES MATEMÁTICOS ====================

  function validarCPF(str) {
    const d = (str || "").replace(/\D/g, "");
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    let s = 0;
    for (let i = 0; i < 9; i++) s += parseInt(d[i], 10) * (10 - i);
    let r = (s * 10) % 11;
    if (r === 10) r = 0;
    if (r !== parseInt(d[9], 10)) return false;
    s = 0;
    for (let i = 0; i < 10; i++) s += parseInt(d[i], 10) * (11 - i);
    r = (s * 10) % 11;
    if (r === 10) r = 0;
    return r === parseInt(d[10], 10);
  }

  function validarCNPJ(str) {
    const d = (str || "").replace(/\D/g, "");
    if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
    const calc = (base, pesos) => {
      let s = 0;
      for (let i = 0; i < pesos.length; i++) s += parseInt(base[i], 10) * pesos[i];
      const r = s % 11;
      return r < 2 ? 0 : 11 - r;
    };
    const d1 = calc(d, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    const d2 = calc(d, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    return d1 === parseInt(d[12], 10) && d2 === parseInt(d[13], 10);
  }

  function validarLuhn(str) {
    const d = (str || "").replace(/\D/g, "");
    if (d.length < 13 || d.length > 19) return false;
    let sum = 0;
    let alt = false;
    for (let i = d.length - 1; i >= 0; i--) {
      let n = parseInt(d[i], 10);
      if (alt) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
      alt = !alt;
    }
    return sum % 10 === 0;
  }

  function validarDataBR(str) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(str || "");
    if (!m) return false;
    const dia = parseInt(m[1], 10);
    const mes = parseInt(m[2], 10);
    const ano = parseInt(m[3], 10);
    if (ano < 1900 || ano > 2099 || mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
    const dt = new Date(ano, mes - 1, dia);
    return dt.getFullYear() === ano && dt.getMonth() === mes - 1 && dt.getDate() === dia;
  }

  function validarProcessoCNJ(str) {
    const m = /^(\d{7})-(\d{2})\.(\d{4})\.(\d)\.(\d{2})\.(\d{4})$/.exec((str || "").trim());
    if (!m) return false;
    const ano = parseInt(m[3], 10);
    const segmento = parseInt(m[4], 10);
    const tribunal = parseInt(m[5], 10);
    return ano >= 1900 && ano <= 2099 && segmento >= 1 && segmento <= 9 && tribunal >= 0 && tribunal <= 27;
  }

  // DDDs brasileiros válidos (faixas ANATEL) — reduz falsos positivos em telefones sem máscara.
  const DDDS_BR = new Set([
    11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28,
    31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49,
    51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69,
    71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89,
    91, 92, 93, 94, 95, 96, 97, 98, 99
  ]);

  // ==================== NORMALIZAÇÃO DEFENSIVA ====================
  // Remove caracteres invisíveis e converte homóglifos numéricos (largura total,
  // arábico-índico) antes da detecção, preservando o mapeamento para os índices
  // do texto original. Assim, tentativas de evasão continuam sendo detectadas e
  // a substituição continua acontecendo nas posições corretas do texto colado.

  const INVISIVEIS_RE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/;
  const DIGITOS_HOMOGLIFOS = (() => {
    const map = new Map();
    const registrar = (chars) => {
      for (let i = 0; i < chars.length; i++) map.set(chars[i], String(i));
    };
    registrar("٠١٢٣٤٥٦٧٨٩"); // Arábico-índico
    registrar("۰۱۲۳۴۵۶۷۸۹"); // Arábico-índico estendido
    return map;
  })();

  function construirVisaoNormalizada(text) {
    let normalizado = "";
    const inicios = [];
    const fins = [];
    let offset = 0;

    for (const ch of text) {
      const chInicio = offset;
      offset += ch.length;
      if (INVISIVEIS_RE.test(ch)) continue;

      const mapeado = DIGITOS_HOMOGLIFOS.get(ch) || ch.normalize("NFKC");
      for (let k = 0; k < mapeado.length; k++) {
        normalizado += mapeado[k];
        inicios.push(chInicio);
        fins.push(offset);
      }
    }

    return { text: normalizado, inicios, fins };
  }

  // ==================== DETECÇÃO DE NOMES EM PT-BR ====================

  function ehPalavraCapitalizada(w) {
    return /^[A-ZÁÀÂÃÉÈÊÍÏÓÔÕÖÚÇ][a-záàâãéèêíïóôõöúç]{1,}$/.test(w);
  }

  function extrairTokens(text) {
    const tokens = [];
    const re = /[A-Za-zÁÀÂÃÉÈÊÍÏÓÔÕÖÚÇáàâãéèêíïóôõöúç]+/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      tokens.push({ word: m[0], norm: normKey(m[0]), start: m.index, end: m.index + m[0].length });
    }
    return tokens;
  }

  function detectarPessoasPTBR(text, addMatch) {
    // 1. Rótulos explícitos (alta confiança)
    const nomeSeq = "([A-ZÁÀÂÃÉÈÊÍÏÓÔÕÖÚÇ][a-záàâãéèêíïóôõöúç]+(?:[ \\t]+(?:de|da|do|dos|das|e|[A-ZÁÀÂÃÉÈÊÍÏÓÔÕÖÚÇ][a-záàâãéèêíïóôõöúç]+)){0,4})";
    const rotuloRe = new RegExp(
      "\\b(?:Nome|Cliente|Analista|Titular|Paciente|Colaborador|Funcionário|Funcionario|Responsável|Responsavel|Solicitante|Contato|Autor|Destinatário|Destinatario|Assinado\\s+por|Sr\\.|Sra\\.|Dr\\.|Dra\\.|Prof\\.|Profa\\.)[ \\t]*[:\\-]?[ \\t]*" +
      nomeSeq,
      "g"
    );
    let m;
    while ((m = rotuloRe.exec(text)) !== null) {
      const val = m[1].trim();
      const words = val.split(/\s+/);
      const firstNorm = normKey(words[0]);
      if (words.length === 1 && STOPWORDS_PESSOA.has(firstNorm)) continue;
      if (words.every(w => STOPWORDS_PESSOA.has(normKey(w)) || CONECTORES_NOME.has(normKey(w)))) continue;
      const offset = m.index + m[0].indexOf(m[1]);
      const temPrenome = PRENOMES_BR.has(firstNorm);
      const score = temPrenome || words.length >= 2 ? 0.90 : 0.78;
      addMatch("PESSOA", offset, offset + val.length, val, score, "rotulo-ptbr");
    }

    // 2. Análise baseada em tokens: prenomes do léxico + contexto natural em PT-BR
    const tokens = extrairTokens(text);
    const GATILHOS_ANTERIORES = new Set([
      "com", "para", "por", "pelo", "pela", "foi", "era", "sou", "chamo", "chama", "chamado", "chamada",
      "falei", "conversei", "liguei", "avisei", "enviei", "procure", "procurar", "perguntar",
      "perguntou", "disse", "informou", "respondeu", "aprovado", "atendido", "atendida",
      "solicitou", "enviou", "assinou", "ola", "oi", "prezado", "prezada", "caro", "cara",
      "obrigado", "obrigada", "senhor", "senhora", "doutor", "doutora", "amigo", "amiga",
      "colega", "gerente", "gestor", "diretor", "diretora", "coordenador", "coordenadora",
      "supervisor", "supervisora", "analista", "cliente", "titular", "responsavel"
    ]);
    // Gatilhos conservadores para nomes escritos em caixa baixa ("conversei com maria")
    const GATILHOS_MINUSCULOS = new Set([
      "com", "para", "por", "falei", "conversei", "liguei", "avisei", "enviei",
      "procurei", "contatei", "chamei", "oi", "ola", "prezado", "prezada", "obrigado", "obrigada"
    ]);
    const GATILHOS_COMPOSTOS_DE = new Set([
      "departamento", "equipe", "time", "setor", "sala", "mesa", "conta", "cartao", "cpf",
      "email", "telefone", "contato", "chamado", "pedido", "ficha", "cadastro", "nome",
      "dados", "prontuario", "relatorio", "aprovacao", "assinatura", "parte", "favor"
    ]);
    const SUBSTANTIVOS_IDENTIFICACAO = new Set([
      "nome", "titular", "responsavel", "cliente", "analista", "solicitante", "contato",
      "autor", "gerente", "gestor", "diretor", "diretora", "paciente", "usuario",
      "remetente", "destinatario", "colaborador", "funcionario", "aqui"
    ]);
    const CONTEXTO_NAO_PESSOAL = new Set([
      "empresa", "companhia", "organizacao", "cidade", "municipio", "estado", "pais",
      "regiao", "bairro", "rua", "avenida", "projeto", "sistema", "produto", "servico",
      "portal", "aplicativo", "plataforma", "servidor", "banco"
    ]);
    const VERBOS_LOCALIZACAO = new Set(["moro", "mora", "morava", "vivo", "vive", "resido", "reside", "sede", "fica", "localizada", "localizado"]);

    function ehVerboLigacao(tkObj) {
      if (!tkObj) return false;
      // Exige "é" com acento para não confundir com a conjunção "e"
      if (tkObj.word.toLowerCase() === "é") return true;
      return tkObj.norm === "foi" || tkObj.norm === "era" || tkObj.norm === "sera";
    }

    function temContextoNaoPessoal(idx) {
      if (idx <= 0) return false;
      const p1 = tokens[idx - 1];
      const gap1 = text.slice(p1.end, tokens[idx].start);
      if (!/^[ \t,:;\-]+$/.test(gap1)) return false;
      if (CONTEXTO_NAO_PESSOAL.has(p1.norm)) return true;
      if (idx >= 2) {
        const p2 = tokens[idx - 2];
        if ((p1.norm === "em" || p1.norm === "no" || p1.norm === "na" || p1.norm === "de") && VERBOS_LOCALIZACAO.has(p2.norm)) {
          return true;
        }
        if ((p1.norm === "da" || p1.norm === "do" || p1.norm === "de") && CONTEXTO_NAO_PESSOAL.has(p2.norm)) {
          return true;
        }
      }
      return false;
    }

    function temContextoIdentificacaoCopulativo(idx) {
      if (idx < 2) return false;
      // Permite artigo opcional ("o"/"a") imediatamente antes do nome
      let verbIdx = idx - 1;
      const gapImmediate = text.slice(tokens[verbIdx].end, tokens[idx].start);
      if (!/^[ \t]+$/.test(gapImmediate)) return false;
      if (tokens[verbIdx].norm === "o" || tokens[verbIdx].norm === "a") {
        verbIdx--;
        if (verbIdx < 1) return false;
        const gapArt = text.slice(tokens[verbIdx].end, tokens[verbIdx + 1].start);
        if (!/^[ \t]+$/.test(gapArt)) return false;
      }
      if (!ehVerboLigacao(tokens[verbIdx])) return false;

      // Procura substantivo de identificação nos até 3 tokens anteriores ao verbo (mesma oração)
      // Bloqueia se houver substantivo não pessoal no caminho (ex.: "O nome do sistema é Portal")
      const minLookback = Math.max(0, verbIdx - 3);
      for (let k = verbIdx - 1; k >= minLookback; k--) {
        const gapBetween = text.slice(tokens[k].end, tokens[k + 1].start);
        if (/[.!?;:\n]/.test(gapBetween)) break;
        if (CONTEXTO_NAO_PESSOAL.has(tokens[k].norm)) return false;
        if (SUBSTANTIVOS_IDENTIFICACAO.has(tokens[k].norm)) return true;
      }
      return false;
    }

    for (let i = 0; i < tokens.length; i++) {
      const tk = tokens[i];
      if (STOPWORDS_PESSOA.has(tk.norm)) continue;

      const ehPrenome = PRENOMES_BR.has(tk.norm);
      if (!ehPrenome) continue;

      // Nome em caixa baixa: só aceita após gatilho forte de contexto pessoal
      // (ex.: "conversei com maria"), com confiança menor e revisão recomendada.
      if (!ehPalavraCapitalizada(tk.word)) {
        if (i === 0) continue;
        const prevLower = tokens[i - 1];
        const gapLower = text.slice(prevLower.end, tk.start);
        if (!/^[ \t]+$/.test(gapLower)) continue;
        if (!GATILHOS_MINUSCULOS.has(prevLower.norm)) continue;

        let fimLower = i;
        let jLower = i + 1;
        while (jLower < tokens.length && (jLower - i) <= 3) {
          const betweenLower = text.slice(tokens[jLower - 1].end, tokens[jLower].start);
          if (!/^[ \t]+$/.test(betweenLower)) break;
          if (!SOBRENOMES_BR.has(tokens[jLower].norm)) break;
          fimLower = jLower;
          jLower++;
        }

        const fimSpanLower = tokens[fimLower].end;
        addMatch(
          "PESSOA",
          tk.start,
          fimSpanLower,
          text.slice(tk.start, fimSpanLower),
          fimLower > i ? 0.76 : 0.72,
          "lexico-minusculo-ptbr"
        );
        i = fimLower;
        continue;
      }

      // Tentar expandir para nome composto (ex.: "Maria Clara Souza", "João da Silva")
      let endIdx = i;
      let temSobrenome = false;
      let j = i + 1;
      while (j < tokens.length && (j - i) <= 4) {
        const between = text.slice(tokens[j - 1].end, tokens[j].start);
        if (!/^[ \t]+$/.test(between)) break;

        const cand = tokens[j];
        if (CONECTORES_NOME.has(cand.norm)) {
          // Só aceita conector se a palavra seguinte for capitalizada e não stopword
          if (j + 1 < tokens.length) {
            const afterConn = text.slice(cand.end, tokens[j + 1].start);
            if (/^[ \t]+$/.test(afterConn) && ehPalavraCapitalizada(tokens[j + 1].word) && !STOPWORDS_PESSOA.has(tokens[j + 1].norm)) {
              j++;
              continue;
            }
          }
          break;
        }
        if (ehPalavraCapitalizada(cand.word) && !STOPWORDS_PESSOA.has(cand.norm)) {
          if (SOBRENOMES_BR.has(cand.norm) || PRENOMES_BR.has(cand.norm)) {
            temSobrenome = true;
          }
          endIdx = j;
          j++;
        } else {
          break;
        }
      }

      const spanStart = tk.start;
      const spanEnd = tokens[endIdx].end;
      const spanVal = text.slice(spanStart, spanEnd);
      const multiPalavra = endIdx > i;

      // Caso 2a: Nome + sobrenome (em qualquer posição)
      if (multiPalavra) {
        const score = temSobrenome ? 0.90 : 0.82;
        addMatch("PESSOA", spanStart, spanEnd, spanVal, score, "lexico-composto");
        i = endIdx;
        continue;
      }

      // Bloqueia falso positivo em contexto organizacional/geográfico (ex.: "moro em Vitória", "empresa Clara")
      if (temContextoNaoPessoal(i)) continue;

      // Caso 2b: Nome isolado em contexto de identificação pessoal (ex.: "Meu nome é Carlos", "O titular da conta é a Ana")
      if (temContextoIdentificacaoCopulativo(i)) {
        addMatch("PESSOA", spanStart, spanEnd, spanVal, 0.82, "lexico-identificacao-ptbr");
        continue;
      }

      // Caso 2c: Primeiro nome isolado em frase natural PT-BR
      let contextoValido = false;
      if (i > 0) {
        const prev = tokens[i - 1];
        const gapPrev = text.slice(prev.end, tk.start);
        if (/^[ \t,:;\-]+$/.test(gapPrev)) {
          if (GATILHOS_ANTERIORES.has(prev.norm)) {
            contextoValido = true;
          } else if ((prev.norm === "de" || prev.norm === "da" || prev.norm === "do") && i >= 2) {
            const prev2 = tokens[i - 2];
            if (GATILHOS_COMPOSTOS_DE.has(prev2.norm)) {
              contextoValido = true;
            }
          } else if ((prev.norm === "o" || prev.norm === "a") && i >= 2) {
            const prev2 = tokens[i - 2];
            if (GATILHOS_ANTERIORES.has(prev2.norm)) {
              contextoValido = true;
            }
          }
        }
      }

      // Também aceita sujeito seguido de verbo de ação comum (ex.: "Maria enviou...", "João confirmou...")
      if (!contextoValido && i + 1 < tokens.length) {
        const next = tokens[i + 1];
        const gapNext = text.slice(tk.end, next.start);
        const VERBOS_PESSOA = new Set([
          "disse", "falou", "enviou", "solicitou", "confirmou", "aprovou", "ligou", "avisou",
          "informou", "respondeu", "assinou", "pediu", "recebeu", "abriu", "fechou", "atendeu",
          "trabalha", "mora", "nasceu", "estava", "estara", "veio", "saiu", "entrou"
        ]);
        if (/^[ \t]+$/.test(gapNext) && VERBOS_PESSOA.has(next.norm)) {
          contextoValido = true;
        }
      }

      if (contextoValido) {
        addMatch("PESSOA", spanStart, spanEnd, spanVal, 0.80, "lexico-contexto-ptbr");
      }
    }
  }

  // ==================== MOTOR PRINCIPAL DE DETECÇÃO ====================

  function detect(text, options = {}) {
    if (typeof text !== "string") {
      throw new TypeError("Detector recebeu entrada inválida (esperado string).");
    }

    const enabledSet = options.enabledEntities instanceof Set
      ? options.enabledEntities
      : new Set(ENTITIES.filter(e => e.defaultOn).map(e => e.id));
    const customTermsRaw = typeof options.customTerms === "string" ? options.customTerms : "";

    const originalText = text;
    const view = construirVisaoNormalizada(originalText);
    const scanText = view.text;
    const results = [];

    function addRawMatch(entity, start, end, value, score, source) {
      if (!enabledSet.has(entity)) return;
      if (start < 0 || end <= start || end > originalText.length) return;
      if (!value) return;
      results.push({ entity, start, end, value, score, source: source || "regex" });
    }

    // Recebe índices no texto normalizado e devolve o trecho exato do texto original.
    function addMatch(entity, start, end, _value, score, source) {
      if (start < 0 || end <= start || start >= view.inicios.length || end > view.fins.length) return;
      const inicioOriginal = view.inicios[start];
      const fimOriginal = view.fins[end - 1];
      if (inicioOriginal === undefined || fimOriginal === undefined || fimOriginal <= inicioOriginal) return;
      addRawMatch(
        entity,
        inicioOriginal,
        fimOriginal,
        originalText.slice(inicioOriginal, fimOriginal),
        score,
        source
      );
    }

    // Endereço consome o restante da linha (até fim de frase) e exige número.
    // Cobre logradouros clássicos, quadras/setores (ex.: SQN 204) e o rótulo
    // explícito "Endereço:", que aceita formatos não previstos pelos prefixos.
    function scanEnderecos() {
      if (!enabledSet.has("ENDERECO")) return;

      function addEndereco(inicio, bruto) {
        let val = bruto;
        const corteFrase = /\.\s+[A-ZÁÀÂÃÉÈÊÍÏÓÔÕÖÚÇ]/.exec(val);
        if (corteFrase) val = val.slice(0, corteFrase.index);
        val = val.replace(/[\s.;,]+$/, "");
        if (!/\d/.test(val)) return;
        if (!/[A-Za-zÀ-ÿ]/.test(val)) return;
        // "Endereço CEP ...", "Endereço IP ..." etc. são rótulos de outra entidade.
        if (/^(?:CEP|IP|CPF|CNPJ|RG|CNH|PIS|E-?mail|Telefone|Tel|WhatsApp)\b/i.test(val)) return;
        addMatch("ENDERECO", inicio, inicio + val.length, val, 0.995, "regex-endereco");
      }

      const prefixos = /\b(?:Rua|R\.|Avenida|Av\.|Alameda|Al\.|Travessa|Tv\.|Pra[çc]a|Rodovia|Rod\.|Estrada|Estr\.|Largo|Viela|Servid[ãa]o|Passagem|Beco|Quadra|Qd\.|Conjunto|Cj\.|Loteamento|Condom[íi]nio|Ch[áa]cara|S[íi]tio|Fazenda|Vila|Jardim|Parque|SQN|SQS|SQSW|SCLN|SCLS|SCN|SCS|SHN|SHS|SHIN|SHIS|SHCS|QNM|QNN|QNS|QNR|QMSW|QMS|CLN|CLS|EQN|EQS|EQL|EQI|SMPW|SAAN)[ \t]+[^\n]{2,300}/gi;
      let m;
      while ((m = prefixos.exec(scanText)) !== null) {
        addEndereco(m.index, m[0]);
      }

      const rotulo = /\bEndere[çc]o(?:[ \t]+(?:[ée]|e))?[ \t]*[:#-]?[ \t]*([^\n]{5,300})/gi;
      while ((m = rotulo.exec(scanText)) !== null) {
        addEndereco(m.index + m[0].indexOf(m[1]), m[1]);
      }
    }

    function scanRegex(entity, regex, scoreFn, source) {
      if (!enabledSet.has(entity)) return;
      regex.lastIndex = 0;
      let m;
      while ((m = regex.exec(scanText)) !== null) {
        if (m[0].length === 0) {
          regex.lastIndex++;
          continue;
        }
        const val = m[1] !== undefined ? m[1] : m[0];
        const offset = m[1] !== undefined ? m.index + m[0].indexOf(m[1]) : m.index;
        const score = typeof scoreFn === "function" ? scoreFn(val, m) : scoreFn;
        if (score > 0) addMatch(entity, offset, offset + val.length, val, score, source);
      }
    }

    // 1. E-mail (inclusive forma ofuscada "maria [arroba] empresa.com")
    scanRegex("EMAIL", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, 0.96, "regex-email");
    scanRegex("EMAIL", /\b[A-Za-z0-9._%+-]+[ \t]*[\[\(][ \t]*(?:arroba|at)[ \t]*[\]\)][ \t]*[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gi, 0.90, "regex-email-ofuscado");

    // 2. CNPJ (estritamente validado matematicamente, com ou sem máscara)
    scanRegex("CNPJ", /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, v => (validarCNPJ(v) ? 0.99 : 0), "checksum-cnpj");
    scanRegex("CNPJ", /\b\d{2}[ \t]\d{3}[ \t]\d{3}[ \t]\d{4}[ \t]\d{2}\b/g, v => (validarCNPJ(v) ? 0.96 : 0), "checksum-cnpj");
    scanRegex("CNPJ", /\b\d{14}\b/g, v => (validarCNPJ(v) ? 0.93 : 0), "checksum-cnpj");

    // 3. CPF (estritamente validado matematicamente, com ou sem máscara)
    scanRegex("CPF", /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, v => (validarCPF(v) ? 0.99 : 0), "checksum-cpf");
    scanRegex("CPF", /\b\d{3}[ \t]\d{3}[ \t]\d{3}[ \t]\d{2}\b/g, v => (validarCPF(v) ? 0.97 : 0), "checksum-cpf");
    scanRegex("CPF", /\b\d{11}\b/g, v => (validarCPF(v) ? 0.95 : 0), "checksum-cpf");

    // 4. Cartão de Crédito (validação Luhn obrigatória)
    scanRegex("CARTAO", /\b(?:\d[ -]*?){13,19}\b/g, v => {
      const digits = v.replace(/\D/g, "");
      if (digits.length < 13 || digits.length > 19) return 0;
      return validarLuhn(digits) ? 0.97 : 0;
    }, "luhn-cartao");

    // 5. Telefone brasileiro (com e sem máscara) e internacional
    scanRegex("TELEFONE", /(?:^|[^\d])((?:\+55[ \t]?)?(?:\(\d{2}\)[ \t]?|\d{2}[ \t])(?:9\d{4}|\d{4})[-\s]?\d{4})\b/g, v => {
      const d = v.replace(/\D/g, "");
      const semPais = d.length > 11 && d.startsWith("55") ? d.slice(2) : d;
      return DDDS_BR.has(parseInt(semPais.slice(0, 2), 10)) ? 0.91 : 0.70;
    }, "regex-tel-br");
    // Celular sem máscara: 11 dígitos com DDD válido e nono dígito 9.
    scanRegex("TELEFONE", /\b\d{2}9\d{8}\b/g, v => (DDDS_BR.has(parseInt(v.slice(0, 2), 10)) ? 0.86 : 0), "regex-tel-br-sem-mascara");
    scanRegex("TELEFONE", /\+(?!55\b)\d{1,3}[ \t.-]?(?:\(?\d{1,4}\)?[ \t.-]?){2,4}\d{2,4}\b/g, v => {
      const digits = v.replace(/\D/g, "");
      return digits.length >= 9 && digits.length <= 15 ? 0.89 : 0;
    }, "regex-tel-intl");

    // 6. Documentos com contexto (RG, CNH, PIS, matrícula, conselhos profissionais)
    scanRegex("DOCUMENTO", /\b(?:RG|CNH|PIS|PASEP|NIT|Passaporte|Matr[íi]cula|Registro|Inscri[çc][ãa]o|OAB|CRM|CREA)[ \t]*[:#\-]?[ \t]*([A-Z0-9.\-\/]{4,18})\b/gi, 0.95, "contexto-doc");

    // 7. Data de nascimento com contexto e data válida
    scanRegex("DATA_NASC", /\b(?:nasc(?:imento|ido|ida|eu|er|eram|i)?(?![A-Za-zÀ-ÿ])|DN|data\s+de\s+nascimento)[ \t]*(?:em|:|-)?[ \t]*(\d{2}\/\d{2}\/\d{4})\b/gi, v => (validarDataBR(v) ? 0.90 : 0), "contexto-data");

    // 8. Número de processo judicial (padrão CNJ)
    scanRegex("PROCESSO", /\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/g, v => (validarProcessoCNJ(v) ? 0.94 : 0), "regex-processo-cnj");

    // 9. CEP
    scanRegex("CEP", /\b(?:CEP[ \t]*[:#\-]?[ \t]*)?(\d{5}-\d{3})\b/gi, 0.85, "regex-cep");

    // 10. Endereço (logradouro + restante da linha contendo número)
    scanEnderecos();

    // 11. Endereço IPv4 e IPv6
    scanRegex("IP", /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, 0.90, "regex-ipv4");
    scanRegex("IP", /(?:^|[^\w:])((?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:|(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,5}(?::[0-9a-fA-F]{1,4}){1,2}|(?:[0-9a-fA-F]{1,4}:){1,4}(?::[0-9a-fA-F]{1,4}){1,3}|(?:[0-9a-fA-F]{1,4}:){1,3}(?::[0-9a-fA-F]{1,4}){1,4}|(?:[0-9a-fA-F]{1,4}:){1,2}(?::[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:(?::[0-9a-fA-F]{1,4}){1,6}|:(?::[0-9a-fA-F]{1,4}){1,7})(?=$|[^\w:])/g, 0.88, "regex-ipv6");

    // 12. Placa de veículo BR (Mercosul e antiga)
    scanRegex("PLACA", /\b[A-Z]{3}-?\d[A-Z0-9]\d{2}\b/g, 0.83, "regex-placa");

    // 13. Tokens, chaves de API, JWT e credenciais
    scanRegex("CREDENCIAL", /\b(?:sk[_-][A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g, 0.97, "regex-token");
    scanRegex("CREDENCIAL", /\bBearer[ \t]+([A-Za-z0-9._\-]{16,})\b/gi, 0.95, "regex-bearer");
    // Aceita qualificadores entre a palavra-chave e o separador ("senha temporaria: ...").
    scanRegex("CREDENCIAL", /\b(?:senha|password|passwd|api[ _-]?key|secret|access[ _-]?token|token)\b(?:[ \t]+[A-Za-zÀ-ÿ]+){0,3}[ \t]*[:=][ \t]*(?:Bearer[ \t]+)?([^\s,;]{6,})/gi, 0.93, "contexto-credencial");
    scanRegex("CREDENCIAL", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]{0,16384}?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, 0.99, "regex-chave-privada");

    // 14. Nomes de Pessoas em PT-BR
    if (enabledSet.has("PESSOA")) {
      detectarPessoasPTBR(scanText, addMatch);
    }

    // 15. Termos personalizados
    if (enabledSet.has("CUSTOM") && customTermsRaw.trim()) {
      const terms = customTermsRaw.split(",").map(s => s.trim()).filter(s => s.length >= 2);
      for (const term of terms) {
        const termNorm = construirVisaoNormalizada(term).text;
        if (!termNorm) continue;
        const escaped = termNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        scanRegex("CUSTOM", new RegExp(escaped, "gi"), 0.99, "custom-term");
      }
    }

    // 16. Provedores NER locais opcionais (índices no texto original, sem remapeamento)
    for (const provider of nerProviders) {
      const extra = provider(originalText) || [];
      for (const item of extra) {
        if (item && typeof item.start === "number" && typeof item.end === "number") {
          addRawMatch(
            item.entity || "PESSOA",
            item.start,
            item.end,
            originalText.slice(item.start, item.end),
            item.score || 0.85,
            "ner-local"
          );
        }
      }
    }

    // Resolução de sobreposições: maior score -> maior extensão -> menor início
    results.sort((a, b) =>
      (b.score - a.score) ||
      ((b.end - b.start) - (a.end - a.start)) ||
      (a.start - b.start)
    );

    const accepted = [];
    for (const r of results) {
      const overlaps = accepted.some(a => !(r.end <= a.start || r.start >= a.end));
      if (!overlaps) accepted.push(r);
    }
    accepted.sort((a, b) => a.start - b.start);
    return accepted;
  }

  ns.Detector = {
    ENTITIES,
    detect,
    validarCPF,
    validarCNPJ,
    validarLuhn,
    validarDataBR,
    validarProcessoCNJ,
    registerNerProvider,
    clearNerProviders
  };
})(typeof window !== "undefined" ? window : globalThis);
