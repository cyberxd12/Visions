import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { enviarImagem, enviarTexto, ErroApi, type Leitura } from "../../frontend/src/api/cliente";
import { App } from "../../frontend/src/App";
import type { CodigoLido } from "../../frontend/src/camera/decodificador";
import { reduzirImagem } from "../../frontend/src/imagem/reduzirImagem";
import { definirConexao, mudarConexao } from "./simularConexao";

type AoLer = (codigos: CodigoLido[]) => void;

/** Guarda o `aoLer` recebido do `App`, para entregar leituras sem simular a câmera. */
const camera = vi.hoisted(() => ({ aoLer: undefined as AoLer | undefined }));

// A tela continua a original, porque os testes das abas dependem do conteúdo dela.
vi.mock("../../frontend/src/camera/TelaCamera", async (importarOriginal) => {
  const { TelaCamera } =
    await importarOriginal<typeof import("../../frontend/src/camera/TelaCamera")>();
  return {
    TelaCamera: (props: Parameters<typeof TelaCamera>[0]) => {
      camera.aoLer = props.aoLer;
      return <TelaCamera {...props} />;
    },
  };
});

// Mantém o `ErroApi` original, que o `App` reconhece com `instanceof`.
vi.mock("../../frontend/src/api/cliente", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("../../frontend/src/api/cliente")>()),
  enviarTexto: vi.fn(),
  enviarImagem: vi.fn(),
}));

// O jsdom não decodifica imagens.
vi.mock("../../frontend/src/imagem/reduzirImagem", () => ({ reduzirImagem: vi.fn() }));

type Envio = {
  codigo: CodigoLido;
  sinal: AbortSignal;
  responder: (leituras: Leitura[]) => Promise<void>;
  falhar: (falha: unknown) => Promise<void>;
};

/** Envios feitos, na ordem; cada um espera até o teste responder, mesmo se for cancelado. */
let envios: Envio[];

/** Quantas imagens o teste mandou ler; o `afterEach` recusa qualquer envio a mais. */
let imagensEscolhidas: number;

const buscar = vi.fn<typeof fetch>();
const METODOS_CONSOLE = ["debug", "error", "info", "log", "warn"] as const;

beforeEach(() => {
  // Sem `globals` no Vitest, a Testing Library não ativa os avisos de `act`.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", buscar.mockReset());
  for (const metodo of METODOS_CONSOLE) vi.spyOn(console, metodo);

  envios = [];
  imagensEscolhidas = 0;
  // O jsdom não tem estas funções.
  URL.createObjectURL = vi.fn(() => "blob:simulada");
  URL.revokeObjectURL = vi.fn();
  vi.mocked(reduzirImagem)
    .mockReset()
    .mockImplementation(async () => new Blob(["imagem reduzida"], { type: "image/jpeg" }));
  vi.mocked(enviarImagem).mockReset();
  vi.mocked(enviarTexto)
    .mockReset()
    .mockImplementation(
      (codigo, sinal) =>
        new Promise((resolve, reject) => {
          envios.push({
            codigo,
            sinal: sinal!,
            responder: (leituras) => act(async () => resolve(leituras)),
            falhar: (falha) => act(async () => reject(falha)),
          });
        }),
    );
});

afterEach(() => {
  cleanup();
  const registros = METODOS_CONSOLE.flatMap((metodo) => vi.mocked(console[metodo]).mock.calls);
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(registros).toEqual([]);
  expect(buscar).not.toHaveBeenCalled();
  expect(enviarImagem).toHaveBeenCalledTimes(imagensEscolhidas);
});

type NomeAba = "Câmera" | "Imagem";

const obterAba = (nome: NomeAba) => screen.getByRole("tab", { name: nome });

/** Localiza o painel pela aba, porque um painel oculto não tem nome acessível. */
function obterPainel(nome: NomeAba): HTMLElement {
  const painel = document.getElementById(obterAba(nome).getAttribute("aria-controls") ?? "");
  if (!painel) throw new Error(`A aba ${nome} não aponta para um painel existente`);
  return painel;
}

