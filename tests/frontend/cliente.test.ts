import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  enviarImagem,
  enviarTextos,
  ErroApi,
  type Leitura,
  type MotivoErroApi,
} from "../../frontend/src/api/cliente";
import type { CodigoLido } from "../../frontend/src/camera/decodificador";
import {
  FORMATOS_CODIGO,
  ROTA_LEITURA_IMAGEM,
  ROTA_LEITURA_TEXTOS,
  TEMPO_LIMITE_IMAGEM_MS,
  TEMPO_LIMITE_TEXTO_MS,
} from "../../frontend/src/config";

// Vai em tudo o que é enviado e recebido, e não pode aparecer em nenhum erro.
const SEGREDO = "segredo-ficticio";
const CODIGO = { texto: `Olá, "São João"! 🎉\r\n\\${SEGREDO}`, formato: "qr_code" } as const;
const IMAGEM = new Blob([SEGREDO], { type: "image/webp" });

// Saída da API real para dados fictícios, obtida com o `TestClient`.
const LEITURAS: Leitura[] = [
  { texto: 'Olá, São João! 🎉\n"aspas"', formato: "qr_code", tipo: "texto", dados: null },
  {
    texto: "https://exemplo.test/pagina?a=1",
    formato: "qr_code",
    tipo: "link",
    dados: {
      endereco: "https://exemplo.test/pagina?a=1",
      dominio: "exemplo.test",
      dominio_punycode: null,
    },
  },
  {
    texto: "WIFI:T:WPA;S:Rede Fictícia;P:senha-ficticia;;",
    formato: "qr_code",
    tipo: "wifi",
    dados: { rede: "Rede Fictícia", seguranca: "WPA", senha: "senha-ficticia" },
  },
  {
    texto:
      "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:José Fictício\r\nTEL:+5500000000000\r\n" +
      "EMAIL:jose@exemplo.test\r\nEND:VCARD",
    formato: "qr_code",
    tipo: "contato",
    dados: {
      nome: "José Fictício",
      telefones: ["+5500000000000"],
      emails: ["jose@exemplo.test"],
    },
  },
  {
    texto: "00020126180014br.gov.bcb.pix530398654071234.565903Ana6004Vila6304DC38",
    formato: "qr_code",
    tipo: "pix",
    dados: { recebedor: "Ana", cidade: "Vila", valor: "1234.56" },
  },
  {
    texto: "00193373700000001000500940144816060680935031",
    formato: "itf",
    tipo: "boleto",
    dados: {
      codigo: "00193373700000001000500940144816060680935031",
      linha_digitavel: "00190500954014481606906809350314337370000000100",
    },
  },
];

// Um por leitura, porque o cliente recusa quantidades diferentes.
const CODIGOS = LEITURAS.map((_, indice) => ({
  ...CODIGO,
  texto: `${CODIGO.texto} ${indice}`,
}));

const ENVIOS = [
  {
    nome: "textos",
    enviar: (sinal?: AbortSignal) => enviarTextos(CODIGOS, sinal),
    rota: ROTA_LEITURA_TEXTOS,
    tipo: "application/json",
    limite: TEMPO_LIMITE_TEXTO_MS,
  },
  {
    nome: "imagem",
    enviar: (sinal?: AbortSignal) => enviarImagem(IMAGEM, sinal),
    rota: ROTA_LEITURA_IMAGEM,
    tipo: "image/webp",
    limite: TEMPO_LIMITE_IMAGEM_MS,
  },
];

const METODOS_CONSOLE = ["debug", "info", "log", "warn", "error"] as const;

const fetchFalso = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchFalso.mockReset());
  for (const metodo of METODOS_CONSOLE) vi.spyOn(console, metodo).mockImplementation(() => {});
});

afterEach(() => {
  const registros = METODOS_CONSOLE.flatMap((metodo) => vi.mocked(console[metodo]).mock.calls);
  const pendentes = vi.getTimerCount();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(registros).toEqual([]);
  expect(pendentes).toBe(0);
});

