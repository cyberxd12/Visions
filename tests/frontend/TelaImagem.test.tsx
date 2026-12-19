import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  enviarImagem,
  enviarTextos,
  ErroApi,
  type Leitura,
  type MotivoErroApi,
} from "../../frontend/src/api/cliente";
import { App } from "../../frontend/src/App";
import { TIPOS_IMAGEM_ACEITOS } from "../../frontend/src/config";
import { reduzirImagem } from "../../frontend/src/imagem/reduzirImagem";
import { TelaImagem } from "../../frontend/src/imagem/TelaImagem";
import { definirConexao, mudarConexao } from "./simularConexao";

vi.mock("../../frontend/src/imagem/reduzirImagem", () => ({ reduzirImagem: vi.fn() }));

// No `App`, estes testes só usam a aba "Imagem".
vi.mock("../../frontend/src/camera/TelaCamera", () => ({ TelaCamera: () => null }));

// Mantém o `ErroApi` original, que a tela reconhece com `instanceof`.
vi.mock("../../frontend/src/api/cliente", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("../../frontend/src/api/cliente")>()),
  enviarImagem: vi.fn(),
  enviarTextos: vi.fn(),
}));

const reduzir = vi.mocked(reduzirImagem);
const enviar = vi.mocked(enviarImagem);
const aoLer = vi.fn<(leituras: Leitura[]) => void>();

/** Só confirma que nada chega à rede. */
const buscar = vi.fn<typeof fetch>();

const NOME_ARQUIVO = "foto-ficticia";
const DETALHE = "detalhe técnico fictício";
const METODOS_CONSOLE = ["debug", "error", "info", "log", "warn"] as const;

let usuario: UserEvent;
let quadros: FrameRequestCallback[];
/** URLs criadas e ainda não revogadas, com a imagem de cada uma. */
let urls: Map<string, Blob>;