function esperarAbaAtiva(ativa: NomeAba) {
  const inativa = ativa === "Câmera" ? "Imagem" : "Câmera";

  expect(obterAba(ativa)).toHaveAttribute("aria-selected", "true");
  expect(obterAba(ativa)).toHaveAttribute("tabindex", "0");
  // Sem `hidden`, a busca por papel só encontra o painel visível.
  expect(screen.getAllByRole("tabpanel")).toEqual([obterPainel(ativa)]);
  expect(obterPainel(ativa)).not.toBeEmptyDOMElement();

  expect(obterAba(inativa)).toHaveAttribute("aria-selected", "false");
  expect(obterAba(inativa)).toHaveAttribute("tabindex", "-1");
  // O conteúdo precisa ser desmontado, e não só oculto, para que a câmera pare.
  expect(obterPainel(inativa)).toBeEmptyDOMElement();
}

test("exibe o nome e o subtítulo do aplicativo", () => {
  render(<App />);

  expect(screen.getByRole("heading", { name: "Visions" })).toBeInTheDocument();
  expect(screen.getByText("Leitor de código de barras e QR Code")).toBeInTheDocument();
});

test("começa com a aba Câmera selecionada", () => {
  render(<App />);

  const listaAbas = screen.getByRole("tablist", { name: "Forma de leitura" });
  expect(within(listaAbas).getAllByRole("tab")).toEqual([obterAba("Câmera"), obterAba("Imagem")]);
  esperarAbaAtiva("Câmera");
});

test.each(["Câmera", "Imagem"] as const)("a aba %s controla o painel nomeado por ela", async (nome) => {
  const usuario = userEvent.setup();
  render(<App />);
  await usuario.click(obterAba(nome));

  expect(screen.getByRole("tabpanel", { name: nome })).toBe(obterPainel(nome));
});

test("o clique troca a aba e desmonta o painel anterior", async () => {
  const usuario = userEvent.setup();
  render(<App />);

  await usuario.click(obterAba("Imagem"));
  esperarAbaAtiva("Imagem");

  await usuario.click(obterAba("Câmera"));
  esperarAbaAtiva("Câmera");
});

test.each([
  ["ArrowRight", "Câmera", "Imagem"],
  ["ArrowRight", "Imagem", "Câmera"],
  ["ArrowLeft", "Imagem", "Câmera"],
  ["ArrowLeft", "Câmera", "Imagem"],
  ["Home", "Imagem", "Câmera"],
  ["Home", "Câmera", "Câmera"],
  ["End", "Câmera", "Imagem"],
  ["End", "Imagem", "Imagem"],
] as const)("%s na aba %s leva foco e seleção para %s", async (tecla, origem, destino) => {
  const usuario = userEvent.setup();
  render(<App />);
  await usuario.click(obterAba(origem));

  await usuario.keyboard(`{${tecla}}`);

  expect(obterAba(destino)).toHaveFocus();
  esperarAbaAtiva(destino);
});

test.each(["Câmera", "Imagem"] as const)("Tab sai da aba %s para o painel dela", async (nome) => {
  const usuario = userEvent.setup();
  render(<App />);
  await usuario.click(obterAba(nome));

  await usuario.tab();

  // Aceita o foco no painel ou em um controle dentro dele.
  expect(obterPainel(nome)).toContainElement(document.activeElement as HTMLElement);
});

test.each(["altKey", "ctrlKey", "metaKey", "shiftKey"])(
  "seta com %s não troca a aba nem bloqueia o atalho do navegador",
  (modificador) => {
    render(<App />);
    const aba = obterAba("Câmera");
    aba.focus();

    // `fireEvent` devolve `false` quando o evento é cancelado com `preventDefault`.
    const naoCancelado = fireEvent.keyDown(aba, { key: "ArrowRight", [modificador]: true });

    expect(naoCancelado).toBe(true);
    expect(aba).toHaveFocus();
    esperarAbaAtiva("Câmera");
  },
);

test("informa na região de resultados que nada foi lido", () => {
  render(<App />);

  const resultados = screen.getByRole("region", { name: "Resultados" });
  expect(within(resultados).getByRole("status")).toHaveTextContent(/^Nenhum código lido ainda\.$/);
});

const LINK: CodigoLido = { texto: "https://exemplo.test/a", formato: "qr_code" };
const WIFI: CodigoLido = { texto: "WIFI:S:Rede A;;", formato: "qr_code" };
const EAN: CodigoLido = { texto: "7891234567895", formato: "ean_13" };