const responder = (corpo: BodyInit | null, status = 200) =>
  fetchFalso.mockImplementation(async () => new Response(corpo, { status }));
const responderJson = (corpo: unknown, status = 200) => responder(JSON.stringify(corpo), status);

const obterSinalDoFetch = () => fetchFalso.mock.lastCall![1]!.signal!;

/** Como o `fetch` real, só termina se o sinal recebido for abortado. */
const nuncaResponder = () =>
  fetchFalso.mockImplementation(
    (_rota, opcoes) =>
      new Promise((_resolver, rejeitar) => {
        const sinal = opcoes!.signal!;
        sinal.addEventListener("abort", () => rejeitar(sinal.reason));
      }),
  );

/** Entrega o status e parte do corpo; o resto falha com `falha` ou fica à espera do sinal. */
const responderPelaMetade = (status: number, falha?: Error) =>
  fetchFalso.mockImplementation(async (_rota, opcoes) => {
    const sinal = opcoes!.signal!;
    const corpo = new ReadableStream({
      start(controle) {
        controle.enqueue(new TextEncoder().encode(`{"leituras":[{"texto":"${SEGREDO}`));
        if (falha) controle.error(falha);
        else sinal.addEventListener("abort", () => controle.error(sinal.reason));
      },
    });
    return new Response(corpo, { status });
  });

/** O navegador esconde status, corpo e destino do redirecionamento não seguido. */
const responderRedirecionamento = () =>
  fetchFalso.mockImplementation(async () =>
    Object.defineProperty(Response.error(), "type", { value: "opaqueredirect" }),
  );

/** Reúne tudo o que o erro carrega, inclusive o que não é enumerável. */
function listarConteudo(valor: unknown): string {
  if (typeof valor !== "object" || valor === null) return String(valor);
  return Reflect.ownKeys(valor)
    .map((chave) => `${String(chave)}: ${listarConteudo(Reflect.get(valor, chave))}`)
    .join("\n");
}

const capturarFalha = (promessa: Promise<unknown>): Promise<unknown> =>
  promessa.then(
    () => expect.unreachable("A chamada deveria falhar"),
    (erro: unknown) => erro,
  );

async function conferirErro(promessa: Promise<unknown>, motivo: MotivoErroApi) {
  const erro = await capturarFalha(promessa);
  if (!(erro instanceof ErroApi)) throw erro;
  expect(erro).toMatchObject({ name: "ErroApi", motivo });
  expect(erro.message.trim()).not.toBe("");
  expect(erro.cause).toBeUndefined();
  expect(listarConteudo(erro)).not.toContain(SEGREDO);
  expect(fetchFalso).toHaveBeenCalledOnce();
  return erro.message;
}

describe("envio", () => {
  test.each(ENVIOS)("$nome segue para a rota da API", async ({ enviar, rota, tipo }) => {
    responderJson({ leituras: LEITURAS });
    await enviar();

    expect(fetchFalso).toHaveBeenCalledOnce();
    const [endereco, opcoes] = fetchFalso.mock.lastCall!;
    expect(endereco).toBe(rota);
    expect(opcoes).toMatchObject({ method: "POST", cache: "no-store", redirect: "manual" });
    expect([...new Headers(opcoes!.headers)]).toEqual([["content-type", tipo]]);
    // O conteúdo só pode ir no corpo.
    expect(listarConteudo({ ...opcoes, body: null, signal: null })).not.toContain(SEGREDO);
  });

  test("vários códigos vão em uma só requisição, na ordem, só com texto e formato", async () => {
    const codigos: CodigoLido[] = [
      CODIGO,
      { texto: "7891234567895", formato: "ean_13" },
      { texto: " 00193373700000001000500940144816060680935031 ", formato: "itf" },
    ];
    responderJson({ leituras: LEITURAS.slice(0, codigos.length) });
    const cantos = Array(4).fill({ x: 1, y: 2 });
    await enviarTextos(codigos.map((codigo) => ({ ...codigo, cantos, tipo: "link" })));

    expect(fetchFalso).toHaveBeenCalledOnce();
    const { body } = fetchFalso.mock.lastCall![1]!;
    expect(JSON.parse(body as string)).toStrictEqual({ codigos });
  });

  test("imagem é o próprio corpo, sem formulário", async () => {
    responderJson({ leituras: [] });
    await enviarImagem(IMAGEM);

    expect(fetchFalso.mock.lastCall![1]!.body).toBe(IMAGEM);
  });
});