beforeEach(() => {
  vi.useFakeTimers();
  // A Testing Library só avança os temporizadores falsos se achar o `jest`; sem isto, o `userEvent` trava.
  vi.stubGlobal("jest", { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
  // Sem `globals` no Vitest, a Testing Library não ativa os avisos de `act`.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", buscar.mockReset());
  for (const metodo of METODOS_CONSOLE) vi.spyOn(console, metodo);

  quadros = [];
  vi.stubGlobal("requestAnimationFrame", (quadro: FrameRequestCallback) => quadros.push(quadro));

  urls = new Map();
  let criadas = 0;
  // O jsdom não tem estas funções.
  URL.createObjectURL = vi.fn((imagem) => {
    const url = `blob:simulada-${++criadas}`;
    urls.set(url, imagem as Blob);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url) => void urls.delete(url));

  reduzir.mockReset();
  enviar.mockReset();
  vi.mocked(enviarTextos).mockReset();
  aoLer.mockReset();
  // O `accept` é só uma sugestão, e o usuário pode escolher outros tipos.
  // Sem `delay: null`, o `userEvent` espera um temporizador falso que ninguém avança.
  usuario = userEvent.setup({ applyAccept: false, delay: null });
});

afterEach(() => {
  cleanup();
  const registros = METODOS_CONSOLE.flatMap((metodo) => vi.mocked(console[metodo]).mock.calls);
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  expect(registros).toEqual([]);
  expect(buscar).not.toHaveBeenCalled();
  // As leituras da imagem já chegam interpretadas.
  expect(enviarTextos).not.toHaveBeenCalled();
  expect([...urls.keys()]).toEqual([]);
});

const criarArquivo = (tipo = "image/jpeg") =>
  new File(["conteúdo fictício"], NOME_ARQUIVO, { type: tipo });

function obterSeletor() {
  const seletor = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!seletor) throw new Error("O seletor de arquivo não está na tela");
  return seletor;
}

/** Como no navegador, clica no seletor e só gera `change` se o arquivo não for o já escolhido. */
const escolher = (arquivo: File) => usuario.upload(obterSeletor(), arquivo);

async function cancelarEscolha() {
  await usuario.click(obterSeletor());
  // Alguns navegadores avisam a mudança, com a lista vazia.
  fireEvent.change(obterSeletor());
}

const executarQuadros = () => act(async () => quadros.splice(0).forEach((quadro) => quadro(0)));

async function pintar() {
  await executarQuadros();
  await act(() => vi.advanceTimersByTimeAsync(0));
}

type RespostaReducao = "imagem" | "falha";

/** Promessa que o teste conclui quando quiser, mesmo se for cancelada. */
function criarPromessa<Valor>() {
  let resolve!: (valor: Valor) => void;
  let reject!: (falha: unknown) => void;
  const promise = new Promise<Valor>((resolver, rejeitar) => {
    resolve = resolver;
    reject = rejeitar;
  });
  return { promise, resolve, reject };
}

/** Escolhe o arquivo e deixa a redução em andamento. */
async function iniciarReducao(arquivo = criarArquivo()) {
  const { promise, resolve, reject } = criarPromessa<Blob>();
  const anteriores = reduzir.mock.calls.length;
  reduzir.mockReturnValueOnce(promise);
  await escolher(arquivo);
  await pintar();
  expect(reduzir).toHaveBeenCalledTimes(anteriores + 1);

  const reduzida = new Blob(["imagem reduzida"], { type: "image/jpeg" });
  return {
    reduzida,
    responder: (resposta: RespostaReducao) =>
      act(async () => (resposta === "imagem" ? resolve(reduzida) : reject(new Error(DETALHE)))),
  };
}

/** Escolhe o arquivo, conclui a redução e deixa o envio em andamento. */
async function iniciarEnvio(arquivo?: File) {
  const { promise, resolve, reject } = criarPromessa<Leitura[]>();
  const anteriores = enviar.mock.calls.length;
  const { reduzida, responder } = await iniciarReducao(arquivo);
  expect(enviar).toHaveBeenCalledTimes(anteriores);
  enviar.mockReturnValueOnce(promise);
  await responder("imagem");

  // Um só envio por arquivo, com a imagem reduzida.
  expect(enviar).toHaveBeenCalledTimes(anteriores + 1);
  const [imagem, sinal] = enviar.mock.lastCall!;
  // `toBe`, porque `toEqual` não diferencia o conteúdo de dois `Blob`.
  expect(imagem).toBe(reduzida);
  return {
    reduzida,
    sinal: sinal!,
    responder: (leituras: Leitura[]) => act(async () => resolve(leituras)),
    falhar: (falha: unknown) => act(async () => reject(falha)),
  };
}

type Envio = Awaited<ReturnType<typeof iniciarEnvio>>;

const QR: Leitura = { texto: "código fictício", formato: "qr_code", tipo: "texto", dados: null };
const EAN: Leitura = { texto: "7891234567895", formato: "ean_13", tipo: "texto", dados: null };

async function ler(leituras = [QR], arquivo?: File) {
  const envio = await iniciarEnvio(arquivo);
  await envio.responder(leituras);
  return envio;
}

async function falharEnvio(falha: unknown) {
  const envio = await iniciarEnvio();
  await envio.falhar(falha);
  return envio;
}

const falharReducao = async () => (await iniciarReducao()).responder("falha");
const recusar = () => escolher(criarArquivo("image/gif"));

/** Abre a janela com conexão e só escolhe o arquivo depois da queda. */
async function escolherDepoisDaQueda(arquivo = criarArquivo(), mudar = mudarConexao) {
  // No `window`, roda depois do `onClick` da tela e antes de o `userEvent` entregar o arquivo.
  window.addEventListener("click", () => mudar(false), { once: true });
  await escolher(arquivo);
  await pintar();
}

async function falharSemConexao() {
  await escolherDepoisDaQueda();
  mudarConexao(true);
}

/** Tudo o que a tela mostra, para que cada estado também recuse o que sobrar de outro. */
const resumirTela = () => ({
  status: [...document.querySelectorAll('.tela-imagem [role="status"]')].map((p) => p.textContent),
  alertas: screen.queryAllByRole("alert").map((alerta) => alerta.textContent),
  dicas: document.querySelectorAll(".tela-imagem li").length,
  seletor: obterSeletor().labels?.[0].textContent,
  previas: screen.queryAllByRole("img").length,
  urls: urls.size,
});

const INICIAL = {
  status: [expect.stringMatching(/^Escolha uma imagem .*JPEG, PNG ou WebP/)] as unknown[],
  alertas: [] as unknown[],
  dicas: 0,
  seletor: "Escolher imagem",
  previas: 0,
  urls: 0,
};
const PREPARANDO = {
  ...INICIAL,
  status: ["Preparando a imagem…"],
  seletor: "Escolher outra imagem",
};
const ENVIANDO = {
  ...PREPARANDO,
  status: ["Enviando a imagem e procurando códigos…"],
  previas: 1,
  urls: 1,
};
const CONCLUIDA = { ...ENVIANDO, status: [expect.stringMatching(/^Leitura concluída/)] };
const SEM_CODIGO = {
  ...ENVIANDO,
  status: [expect.stringMatching(/^Nenhum código foi encontrado/)],
  dicas: 4,
};
const RECUSADA = {
  ...PREPARANDO,
  status: [""],
  alertas: [expect.stringMatching(/não é aceito.*JPEG, PNG ou WebP/)],
};
const FALHA_REDUCAO = {
  ...RECUSADA,
  alertas: [expect.stringMatching(/^Não foi possível preparar a imagem/)],
};
const FALHA_SEM_CONEXAO = {
  ...RECUSADA,
  alertas: [
    "A imagem não foi enviada porque a conexão caiu. Quando ela voltar, escolha a imagem de novo.",
  ],
};
const criarFalhaEnvio = (mensagem: string) => ({ ...ENVIANDO, status: [""], alertas: [mensagem] });
const FALHA_GENERICA = criarFalhaEnvio(
  "Não foi possível ler a imagem. Tente novamente ou escolha outra imagem.",
);

/** Confere a tela e se a prévia é a da imagem indicada. */
function esperarTela(tela: typeof INICIAL, imagem: Blob) {
  expect(resumirTela()).toEqual(tela);
  const url = screen.getByRole("img", { name: "Imagem escolhida" }).getAttribute("src");
  expect(urls.get(url ?? "")).toBe(imagem);
}

const montar = (wrapper?: typeof StrictMode) => render(<TelaImagem aoLer={aoLer} />, { wrapper });

const MODOS: [string, typeof StrictMode | undefined][] = [
  ["direto", undefined],
  ["em StrictMode", StrictMode],
];

test.each(MODOS)("começa pedindo uma imagem, em um seletor só dos tipos aceitos (%s)", async (_nome, wrapper) => {
  montar(wrapper);
  await pintar();

  expect(resumirTela()).toEqual(INICIAL);
  const seletor = obterSeletor();
  expect(seletor).toHaveAccessibleName("Escolher imagem");
  expect(seletor.accept).toBe(TIPOS_IMAGEM_ACEITOS.join(","));
  expect(seletor).not.toHaveAttribute("multiple");
  // `capture` abriria direto a câmera, sem deixar escolher uma foto já tirada.
  expect(seletor).not.toHaveAttribute("capture");
  expect(reduzir).not.toHaveBeenCalled();
  expect(enviar).not.toHaveBeenCalled();
  // Montar a tela não pode apagar os resultados já mostrados.
  expect(aoLer).not.toHaveBeenCalled();
});

test.each(
  TIPOS_IMAGEM_ACEITOS.flatMap((tipo) => MODOS.map(([nome, wrapper]) => [tipo, nome, wrapper] as const)),
)("%s é enviado uma só vez, com andamento em cada etapa e prévia (%s)", async (tipo, _nome, wrapper) => {
  montar(wrapper);
  const arquivo = criarArquivo(tipo);
  const reducao = criarPromessa<Blob>();
  const envio = criarPromessa<Leitura[]>();
  reduzir.mockReturnValueOnce(reducao.promise);
  enviar.mockReturnValueOnce(envio.promise);

  await escolher(arquivo);
  expect(resumirTela()).toEqual(PREPARANDO);
  expect(aoLer.mock.calls).toEqual([[[]]]);
  expect(reduzir).not.toHaveBeenCalled();
  // O quadro roda antes da pintura; reduzir nele ainda esconderia o andamento.
  await executarQuadros();
  expect(reduzir).not.toHaveBeenCalled();

  await pintar();
  expect(reduzir).toHaveBeenCalledTimes(1);
  expect(reduzir.mock.calls[0][0]).toBe(arquivo);
  expect(resumirTela()).toEqual(PREPARANDO);
  expect(enviar).not.toHaveBeenCalled();

  const reduzida = new Blob(["imagem reduzida"]);
  await act(async () => reducao.resolve(reduzida));
  esperarTela(ENVIANDO, reduzida);
  expect(enviar).toHaveBeenCalledTimes(1);
  expect(enviar.mock.calls[0][0]).toBe(reduzida);
  expect(enviar.mock.calls[0][1]?.aborted).toBe(false);
  expect(aoLer.mock.calls).toEqual([[[]]]);

  await act(async () => envio.resolve([QR, EAN]));
  esperarTela(CONCLUIDA, reduzida);
  expect(obterSeletor()).toHaveAccessibleName("Escolher outra imagem");
  expect(aoLer.mock.calls).toEqual([[[]], [[QR, EAN]]]);
  expect(reduzir).toHaveBeenCalledTimes(1);
  expect(enviar).toHaveBeenCalledTimes(1);
});

test("códigos repetidos são entregues uma vez, na ordem", async () => {
  montar();
  const qrComTextoDoEan: Leitura = { ...EAN, formato: "qr_code" };

  await ler([EAN, QR, { ...EAN }, qrComTextoDoEan, { ...QR }]);

  expect(aoLer.mock.calls).toEqual([[[]], [[EAN, QR, qrComTextoDoEan]]]);
});

test("sem nenhum código, mostra as dicas, que somem na próxima escolha", async () => {
  montar();

  const { reduzida } = await ler([]);
  esperarTela(SEM_CODIGO, reduzida);
  expect(screen.getAllByRole("listitem").map((dica) => dica.textContent)).toEqual([
    expect.stringMatching(/luz/),
    expect.stringMatching(/focar/),
    expect.stringMatching(/inteiro.*reflexos/),
    expect.stringMatching(/perto/),
  ]);
  expect(aoLer.mock.calls).toEqual([[[]]]);

  const { responder } = await iniciarReducao();
  expect(resumirTela()).toEqual(PREPARANDO);
  await responder("falha");
  expect(resumirTela()).toEqual(FALHA_REDUCAO);
});

test.each(["image/gif", "application/pdf", ""])("o tipo %j é recusado sem reduzir nem enviar", async (tipo) => {
  montar();

  await escolher(criarArquivo(tipo));
  await pintar();

  expect(resumirTela()).toEqual(RECUSADA);
  expect(document.body.innerHTML).not.toContain(NOME_ARQUIVO);
  expect(reduzir).not.toHaveBeenCalled();
  expect(enviar).not.toHaveBeenCalled();
  // Os resultados da leitura anterior também saem da tela.
  expect(aoLer.mock.calls).toEqual([[[]]]);
});

test("a falha da redução é avisada sem detalhes e sem envio, e outra escolha funciona", async () => {
  montar();

  await falharReducao();
  expect(resumirTela()).toEqual(FALHA_REDUCAO);
  expect(enviar).not.toHaveBeenCalled();
  expect(aoLer.mock.calls).toEqual([[[]]]);
  for (const detalhe of [DETALHE, NOME_ARQUIVO]) {
    expect(document.body.innerHTML).not.toContain(detalhe);
  }

  const { reduzida } = await ler();
  esperarTela(CONCLUIDA, reduzida);
});

// O `Record` obriga todo motivo novo a entrar no teste.
const TRECHOS_POR_MOTIVO: Record<MotivoErroApi, RegExp> = {
  sem_conexao: /conexão com a internet/,
  tempo_esgotado: /demorou demais/,
  imagem_grande: /grande demais/,
  tipo_nao_aceito: /tipo de arquivo não é aceito/,
  conteudo_invalido: /use outra imagem/,
  // É a resposta 429 da API.
  muitas_tentativas: /Muitas tentativas.*Aguarde/,
  servidor: /servidor não conseguiu/,
};

test.each(Object.entries(TRECHOS_POR_MOTIVO) as [MotivoErroApi, RegExp][])(
  "a falha %s mostra a mensagem dela e mantém a prévia",
  async (motivo, trecho) => {
    montar();
    const erro = new ErroApi(motivo);
    expect(erro.message).toMatch(trecho);

    const { reduzida } = await falharEnvio(erro);

    esperarTela(criarFalhaEnvio(erro.message), reduzida);
    expect(aoLer.mock.calls).toEqual([[[]]]);
  },
);

test("a mensagem vinda da API é mostrada como texto", async () => {
  montar();
  const mensagem = "Motivo <b>fictício</b>.";

  const { reduzida } = await falharEnvio(new ErroApi("imagem_grande", mensagem));

  esperarTela(criarFalhaEnvio(mensagem), reduzida);
});

// O `afterEach` confere que nenhum destes casos usa o `console`.
test.each([
  ["TypeError", new TypeError(DETALHE)],
  ["AbortError sem cancelamento", new DOMException(DETALHE, "AbortError")],
  ["rejeição sem Error", DETALHE],
  ["rejeição vazia", undefined],
])("erro desconhecido (%s) mostra a mensagem genérica, sem o original", async (_nome, falha) => {
  montar();

  const { reduzida } = await falharEnvio(falha);

  esperarTela(FALHA_GENERICA, reduzida);
  expect(aoLer.mock.calls).toEqual([[[]]]);
  expect(document.documentElement.outerHTML).not.toMatch(
    new RegExp(`${DETALHE}|${NOME_ARQUIVO}|TypeError|AbortError`),
  );
});

test.each<[string, () => Promise<unknown>]>([
  ["recusa", recusar],
  ["falha da redução", falharReducao],
  ["queda da conexão", falharSemConexao],
  ["falha da API", () => falharEnvio(new ErroApi("muitas_tentativas"))],
  ["falha desconhecida", () => falharEnvio(new Error(DETALHE))],
])("a mesma %s repetida é alertada de novo e some com uma imagem válida", async (_nome, falhar) => {
  const { rerender } = montar();
  await falhar();
  const primeiro = screen.getByRole("alert");

  // Sem nova escolha, o alerta não pode ser anunciado outra vez.
  rerender(<TelaImagem aoLer={aoLer} />);
  expect(screen.getByRole("alert")).toBe(primeiro);

  await falhar();
  const segundo = screen.getByRole("alert");
  expect(segundo).not.toBe(primeiro);
  expect(segundo.textContent).toBe(primeiro.textContent);

  const { reduzida, responder } = await iniciarEnvio();
  esperarTela(ENVIANDO, reduzida);
  await responder([QR]);
  esperarTela(CONCLUIDA, reduzida);
});

test.each<[string, () => Promise<unknown>]>([
  ["inicial", async () => {}],
  ["com leitura concluída", () => ler()],
  ["sem código", () => ler([])],
  ["com recusa", recusar],
  ["com falha da redução", falharReducao],
  ["com falha do envio", () => falharEnvio(new ErroApi("servidor"))],
])("cancelar a escolha mantém a tela %s", async (_nome, chegar) => {
  montar();
  await chegar();
  const contar = () => [reduzir, enviar, aoLer].map(({ mock }) => mock.calls.length);
  const antes = document.body.innerHTML;
  const chamadas = contar();

  await cancelarEscolha();
  await pintar();

  expect(document.body.innerHTML).toBe(antes);
  expect(contar()).toEqual(chamadas);
});

test("cancelar a escolha não interrompe a redução nem o envio em andamento", async () => {
  montar();
  const envio = criarPromessa<Leitura[]>();
  enviar.mockReturnValueOnce(envio.promise);
  const { reduzida, responder } = await iniciarReducao();

  await cancelarEscolha();
  expect(resumirTela()).toEqual(PREPARANDO);
  await responder("imagem");
  esperarTela(ENVIANDO, reduzida);

  await cancelarEscolha();
  esperarTela(ENVIANDO, reduzida);
  expect(enviar.mock.calls[0][1]?.aborted).toBe(false);

  await act(async () => envio.resolve([QR]));
  esperarTela(CONCLUIDA, reduzida);
  expect(aoLer.mock.calls).toEqual([[[]], [[QR]]]);
});

test.each<[string, (arquivo: File) => Promise<unknown>]>([
  ["uma leitura", (arquivo) => ler([QR], arquivo)],
  ["nenhum código", (arquivo) => ler([], arquivo)],
  ["falha da redução", async (arquivo) => (await iniciarReducao(arquivo)).responder("falha")],
  ["falha do envio", async (arquivo) => (await iniciarEnvio(arquivo)).falhar(new ErroApi("servidor"))],
])("o mesmo arquivo pode ser escolhido depois de %s", async (_nome, chegar) => {
  montar();
  const arquivo = criarArquivo();
  await chegar(arquivo);
  aoLer.mockClear();

  const { reduzida } = await ler([EAN], arquivo);

  esperarTela(CONCLUIDA, reduzida);
  expect(aoLer.mock.calls).toEqual([[[]], [[EAN]]]);
});

const abrirAba = (name: string) => usuario.click(screen.getByRole("tab", { name }));

async function abrirImagemNoApp() {
  render(<App />);
  await abrirAba("Imagem");
}

const abrirTela = async () => void montar();

/** Formas de abandonar o arquivo atual. Só a troca de aba precisa do `App`. */
const SAIDAS: [string, () => Promise<void>, () => Promise<unknown>][] = [
  ["escolher outro arquivo", abrirTela, () => iniciarReducao()],
  ["enviar outro arquivo", abrirTela, () => iniciarEnvio()],
  ["ler outro arquivo", abrirTela, () => ler([EAN])],
  ["escolher um recusado", abrirTela, recusar],
  ["desmontar", abrirTela, async () => cleanup()],
  ["trocar de aba", abrirImagemNoApp, () => abrirAba("Câmera")],
  [
    "trocar de aba e voltar",
    abrirImagemNoApp,
    async () => {
      await abrirAba("Câmera");
      await abrirAba("Imagem");
    },
  ],
];

/** Tudo o que um resultado atrasado poderia mudar. No `App`, as leituras aparecem no HTML. */
const registrarEfeitos = () => ({
  html: document.body.innerHTML,
  urls: [...urls.keys()],
  entregas: [...aoLer.mock.calls],
  envios: enviar.mock.calls.length,
});

test.each(SAIDAS)("%s antes da pintura dispensa a redução anterior", async (_nome, abrir, sair) => {
  await abrir();
  const antigo = criarArquivo();
  await escolher(antigo);

  await sair();
  await pintar();

  expect(reduzir.mock.calls.some(([arquivo]) => arquivo === antigo)).toBe(false);
});

test.each(
  SAIDAS.flatMap(([nome, abrir, sair]) =>
    (["imagem", "falha"] as const).map((resposta) => [nome, resposta, abrir, sair] as const),
  ),
)("%s durante a redução: nada é enviado, e a %s atrasada é descartada", async (_nome, resposta, abrir, sair) => {
  await abrir();
  const antiga = await iniciarReducao();
  await sair();
  const antes = registrarEfeitos();

  await antiga.responder(resposta);

  expect(registrarEfeitos()).toEqual(antes);
});

const RESPOSTAS_ATRASADAS: [string, (envio: Envio) => Promise<void>][] = [
  ["leitura", (envio) => envio.responder([QR])],
  ["lista vazia", (envio) => envio.responder([])],
  ["ErroApi", (envio) => envio.falhar(new ErroApi("servidor"))],
  // É assim que o cliente rejeita quando o sinal é abortado.
  ["motivo do cancelamento", (envio) => envio.falhar(envio.sinal.reason)],
];

test.each(
  SAIDAS.flatMap(([nome, abrir, sair]) =>
    RESPOSTAS_ATRASADAS.map(([resposta, concluir]) => [nome, resposta, abrir, sair, concluir] as const),
  ),
)("%s durante o envio o cancela, e a resposta atrasada é descartada: %s", async (_nome, _resposta, abrir, sair, concluir) => {
  await abrir();
  const antigo = await iniciarEnvio();
  expect(antigo.sinal.aborted).toBe(false);

  await sair();
  expect(antigo.sinal.aborted).toBe(true);
  const antes = registrarEfeitos();

  await concluir(antigo);

  expect(registrarEfeitos()).toEqual(antes);
});

test("depois de respostas atrasadas, vale a do arquivo mais novo", async () => {
  montar();
  const reducaoAntiga = await iniciarReducao();
  const envioAntigo = await iniciarEnvio();
  const novo = await iniciarEnvio();
  expect(novo.sinal.aborted).toBe(false);

  await reducaoAntiga.responder("imagem");
  await envioAntigo.responder([QR]);
  esperarTela(ENVIANDO, novo.reduzida);

  await novo.responder([EAN]);
  esperarTela(CONCLUIDA, novo.reduzida);
  expect(aoLer.mock.calls).toEqual([[[]], [[]], [[]], [[EAN]]]);
});

test.each(MODOS)("a URL da prévia é revogada ao sair de uso (%s)", async (_nome, wrapper) => {
  const { unmount } = montar(wrapper);

  // `PREPARANDO`, `RECUSADA` e `FALHA_REDUCAO` exigem que não sobre nenhuma URL.
  for (const [leituras, tela] of [
    [[QR], CONCLUIDA],
    [[], SEM_CODIGO],
  ] as const) {
    const { reduzida } = await ler([...leituras]);
    esperarTela(tela, reduzida);
    await recusar();
    expect(resumirTela()).toEqual(RECUSADA);
  }

  const { reduzida } = await falharEnvio(new Error(DETALHE));
  esperarTela(FALHA_GENERICA, reduzida);
  const { responder } = await iniciarReducao();
  expect(resumirTela()).toEqual(PREPARANDO);
  await responder("falha");
  expect(resumirTela()).toEqual(FALHA_REDUCAO);

  await ler();
  unmount();
  expect(urls.size).toBe(0);
});

test("o status, o seletor e a prévia são sempre os mesmos elementos, e o foco fica no seletor", async () => {
  montar();
  const status = screen.getByRole("status");
  const seletor = obterSeletor();
  const conferir = () => {
    expect(screen.getByRole("status")).toBe(status);
    expect(obterSeletor()).toBe(seletor);
    expect(seletor).toHaveFocus();
    expect(seletor).toBeEnabled();
  };

  for (const concluir of [
    (envio: Envio) => envio.responder([QR]),
    (envio: Envio) => envio.responder([]),
    (envio: Envio) => envio.falhar(new ErroApi("servidor")),
  ]) {
    const envio = await iniciarEnvio();
    conferir();
    // Recriada, a prévia piscaria ao terminar o envio.
    const previa = screen.getByRole("img");
    await concluir(envio);
    conferir();
    expect(screen.getByRole("img")).toBe(previa);
  }
  await falharReducao();
  conferir();
  await recusar();
  conferir();
});

test("no App, a aba recomeça ao voltar, sem deixar prévias", async () => {
  render(<App />);

  for (const chegar of [
    () => ler(),
    () => ler([]),
    () => falharEnvio(new ErroApi("servidor")),
    falharReducao,
    recusar,
  ]) {
    await abrirAba("Imagem");
    expect(resumirTela()).toEqual(INICIAL);
    await chegar();
    expect(resumirTela()).not.toEqual(INICIAL);

    await abrirAba("Câmera");
    expect(urls.size).toBe(0);
  }
});

const MOTIVO_DESATIVADO = "O envio de imagem está desativado até a conexão voltar.";

/** Indica, para cada clique recebido pelo seletor, se a janela de escolha abriria. */
async function registrarAberturas(agir: () => Promise<unknown>) {
  const aberturas: boolean[] = [];
  const registrar = (evento: MouseEvent) => {
    if (evento.target === obterSeletor()) aberturas.push(!evento.defaultPrevented);
  };
  window.addEventListener("click", registrar);
  await agir();
  window.removeEventListener("click", registrar);
  return aberturas;
}

test.each<[string, () => Promise<unknown>]>([
  ["clique no botão", () => usuario.click(obterSeletor().labels![0])],
  ["Enter", () => usuario.keyboard("{Enter}")],
  ["espaço", () => usuario.keyboard(" ")],
])("sem conexão, %s não abre a janela, e volta a abrir depois", async (_nome, agir) => {
  montar();
  act(() => obterSeletor().focus());
  expect(await registrarAberturas(agir)).toEqual([true]);

  // O clique vale pela conexão do momento, mesmo antes de o evento chegar.
  for (const mudar of [definirConexao, mudarConexao]) {
    mudar(false);
    expect(await registrarAberturas(agir)).toEqual([false]);
    mudar(true);
    expect(await registrarAberturas(agir)).toEqual([true]);
  }
  expect(aoLer).not.toHaveBeenCalled();
});

test.each<[string, () => Promise<unknown>]>([
  ["inicial", async () => {}],
  ["com leitura concluída", () => ler()],
  ["sem código", () => ler([])],
  ["com recusa", recusar],
  ["com falha do envio", () => falharEnvio(new ErroApi("servidor"))],
])("a queda e a volta mantêm a tela %s e o foco, e explicam o bloqueio", async (_nome, chegar) => {
  montar();
  await chegar();
  const seletor = obterSeletor();
  act(() => seletor.focus());
  const tela = resumirTela();
  const previa = screen.queryByRole("img");
  const html = document.body.innerHTML;
  const entregas = aoLer.mock.calls.length;
  const conferir = () => {
    expect(resumirTela()).toEqual(tela);
    // Recriada, a prévia piscaria.
    expect(screen.queryByRole("img")).toBe(previa);
    expect(obterSeletor()).toBe(seletor);
    expect(seletor).toHaveFocus();
    // Com `disabled`, o navegador tiraria o foco, o que o jsdom não faz.
    expect(seletor).toBeEnabled();
    expect(aoLer).toHaveBeenCalledTimes(entregas);
  };
  expect(seletor).toHaveAttribute("aria-disabled", "false");
  expect(seletor).not.toHaveAccessibleDescription();
  expect(screen.queryByText(MOTIVO_DESATIVADO)).toBeNull();

  mudarConexao(false);
  conferir();
  expect(seletor).toHaveAttribute("aria-disabled", "true");
  expect(seletor).toHaveAccessibleDescription(MOTIVO_DESATIVADO);
  expect(screen.getByText(MOTIVO_DESATIVADO)).toBeVisible();

  mudarConexao(true);
  conferir();
  expect(document.body.innerHTML).toBe(html);
});

test("abrir a tela já sem conexão mostra o envio desativado", () => {
  definirConexao(false);
  montar();

  expect(resumirTela()).toEqual(INICIAL);
  expect(obterSeletor()).toHaveAttribute("aria-disabled", "true");
  expect(obterSeletor()).toHaveAccessibleDescription(MOTIVO_DESATIVADO);
});

const QUEDAS = [
  ["com o evento", mudarConexao],
  ["antes de o evento chegar", definirConexao],
] as const;

test.each(QUEDAS)("queda com a janela de escolha aberta: nada é reduzido nem enviado (%s)", async (_nome, mudar) => {
  montar();
  const arquivo = criarArquivo();

  await escolherDepoisDaQueda(arquivo, mudar);

  expect(resumirTela()).toEqual(FALHA_SEM_CONEXAO);
  expect(reduzir).not.toHaveBeenCalled();
  expect(enviar).not.toHaveBeenCalled();
  expect(aoLer.mock.calls).toEqual([[[]]]);

  // A volta não envia sozinha; o mesmo arquivo pode ser escolhido de novo.
  mudar(true);
  await pintar();
  expect(resumirTela()).toEqual(FALHA_SEM_CONEXAO);
  expect(reduzir).not.toHaveBeenCalled();
  const { reduzida } = await ler([EAN], arquivo);
  esperarTela(CONCLUIDA, reduzida);
});

test.each(QUEDAS)("queda durante a redução: a imagem não é enviada, nem na volta (%s)", async (_nome, mudar) => {
  montar();
  const { responder } = await iniciarReducao();
  mudar(false);
  expect(resumirTela()).toEqual(PREPARANDO);

  await responder("imagem");
  expect(resumirTela()).toEqual(FALHA_SEM_CONEXAO);

  mudar(true);
  await pintar();
  expect(resumirTela()).toEqual(FALHA_SEM_CONEXAO);
  expect(enviar).not.toHaveBeenCalled();
  expect(aoLer.mock.calls).toEqual([[[]]]);
});

test("conexão que cai e volta durante a redução não impede o envio", async () => {
  montar();
  enviar.mockReturnValueOnce(criarPromessa<Leitura[]>().promise);
  const { reduzida, responder } = await iniciarReducao();
  mudarConexao(false);
  mudarConexao(true);

  await responder("imagem");

  esperarTela(ENVIANDO, reduzida);
  expect(enviar).toHaveBeenCalledTimes(1);
});

test.each<[string, (envio: Envio) => Promise<void>, typeof INICIAL]>([
  ["a resposta que chega ainda vale", (envio) => envio.responder([QR]), CONCLUIDA],
  [
    "a falha mostra a mensagem de sempre",
    (envio) => envio.falhar(new ErroApi("sem_conexao")),
    criarFalhaEnvio(new ErroApi("sem_conexao").message),
  ],
])("queda durante o envio não o cancela: %s", async (_nome, concluir, tela) => {
  montar();
  const envio = await iniciarEnvio();

  mudarConexao(false);
  esperarTela(ENVIANDO, envio.reduzida);
  expect(envio.sinal.aborted).toBe(false);

  await concluir(envio);
  esperarTela(tela, envio.reduzida);
});

test("tipo não aceito sem conexão mantém a mensagem do tipo", async () => {
  montar();

  await escolherDepoisDaQueda(criarArquivo("image/gif"));

  expect(resumirTela()).toEqual(RECUSADA);
});