const LEITURA_LINK: Leitura = {
  ...LINK,
  tipo: "link",
  dados: { endereco: LINK.texto, dominio: "exemplo.test", dominio_punycode: null },
};
const LEITURA_WIFI: Leitura = {
  ...WIFI,
  tipo: "wifi",
  dados: { rede: "Rede A", seguranca: null, senha: null },
};
const LEITURA_EAN: Leitura = { ...EAN, tipo: "texto", dados: null };

const AVISO_FALHA = "Não foi possível interpretar o conteúdo.";
const FALHA_GENERICA = `${AVISO_FALHA} Tente ler o código de novo.`;
const DETALHE = "detalhe técnico fictício";

const entregar = (...codigos: CodigoLido[]) => act(async () => camera.aoLer!(codigos));

const obterResultados = () => within(screen.getByRole("region", { name: "Resultados" }));

/** Resume o estado de cada cartão, na ordem da tela. */
const lerCartoes = () =>
  obterResultados()
    .queryAllByRole("article")
    .map((cartao) => {
      const estados = [
        /Interpretando/.test(cartao.textContent!) && "interpretando",
        cartao.querySelector("a") && "link",
        [...cartao.querySelectorAll("dt")].some((dt) => dt.textContent === "Rede") && "wifi",
        // A falha aparece com a mensagem inteira.
        ...[...cartao.querySelectorAll(".aviso")].map((aviso) => aviso.textContent),
      ].filter(Boolean);
      // O conteúdo lido é a última caixa; a primeira pode ser o endereço do link.
      const original = [...cartao.querySelectorAll(".conteudo-lido")].at(-1)!;
      return [original.textContent, ...estados];
    });

test.each([
  ["direto", undefined],
  ["em StrictMode", StrictMode],
])("cada código lido é enviado uma só vez, sem esperar os outros (%s)", async (_nome, wrapper) => {
  render(<App />, { wrapper });
  expect(envios).toEqual([]);

  await entregar(LINK, WIFI, EAN);
  // Nenhum foi respondido ainda, e o envio leva só o texto e o formato.
  expect(envios.map(({ codigo }) => codigo)).toEqual([LINK, WIFI, EAN]);
  expect(envios.map(({ sinal }) => sinal.aborted)).toEqual([false, false, false]);
  expect(lerCartoes()).toEqual([LINK, WIFI, EAN].map(({ texto }) => [texto, "interpretando"]));

  await envios[0].responder([LEITURA_LINK]);
  await envios[1].falhar(new ErroApi("servidor"));
  await envios[2].responder([LEITURA_EAN]);
  expect(envios).toHaveLength(3);
});

test("respostas fora de ordem caem no cartão certo, e uma falha não afeta os outros", async () => {
  render(<App />);
  await entregar(LINK, WIFI, EAN, WIFI);
  const falha = new ErroApi("sem_conexao");

  await envios[3].responder([LEITURA_WIFI]);
  expect(lerCartoes()).toEqual([
    [LINK.texto, "interpretando"],
    [WIFI.texto, "interpretando"],
    [EAN.texto, "interpretando"],
    [WIFI.texto, "wifi"],
  ]);

  await envios[1].falhar(falha);
  expect(lerCartoes()).toEqual([
    [LINK.texto, "interpretando"],
    [WIFI.texto, `${AVISO_FALHA} ${falha.message}`],
    [EAN.texto, "interpretando"],
    [WIFI.texto, "wifi"],
  ]);

  await envios[2].responder([LEITURA_EAN]);
  await envios[0].responder([LEITURA_LINK]);
  expect(lerCartoes()).toEqual([
    [LINK.texto, "link"],
    [WIFI.texto, `${AVISO_FALHA} ${falha.message}`],
    [EAN.texto],
    [WIFI.texto, "wifi"],
  ]);
});

// O `afterEach` confere que nenhum destes casos usa o `console`.
test.each<[string, (envio: Envio) => Promise<void>, string]>([
  [
    "ErroApi",
    (envio) => envio.falhar(new ErroApi("tempo_esgotado")),
    `${AVISO_FALHA} ${new ErroApi("tempo_esgotado").message}`,
  ],
  [
    "ErroApi com mensagem própria",
    (envio) => envio.falhar(new ErroApi("servidor", "Mensagem fictícia.")),
    `${AVISO_FALHA} Mensagem fictícia.`,
  ],
  ["erro desconhecido", (envio) => envio.falhar(new TypeError(DETALHE)), FALHA_GENERICA],
  ["rejeição sem Error", (envio) => envio.falhar(DETALHE), FALHA_GENERICA],
  ["lista vazia", (envio) => envio.responder([]), FALHA_GENERICA],
])("%s mostra a mensagem certa, sem detalhes técnicos", async (_nome, concluir, aviso) => {
  render(<App />);
  await entregar(EAN);

  await concluir(envios[0]);

  expect(lerCartoes()).toEqual([[EAN.texto, aviso]]);
  expect(obterResultados().getByRole("heading", { level: 3 }).textContent).toBe("Código 1: EAN-13");
  expect(document.documentElement.outerHTML).not.toMatch(
    new RegExp(`${DETALHE}|TypeError|ErroApi|tempo_esgotado`),
  );
});