describe("sucesso", () => {
  test.each([
    ...LEITURAS.map((leitura) => ({ caso: leitura.tipo, leituras: [leitura] })),
    { caso: "várias leituras", leituras: LEITURAS },
    {
      caso: "todos os formatos",
      leituras: FORMATOS_CODIGO.map((formato) => ({ ...LEITURAS[0], formato })),
    },
  ])("devolve sem alteração: $caso", async ({ leituras }) => {
    responderJson({ leituras });

    await expect(enviarImagem(IMAGEM)).resolves.toStrictEqual(leituras);
    await expect(enviarTextos(leituras)).resolves.toStrictEqual(leituras);
  });

  test("imagem sem nenhum código devolve lista vazia", async () => {
    responderJson({ leituras: [] });

    await expect(enviarImagem(IMAGEM)).resolves.toStrictEqual([]);
  });
});

const STATUS_E_MOTIVOS: [number, MotivoErroApi][] = [
  [413, "imagem_grande"],
  [415, "tipo_nao_aceito"],
  [422, "conteudo_invalido"],
  [429, "muitas_tentativas"],
  [500, "servidor"],
  [502, "servidor"],
  [503, "servidor"],
  [403, "servidor"],
  [404, "servidor"],
];

/** Mensagem usada quando a resposta não explica nada. */
async function obterMensagemPadrao(status: number, motivo: MotivoErroApi) {
  responder("", status);
  const mensagem = await conferirErro(enviarImagem(IMAGEM), motivo);
  fetchFalso.mockReset();
  return mensagem;
}