const RESPOSTAS_ATRASADAS: [string, (envio: Envio) => Promise<void>][] = [
  ["sucesso", (envio) => envio.responder([LEITURA_LINK])],
  ["ErroApi", (envio) => envio.falhar(new ErroApi("servidor"))],
  // É assim que o cliente rejeita quando o sinal é abortado.
  ["motivo do cancelamento", (envio) => envio.falhar(envio.sinal.reason)],
];

test.each(RESPOSTAS_ATRASADAS)(
  "nova leitura cancela a anterior, e a resposta antiga é ignorada: %s",
  async (_nome, concluir) => {
    render(<App />);
    await entregar(LINK, WIFI);
    const [antigo, outroAntigo] = envios;

    await entregar(EAN, WIFI);
    expect(envios.map(({ sinal }) => sinal.aborted)).toEqual([true, true, false, false]);

    const antes = document.body.innerHTML;
    await concluir(antigo);
    expect(document.body.innerHTML).toBe(antes);

    // A leitura atual continua valendo, e não é desfeita por outra resposta antiga.
    await envios[2].responder([LEITURA_EAN]);
    await envios[3].responder([LEITURA_WIFI]);
    await concluir(outroAntigo);
    expect(lerCartoes()).toEqual([[EAN.texto], [WIFI.texto, "wifi"]]);
  },
);

test.each(RESPOSTAS_ATRASADAS)(
  "lista vazia cancela a leitura anterior, e a resposta antiga é ignorada: %s",
  async (_nome, concluir) => {
    render(<App />);
    await entregar(LINK);

    await entregar();
    expect(envios).toHaveLength(1);
    expect(envios[0].sinal.aborted).toBe(true);

    await concluir(envios[0]);
    expect(lerCartoes()).toEqual([]);
    expect(obterResultados().getByRole("status").textContent).toBe("Nenhum código lido ainda.");
  },
);

test.each(RESPOSTAS_ATRASADAS)("desmontar cancela os envios: %s", async (_nome, concluir) => {
  const { unmount } = render(<App />);
  await entregar(LINK, WIFI);

  unmount();
  expect(envios.map(({ sinal }) => sinal.aborted)).toEqual([true, true]);

  await concluir(envios[0]);
  expect(document.body.textContent).toBe("");
});

test("trocar de aba não cancela o envio, e a resposta aparece", async () => {
  const usuario = userEvent.setup();
  render(<App />);
  await entregar(LINK, WIFI);

  await usuario.click(obterAba("Imagem"));
  expect(envios.map(({ sinal }) => sinal.aborted)).toEqual([false, false]);
  await envios[0].responder([LEITURA_LINK]);
  expect(lerCartoes()).toEqual([
    [LINK.texto, "link"],
    [WIFI.texto, "interpretando"],
  ]);

  await usuario.click(obterAba("Câmera"));
  expect(envios.map(({ sinal }) => sinal.aborted)).toEqual([false, false]);
  await envios[1].responder([LEITURA_WIFI]);
  expect(lerCartoes()).toEqual([
    [LINK.texto, "link"],
    [WIFI.texto, "wifi"],
  ]);
  expect(envios).toHaveLength(2);
});

test("o status só tem a contagem, antes e depois das respostas", async () => {
  render(<App />);
  const status = obterResultados().getByRole("status");
  await entregar(LINK, WIFI, EAN);

  const conferir = () => {
    // `getByRole` também falha se houver mais de um `status` na região.
    expect(obterResultados().getByRole("status")).toBe(status);
    expect(status.textContent).toBe("3 códigos lidos.");
    // Nenhuma outra região anunciada pode receber o resultado.
    for (const cartao of obterResultados().getAllByRole("article")) {
      expect(cartao.closest("[aria-live], [role=status], [role=alert]")).toBeNull();
      for (const regiao of cartao.querySelectorAll("[aria-live], [role=alert]")) {
        expect(regiao).toBeEmptyDOMElement();
      }
    }
  };

  conferir();
  await envios[0].responder([LEITURA_LINK]);
  conferir();
  await envios[1].falhar(new ErroApi("servidor"));
  conferir();
  await envios[2].responder([LEITURA_EAN]);
  conferir();
});

function obterSeletor() {
  const seletor = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!seletor) throw new Error("O seletor de arquivo não está na tela");
  return seletor;
}

const escolherArquivo = (tipo: string) =>
  userEvent
    .setup({ applyAccept: false })
    .upload(obterSeletor(), new File(["conteúdo fictício"], "foto-ficticia", { type: tipo }));

const abrirAba = (nome: NomeAba) => userEvent.setup().click(obterAba(nome));

/** Escolhe uma imagem e deixa o envio dela esperando o teste responder. */
async function iniciarImagem() {
  let resolver!: (leituras: Leitura[]) => void;
  let rejeitar!: (falha: unknown) => void;
  vi.mocked(enviarImagem).mockReturnValueOnce(
    new Promise((resolve, reject) => {
      resolver = resolve;
      rejeitar = reject;
    }),
  );
  imagensEscolhidas++;
  await escolherArquivo("image/jpeg");
  await waitFor(() => expect(enviarImagem).toHaveBeenCalledTimes(imagensEscolhidas));
  // A prévia recebe o `src` em um efeito, que pode rodar depois do envio.
  await waitFor(() =>
    expect(within(obterPainel("Imagem")).getByRole("img")).toHaveAttribute("src"),
  );
  return {
    sinal: vi.mocked(enviarImagem).mock.lastCall![1]!,
    responder: (leituras: Leitura[]) => act(async () => resolver(leituras)),
    falhar: (falha: unknown) => act(async () => rejeitar(falha)),
  };
}

const lerContagem = () => obterResultados().getByRole("status").textContent;

test.each<[string, Leitura[], string, string[][]]>([
  ["um código", [LEITURA_LINK], "1 código lido.", [[LINK.texto, "link"]]],
  [
    "vários códigos, um deles repetido",
    [LEITURA_WIFI, LEITURA_LINK, { ...LEITURA_WIFI }, LEITURA_EAN],
    "3 códigos lidos.",
    [[WIFI.texto, "wifi"], [LINK.texto, "link"], [EAN.texto]],
  ],
  ["nenhum código", [], "Nenhum código lido ainda.", []],
])("imagem com %s: cartões já interpretados, sem enviar texto", async (_nome, leituras, contagem, cartoes) => {
  render(<App />);
  await abrirAba("Imagem");
  const status = obterResultados().getByRole("status");
  const imagem = await iniciarImagem();
  expect(lerCartoes()).toEqual([]);

  await imagem.responder(leituras);

  expect(lerCartoes()).toEqual(cartoes);
  expect(obterResultados().getByRole("status")).toBe(status);
  expect(lerContagem()).toBe(contagem);
  expect(envios).toEqual([]);
});

const ESCOLHAS: [string, () => Promise<unknown>][] = [
  ["uma imagem", iniciarImagem],
  ["um arquivo recusado", () => escolherArquivo("image/gif")],
];

test.each(
  ESCOLHAS.flatMap(([escolha, escolher]) =>
    RESPOSTAS_ATRASADAS.map(([resposta, concluir]) => [escolha, resposta, escolher, concluir] as const),
  ),
)(
  "escolher %s cancela os envios da câmera, e a resposta antiga é ignorada: %s",
  async (_escolha, _resposta, escolher, concluir) => {
    render(<App />);
    await entregar(LINK, WIFI);
    await abrirAba("Imagem");
    expect(envios.map(({ sinal }) => sinal.aborted)).toEqual([false, false]);

    await escolher();
    expect(envios.map(({ sinal }) => sinal.aborted)).toEqual([true, true]);
    expect(lerCartoes()).toEqual([]);
    expect(lerContagem()).toBe("Nenhum código lido ainda.");

    const antes = document.body.innerHTML;
    await concluir(envios[0]);
    expect(document.body.innerHTML).toBe(antes);
  },
);