describe("erros da API", () => {
  // Códigos e mensagens reais da API.
  test.each<[number, MotivoErroApi, string, string, string]>([
    [
      413,
      "imagem_grande",
      "imagem_grande",
      "A imagem passa do limite de 4 MB. Envie uma imagem menor.",
      "",
    ],
    [
      415,
      "tipo_nao_aceito",
      "tipo_nao_aceito",
      "Tipo de arquivo não aceito. Formatos aceitos: JPEG, PNG, WEBP.",
      "",
    ],
    [
      422,
      "conteudo_invalido",
      "imagem_invalida",
      "A imagem tem dimensões maiores que o permitido.",
      " Escolha outra imagem.",
    ],
  ])("%i usa a mensagem da API", async (status, motivo, codigo, mensagem, orientacao) => {
    responderJson({ codigo, mensagem, detalhe: SEGREDO }, status);

    expect(await conferirErro(enviarImagem(IMAGEM), motivo)).toBe(mensagem + orientacao);
  });

  describe.each(STATUS_E_MOTIVOS)("%i", (status, motivo) => {
    // Sempre um código que existe na API, mas que não combina com o status.
    const codigoTrocado = status === 413 ? "tipo_nao_aceito" : "imagem_grande";
    const mensagem = `Mensagem com ${SEGREDO}`;

    test.each([
      ["HTML", `<!doctype html><h1>${SEGREDO}</h1>`],
      ["JSON incompleto", `{"codigo":"${SEGREDO}`],
      ["JSON nulo", "null"],
      ["JSON em lista", JSON.stringify([{ codigo: codigoTrocado, mensagem }])],
      ["JSON de outro formato", JSON.stringify({ error: { code: status, message: SEGREDO } })],
      ["código de outro status", JSON.stringify({ codigo: codigoTrocado, mensagem })],
      ["código genérico", JSON.stringify({ codigo: "entrada_invalida", mensagem })],
      ["código desconhecido", JSON.stringify({ codigo: "servidor", mensagem })],
      ["leituras válidas", JSON.stringify({ leituras: LEITURAS })],
    ])("usa a mensagem própria se o corpo for %s", async (_caso, corpo) => {
      const padrao = await obterMensagemPadrao(status, motivo);
      responder(corpo, status);

      expect(await conferirErro(enviarImagem(IMAGEM), motivo)).toBe(padrao);
    });
  });

  test.each<[number, MotivoErroApi, string]>([
    [413, "imagem_grande", "imagem_grande"],
    [415, "tipo_nao_aceito", "tipo_nao_aceito"],
    [422, "conteudo_invalido", "imagem_invalida"],
  ])("%i usa a mensagem própria se a da API não servir", async (status, motivo, codigo) => {
    const padrao = await obterMensagemPadrao(status, motivo);

    for (const mensagem of [undefined, null, 1, "", " \n", [SEGREDO], { texto: SEGREDO }]) {
      fetchFalso.mockReset();
      responderJson({ codigo, mensagem }, status);
      expect(await conferirErro(enviarImagem(IMAGEM), motivo)).toBe(padrao);
    }
  });

  test("redirecionamento não seguido é falha do servidor", async () => {
    responderRedirecionamento();

    await conferirErro(enviarTextos([CODIGO]), "servidor");
  });

  test("cada motivo tem a própria mensagem", async () => {
    const mensagens = new Map<MotivoErroApi, string>();
    for (const [status, motivo] of STATUS_E_MOTIVOS) {
      mensagens.set(motivo, await obterMensagemPadrao(status, motivo));
    }

    fetchFalso.mockRejectedValue(new TypeError("Failed to fetch"));
    mensagens.set("sem_conexao", await conferirErro(enviarTextos([CODIGO]), "sem_conexao"));

    fetchFalso.mockReset();
    nuncaResponder();
    const esgotada = conferirErro(enviarTextos([CODIGO]), "tempo_esgotado");
    await vi.advanceTimersByTimeAsync(TEMPO_LIMITE_TEXTO_MS);
    mensagens.set("tempo_esgotado", await esgotada);

    expect(mensagens.size).toBe(7);
    expect(new Set(mensagens.values()).size).toBe(7);
  });
});

describe("200 inválido", () => {
  const TEXTO = { texto: SEGREDO, formato: "qr_code", tipo: "texto", dados: null };
  const LINK = { ...LEITURAS[1], texto: SEGREDO };
  const { dados: _dados, ...SEM_DADOS } = TEXTO;
  const comItem = (item: unknown) => JSON.stringify({ leituras: [item] });

  test.each<[string, string, number?]>([
    ["HTML", `<!doctype html><p>${SEGREDO}</p>`],
    ["vazio", ""],
    ["JSON cortado", comItem(TEXTO).slice(0, -2)],
    ["null", "null"],
    ["texto JSON", JSON.stringify(SEGREDO)],
    ["lista", JSON.stringify([TEXTO])],
    ["sem leituras", JSON.stringify({ texto: SEGREDO })],
    ["leituras nulas", JSON.stringify({ leituras: null })],
    ["leituras em objeto", JSON.stringify({ leituras: { 0: TEXTO, length: 1 } })],
    ["item nulo", comItem(null)],
    ["item em texto", comItem(SEGREDO)],
    ["texto ausente", comItem({ ...TEXTO, texto: undefined })],
    ["texto numérico", comItem({ ...TEXTO, texto: 1 })],
    ["formato ausente", comItem({ ...TEXTO, formato: undefined })],
    ["formato desconhecido", comItem({ ...TEXTO, formato: "aztec" })],
    ["tipo ausente", comItem({ ...TEXTO, tipo: undefined })],
    ["tipo desconhecido", comItem({ ...TEXTO, tipo: "evento" })],
    ["tipo em lista", comItem({ ...TEXTO, tipo: ["texto"] })],
    ["tipo toString", comItem({ ...LINK, tipo: "toString" })],
    ["tipo __proto__", comItem({ ...LINK, tipo: "__proto__" })],
    ["texto com dados", comItem({ ...TEXTO, dados: {} })],
    ["texto sem o campo dados", comItem(SEM_DADOS)],
    ["link com dados nulos", comItem({ ...LINK, dados: null })],
    ["link com dados em lista", comItem({ ...LINK, dados: [] })],
    ["link com dados em texto", comItem({ ...LINK, dados: SEGREDO })],
    ["só o último item inválido", JSON.stringify({ leituras: [TEXTO, LINK, {}] }), 3],
  ])("%s é falha do servidor", async (_caso, corpo, quantidade = 1) => {
    responder(corpo);
    await conferirErro(enviarImagem(IMAGEM), "servidor");

    // Com a quantidade certa de códigos, só o conteúdo inválido explica a recusa.
    fetchFalso.mockClear();
    await conferirErro(enviarTextos(CODIGOS.slice(0, quantidade)), "servidor");
  });

  test.each([
    ["nenhuma", 2, 0],
    ["uma a menos", 2, 1],
    ["uma a mais", 2, 3],
    ["várias para um só código", 1, 2],
  ])("leituras válidas em quantidade diferente da enviada: %s", async (_caso, enviados, recebidas) => {
    const leituras = Array(recebidas).fill(TEXTO);
    responderJson({ leituras });

    await conferirErro(enviarTextos(CODIGOS.slice(0, enviados)), "servidor");
    // Na imagem, a quantidade não é conhecida antes da resposta.
    await expect(enviarImagem(IMAGEM)).resolves.toStrictEqual(leituras);
  });
});