test("a resposta antiga da câmera não altera os cartões da imagem", async () => {
  render(<App />);
  await entregar(WIFI);
  await abrirAba("Imagem");
  const imagem = await iniciarImagem();
  await imagem.responder([LEITURA_LINK]);

  await envios[0].responder([LEITURA_WIFI]);

  expect(lerCartoes()).toEqual([[LINK.texto, "link"]]);
});

test("cancelar a janela de escolha mantém os cartões e os envios da câmera", async () => {
  render(<App />);
  await entregar(LINK);
  await abrirAba("Imagem");

  fireEvent.change(obterSeletor());

  expect(envios[0].sinal.aborted).toBe(false);
  await envios[0].responder([LEITURA_LINK]);
  expect(lerCartoes()).toEqual([[LINK.texto, "link"]]);
});

type Imagem = Awaited<ReturnType<typeof iniciarImagem>>;

test.each<[string, (imagem: Imagem) => Promise<void>]>([
  ["sucesso", (imagem) => imagem.responder([LEITURA_LINK])],
  ["ErroApi", (imagem) => imagem.falhar(new ErroApi("servidor"))],
  ["motivo do cancelamento", (imagem) => imagem.falhar(imagem.sinal.reason)],
])("sair da aba durante o envio da imagem o cancela: %s", async (_nome, concluir) => {
  render(<App />);
  await abrirAba("Imagem");
  const imagem = await iniciarImagem();
  expect(imagem.sinal.aborted).toBe(false);

  await abrirAba("Câmera");
  expect(imagem.sinal.aborted).toBe(true);
  // Uma leitura nova da câmera não pode ser trocada pela resposta antiga da imagem.
  await entregar(EAN);

  const antes = document.body.innerHTML;
  await concluir(imagem);
  expect(document.body.innerHTML).toBe(antes);
  expect(lerCartoes()).toEqual([[EAN.texto, "interpretando"]]);
});

test("os resultados da imagem sobrevivem à troca de aba", async () => {
  render(<App />);
  await abrirAba("Imagem");
  const imagem = await iniciarImagem();
  await imagem.responder([LEITURA_LINK, LEITURA_WIFI]);
  const cartoes = obterResultados().getAllByRole("article");

  for (const aba of ["Câmera", "Imagem"] as const) {
    await abrirAba(aba);
    const atuais = obterResultados().getAllByRole("article");
    expect(atuais).toHaveLength(2);
    // Os mesmos elementos: recriados, perderiam o aviso de cópia.
    atuais.forEach((cartao, indice) => expect(cartao).toBe(cartoes[indice]));
    expect(lerCartoes()).toEqual([
      [LINK.texto, "link"],
      [WIFI.texto, "wifi"],
    ]);
    expect(lerContagem()).toBe("2 códigos lidos.");
  }
});

const FALHA_LIDO_SEM_CONEXAO = `${AVISO_FALHA} O código foi lido sem conexão. Leia de novo quando a conexão voltar.`;
const AVISO_QUEDA =
  "Sem conexão com a internet. A câmera continua lendo, mas mostra só o texto dos códigos.";
const AVISO_VOLTA = "A conexão voltou.";

/** A região do aviso fica no cabeçalho, fora das abas. */
function obterAvisoConexao() {
  const regioes = screen.getByRole("banner").querySelectorAll<HTMLElement>("[aria-live]");
  expect(regioes).toHaveLength(1);
  return regioes[0];
}

test.each([
  ["com o evento", mudarConexao],
  ["antes de o evento chegar", definirConexao],
])("leitura sem conexão mostra só o texto e nunca é enviada depois (%s)", async (_nome, mudar) => {
  render(<App />);
  mudar(false);

  await entregar(LINK, EAN);

  const cartoes = [
    [LINK.texto, FALHA_LIDO_SEM_CONEXAO],
    [EAN.texto, FALHA_LIDO_SEM_CONEXAO],
  ];
  expect(lerCartoes()).toEqual(cartoes);
  expect(
    obterResultados().getAllByRole("heading", { level: 3 }).map((titulo) => titulo.textContent),
  ).toEqual(["Código 1: QR Code", "Código 2: EAN-13"]);
  expect(document.querySelector("a")).toBeNull();
  expect(lerContagem()).toBe("2 códigos lidos.");
  expect(envios).toEqual([]);

  // Nada sai do aparelho sem uma nova leitura.
  mudar(true);
  await abrirAba("Imagem");
  await abrirAba("Câmera");
  expect(envios).toEqual([]);
  expect(lerCartoes()).toEqual(cartoes);

  await entregar(LINK);
  expect(envios.map(({ codigo }) => codigo)).toEqual([LINK]);
  await envios[0].responder([LEITURA_LINK]);
  expect(lerCartoes()).toEqual([[LINK.texto, "link"]]);
});

test("leitura sem conexão também cancela os envios da anterior", async () => {
  render(<App />);
  await entregar(WIFI);
  mudarConexao(false);

  await entregar(EAN);
  expect(envios[0].sinal.aborted).toBe(true);
  await envios[0].responder([LEITURA_WIFI]);

  expect(lerCartoes()).toEqual([[EAN.texto, FALHA_LIDO_SEM_CONEXAO]]);
});

test("a queda durante o envio não cancela nada e mantém o que já foi interpretado", async () => {
  render(<App />);
  await entregar(LINK, WIFI, EAN);
  await envios[0].responder([LEITURA_LINK]);

  mudarConexao(false);
  expect(envios.map(({ sinal }) => sinal.aborted)).toEqual([false, false, false]);
  expect(lerCartoes()).toEqual([
    [LINK.texto, "link"],
    [WIFI.texto, "interpretando"],
    [EAN.texto, "interpretando"],
  ]);

  const falha = new ErroApi("sem_conexao");
  await envios[1].falhar(falha);
  // A resposta que já estava a caminho ainda vale.
  await envios[2].responder([LEITURA_EAN]);
  const cartoes = [
    [LINK.texto, "link"],
    [WIFI.texto, `${AVISO_FALHA} ${falha.message}`],
    [EAN.texto],
  ];
  expect(lerCartoes()).toEqual(cartoes);

  mudarConexao(true);
  expect(lerCartoes()).toEqual(cartoes);
  expect(envios).toHaveLength(3);
});

test.each<[string, () => Promise<unknown>]>([
  ["um código da câmera", () => entregar(EAN)],
  ["o início de outra leitura da câmera", () => entregar()],
  ["uma imagem", async () => {
    await abrirAba("Imagem");
    await iniciarImagem();
  }],
])("o aviso da conexão aparece nas duas abas e some com %s depois da volta", async (_nome, ler) => {
  render(<App />);
  const regiao = obterAvisoConexao();
  expect(regiao).toHaveAttribute("aria-live", "polite");
  expect(regiao).toBeEmptyDOMElement();

  // Na segunda vez, o aviso precisa voltar depois de já ter sido dispensado.
  for (let vez = 0; vez < 2; vez++) {
    for (const [conectado, aviso] of [
      [false, AVISO_QUEDA],
      [true, AVISO_VOLTA],
    ] as const) {
      mudarConexao(conectado);
      for (const aba of ["Imagem", "Câmera"] as const) {
        await abrirAba(aba);
        // Recriada, a região não seria anunciada pelos leitores de tela.
        expect(obterAvisoConexao()).toBe(regiao);
        expect(regiao.textContent).toBe(aviso);
        expect(regiao).toBeVisible();
      }
    }

    await ler();
    expect(obterAvisoConexao()).toBe(regiao);
    expect(regiao).toBeEmptyDOMElement();
    await abrirAba("Câmera");
  }
});

test("nova leitura com a conexão ainda caída mantém o aviso, sem o anunciar de novo", async () => {
  render(<App />);
  mudarConexao(false);
  const aviso = screen.getByText(AVISO_QUEDA);

  await entregar(LINK);
  await entregar();
  await entregar(EAN);
  expect(screen.getByText(AVISO_QUEDA)).toBe(aviso);

  mudarConexao(true);
  expect(obterAvisoConexao().textContent).toBe(AVISO_VOLTA);
});

test.each([
  ["direto", undefined],
  ["em StrictMode", StrictMode],
])("abrir já sem conexão mostra o aviso (%s)", (_nome, wrapper) => {
  definirConexao(false);
  render(<App />, { wrapper });

  expect(obterAvisoConexao().textContent).toBe(AVISO_QUEDA);
});

test("a queda e a volta não mexem na contagem", async () => {
  render(<App />);
  await entregar(LINK, EAN);
  const status = obterResultados().getByRole("status");
  const mudancas: MutationRecord[] = [];
  const observador = new MutationObserver((registros) => void mudancas.push(...registros));
  observador.observe(status, { attributes: true, childList: true, characterData: true, subtree: true });

  mudarConexao(false);
  mudarConexao(true);

  mudancas.push(...observador.takeRecords());
  observador.disconnect();
  expect(mudancas).toEqual([]);
  expect(obterResultados().getByRole("status")).toBe(status);
  expect(status.textContent).toBe("2 códigos lidos.");
});