describe.each(ENVIOS)("rede e tempo limite: $nome", ({ enviar, limite }) => {
  const FALHA_REDE = new TypeError(`Failed to fetch ${SEGREDO}`, { cause: SEGREDO });

  test("falha de rede é falta de conexão", async () => {
    fetchFalso.mockRejectedValue(FALHA_REDE);

    await conferirErro(enviar(), "sem_conexao");
  });

  test.each<[number, MotivoErroApi]>([[200, "sem_conexao"], ...STATUS_E_MOTIVOS])(
    "corpo cortado com status %i é %s",
    async (status, motivo) => {
      responderPelaMetade(status, FALHA_REDE);

      await conferirErro(enviar(), motivo);
    },
  );

  test.each<[string, () => unknown, MotivoErroApi]>([
    ["à espera da resposta", nuncaResponder, "tempo_esgotado"],
    ["durante o corpo", () => responderPelaMetade(200), "tempo_esgotado"],
    ["durante o corpo de um erro", () => responderPelaMetade(413), "imagem_grande"],
  ])("só desiste no limite %s", async (_caso, simular, motivo) => {
    simular();
    const terminou = vi.fn();
    const conferencia = conferirErro(enviar().finally(terminou), motivo);

    await vi.advanceTimersByTimeAsync(limite - 1);
    expect(terminou).not.toHaveBeenCalled();
    expect(obterSinalDoFetch().aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(terminou).toHaveBeenCalledOnce();
    expect(obterSinalDoFetch().aborted).toBe(true);
    await conferencia;
  });

  test("o tempo da resposta e o do corpo são somados", async () => {
    responderPelaMetade(200);
    const entregar = fetchFalso.getMockImplementation()!;
    fetchFalso.mockImplementation(async (...argumentos) => {
      await new Promise((resolver) => setTimeout(resolver, limite - 1));
      return entregar(...argumentos);
    });
    const terminou = vi.fn();
    const conferencia = conferirErro(enviar().finally(terminou), "tempo_esgotado");

    await vi.advanceTimersByTimeAsync(limite);
    expect(terminou).toHaveBeenCalledOnce();
    await conferencia;
  });

  test("resposta logo antes do limite é aceita", async () => {
    fetchFalso.mockImplementation(async () => {
      await new Promise((resolver) => setTimeout(resolver, limite - 1));
      return new Response(JSON.stringify({ leituras: LEITURAS }));
    });
    const envio = enviar();

    await vi.advanceTimersByTimeAsync(limite - 1);
    await expect(envio).resolves.toStrictEqual(LEITURAS);
  });
});

/** Cria o controle e acompanha os ouvintes que ficaram no sinal dele. */
function criarControle() {
  const controle = new AbortController();
  const adicionar = vi.spyOn(controle.signal, "addEventListener");
  const remover = vi.spyOn(controle.signal, "removeEventListener");
  const conferirLimpeza = () => {
    const removidos = remover.mock.calls.map(([, ouvinte]) => ouvinte);
    expect(removidos).toEqual(adicionar.mock.calls.map(([, ouvinte]) => ouvinte));
    expect(vi.getTimerCount()).toBe(0);
  };
  return { controle, adicionar, conferirLimpeza };
}

describe.each(ENVIOS)("cancelamento: $nome", ({ enviar }) => {
  describe.each<[string, unknown]>([
    ["motivo padrão", undefined],
    ["erro próprio", new Error("saiu da tela")],
    ["texto próprio", "saiu da tela"],
  ])("com %s", (_motivo, motivo) => {
    test("já cancelado, não chama a API", async () => {
      const { controle, conferirLimpeza } = criarControle();
      controle.abort(motivo);

      expect(await capturarFalha(enviar(controle.signal))).toBe(controle.signal.reason);
      expect(fetchFalso).not.toHaveBeenCalled();
      conferirLimpeza();
    });

    test.each<[string, () => unknown]>([
      ["à espera da resposta", nuncaResponder],
      ["durante o corpo", () => responderPelaMetade(200)],
      ["durante o corpo de um erro", () => responderPelaMetade(500)],
    ])("%s", async (_momento, simular) => {
      simular();
      const { controle, conferirLimpeza } = criarControle();
      const falha = capturarFalha(enviar(controle.signal));
      await vi.advanceTimersByTimeAsync(0);
      expect(obterSinalDoFetch().aborted).toBe(false);

      controle.abort(motivo);
      expect(obterSinalDoFetch().aborted).toBe(true);
      expect(await falha).toBe(controle.signal.reason);
      expect(fetchFalso).toHaveBeenCalledOnce();
      conferirLimpeza();
    });

    test.each([
      ["de sucesso", 200],
      ["de erro", 500],
    ])("junto com o fim da resposta %s", async (_caso, status) => {
      const { controle, conferirLimpeza } = criarControle();
      const resposta = new Response(JSON.stringify({ leituras: LEITURAS }), { status });
      const lerTexto = resposta.text.bind(resposta);
      vi.spyOn(resposta, "text").mockImplementation(async () => {
        const texto = await lerTexto();
        controle.abort(motivo);
        return texto;
      });
      fetchFalso.mockResolvedValue(resposta);

      expect(await capturarFalha(enviar(controle.signal))).toBe(controle.signal.reason);
      conferirLimpeza();
    });
  });

  test.each<[string, () => unknown, MotivoErroApi | null]>([
    ["sucesso", () => responderJson({ leituras: LEITURAS }), null],
    ["erro da API", () => responder("", 500), "servidor"],
    ["falha de rede", () => fetchFalso.mockRejectedValue(new TypeError()), "sem_conexao"],
  ])("depois de %s, não tem efeito", async (_caso, simular, motivo) => {
    simular();
    const { controle, adicionar, conferirLimpeza } = criarControle();
    const envio = enviar(controle.signal);
    expect(adicionar).toHaveBeenCalled();
    if (motivo) await conferirErro(envio, motivo);
    else await expect(envio).resolves.toStrictEqual(LEITURAS);

    conferirLimpeza();
    controle.abort();
    expect(obterSinalDoFetch().aborted).toBe(false);
  });

  test("depois do tempo esgotado, deixa o sinal limpo", async () => {
    nuncaResponder();
    const { controle, conferirLimpeza } = criarControle();
    const conferencia = conferirErro(enviar(controle.signal), "tempo_esgotado");
    await vi.runAllTimersAsync();
    await conferencia;

    conferirLimpeza();
    expect(controle.signal.aborted).toBe(false);
  });
});