test("sem internet, mas com `onLine` verdadeiro, tenta enviar e não mostra o aviso da queda", async () => {
  definirConexao(true);
  render(<App />);
  const falha = new ErroApi("sem_conexao");

  await entregar(LINK);
  await envios[0].falhar(falha);
  expect(lerCartoes()).toEqual([[LINK.texto, `${AVISO_FALHA} ${falha.message}`]]);

  await abrirAba("Imagem");
  const imagem = await iniciarImagem();
  await imagem.falhar(falha);
  expect(within(obterPainel("Imagem")).getByRole("alert").textContent).toBe(falha.message);
  expect(obterAvisoConexao()).toBeEmptyDOMElement();
});

/** Criado pelo Vitest; relata as tentativas de navegação, que não chegam ao `console` simulado. */
declare const jsdom: {
  virtualConsole: Record<"on" | "off", (evento: "jsdomError", ouvinte: (erro: Error) => void) => void>;
};

test.each<[string, () => Promise<unknown>]>([
  ["da câmera", async () => {
    await entregar(LINK);
    await envios[0].responder([LEITURA_LINK]);
  }],
  ["da imagem", async () => {
    await abrirAba("Imagem");
    await (await iniciarImagem()).responder([LEITURA_LINK]);
  }],
])("o link %s não abre nem carrega nada sozinho quando a interpretação chega", async (_nome, ler) => {
  const abrir = vi.spyOn(window, "open").mockReturnValue(null);
  const definirSrc = vi.spyOn(HTMLImageElement.prototype, "src", "set");
  const aoErroJsdom = vi.fn<(erro: Error) => void>();
  jsdom.virtualConsole.on("jsdomError", aoErroJsdom);
  onTestFinished(() => jsdom.virtualConsole.off("jsdomError", aoErroJsdom));
  // O jsdom não relata o clique em link de nova aba.
  const cliques: EventTarget[] = [];
  const registrar = ({ target }: Event) => {
    if (target instanceof Element && target.closest("a")) cliques.push(target);
  };
  document.addEventListener("click", registrar, true);
  onTestFinished(() => document.removeEventListener("click", registrar, true));
  render(<App />);

  await ler();
  // Dá tempo a uma ação adiada com `setTimeout`.
  await act(() => new Promise<void>((resolver) => setTimeout(resolver, 20)));

  expect(lerCartoes()).toEqual([[LINK.texto, "link"]]);
  expect(abrir).not.toHaveBeenCalled();
  expect(aoErroJsdom).not.toHaveBeenCalled();
  expect(cliques).toEqual([]);
  // A prévia da imagem escolhida é o único `src` esperado.
  expect(definirSrc.mock.calls.flat().filter((src) => src !== "blob:simulada")).toEqual([]);
  // Procura no documento todo porque o React leva `link` para o `head`.
  expect(document.querySelector("link, iframe, script")).toBeNull();
});

test("câmera negada: do aviso ao envio da imagem e ao cartão interpretado", async () => {
  const getUserMedia = vi.fn(async () => {
    throw new DOMException(DETALHE, "NotAllowedError");
  });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  onTestFinished(() => void Reflect.deleteProperty(navigator, "mediaDevices"));
  const usuario = userEvent.setup();
  render(<App />);

  await usuario.click(screen.getByRole("button", { name: "Iniciar câmera" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/câmera não foi permitido/);
  await usuario.click(screen.getByRole("button", { name: "Enviar uma imagem" }));

  esperarAbaAtiva("Imagem");
  expect(obterAba("Imagem")).toHaveFocus();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  // Da aba, o teclado segue direto para a escolha do arquivo.
  await usuario.tab();
  expect(obterSeletor()).toHaveFocus();

  const imagem = await iniciarImagem();
  await imagem.responder([LEITURA_LINK]);

  expect(lerCartoes()).toEqual([[LINK.texto, "link"]]);
  expect(lerContagem()).toBe("1 código lido.");
  expect(within(obterPainel("Imagem")).getByRole("status").textContent).toMatch(/^Leitura concluída/);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  expect(envios).toEqual([]);
});
