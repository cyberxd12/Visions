import { act, cleanup, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { enviarTexto } from "../../frontend/src/api/cliente";
import { App } from "../../frontend/src/App";
import { decodificarQuadro, type CodigoLido } from "../../frontend/src/camera/decodificador";
import { TelaCamera } from "../../frontend/src/camera/TelaCamera";
import { INTERVALO_LEITURA_CAMERA_MS as INTERVALO } from "../../frontend/src/config";

vi.mock("../../frontend/src/camera/decodificador", () => ({ decodificarQuadro: vi.fn() }));

// O `App` envia cada código lido; a resposta simulada evita a rede.
vi.mock("../../frontend/src/api/cliente", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("../../frontend/src/api/cliente")>()),
  enviarTexto: vi.fn(async (codigo: CodigoLido) => [{ ...codigo, tipo: "texto", dados: null }]),
}));

const QR: CodigoLido = { texto: "código fictício", formato: "qr_code" };
const EAN: CodigoLido = { texto: "7891234567895", formato: "ean_13" };

const decodificar = vi.mocked(decodificarQuadro);
const enviar = vi.mocked(enviarTexto);

/** Só confirma que nada chega à rede. */
const buscar = vi.fn<typeof fetch>();
const getUserMedia = vi.fn<MediaDevices["getUserMedia"]>();
const aoLer = vi.fn<(codigos: CodigoLido[]) => void>();
const aoEnviarImagem = vi.fn<() => void>();
const drawImage = vi.fn();
const getImageData = vi.fn((_x: number, _y: number, width: number, height: number) => ({
  width,
  height,
}));

/** Vídeo simulado; como no navegador, pausar antes de ele começar rejeita `play()`. */
const video = {
  tocando: false,
  readyState: 0,
  largura: 0,
  altura: 0,
  atribuicoes: [] as unknown[],
  rejeitarInicio: undefined as ((falha: unknown) => void) | undefined,
};

function simularPropriedade(alvo: object, nome: string, descritor: PropertyDescriptor) {
  const original = Object.getOwnPropertyDescriptor(alvo, nome);
  Object.defineProperty(alvo, nome, { configurable: true, ...descritor });
  return () => {
    if (original) Object.defineProperty(alvo, nome, original);
    else Reflect.deleteProperty(alvo, nome);
  };
}

let restauracoes: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  // Sem `globals` no Vitest, a Testing Library não ativa os avisos de `act`.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", buscar.mockReset());
  vi.spyOn(console, "error");

  for (const simulada of [getUserMedia, aoLer, aoEnviarImagem, drawImage]) simulada.mockReset();
  getImageData.mockClear();
  enviar.mockClear();
  decodificar.mockReset().mockResolvedValue([]);
  Object.assign(video, {
    tocando: false,
    readyState: HTMLMediaElement.HAVE_ENOUGH_DATA,
    largura: 640,
    altura: 480,
    atribuicoes: [],
    rejeitarInicio: undefined,
  });

  const prototipo = HTMLVideoElement.prototype;
  restauracoes = [
    simularPropriedade(navigator, "mediaDevices", { value: { getUserMedia } }),
    simularPropriedade(prototipo, "readyState", { get: () => video.readyState }),
    simularPropriedade(prototipo, "videoWidth", { get: () => video.largura }),
    simularPropriedade(prototipo, "videoHeight", { get: () => video.altura }),
    simularPropriedade(prototipo, "srcObject", {
      get: () => video.atribuicoes.at(-1) ?? null,
      set: (stream) => video.atribuicoes.push(stream),
    }),
  ];
  vi.spyOn(prototipo, "play").mockImplementation(async () => {
    video.tocando = true;
  });
  vi.spyOn(prototipo, "pause").mockImplementation(() => {
    video.tocando = false;
    video.rejeitarInicio?.(new DOMException("falha simulada", "AbortError"));
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
    getImageData,
  } as unknown as null);
});

afterEach(() => {
  // Desmonta antes de restaurar, porque a limpeza da tela ainda pausa o vídeo.
  cleanup();
  const erros = vi.mocked(console.error).mock.calls;
  restauracoes.forEach((restaurar) => restaurar());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  expect(erros).toEqual([]);
  expect(buscar).not.toHaveBeenCalled();
});

function criarPromessa<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (falha: unknown) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return {
    promessa,
    resolver: (valor: T) => act(async () => resolver(valor)),
    rejeitar: (falha: unknown) => act(async () => rejeitar(falha)),
  };
}

function criarStream() {
  const track = Object.assign(new EventTarget(), {
    readyState: "live",
    stop: () => void (track.readyState = "ended"),
  });
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  return { stream: stream as unknown as MediaStream, track };
}

const avancar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const obterBotao = (name: string) => screen.getByRole("button", { name });

/** O `userEvent` trava com os temporizadores falsos do Vitest. Como nele, o clique leva o foco. */
const clicarEm = (elemento: HTMLElement) =>
  act(async () => {
    elemento.focus();
    elemento.click();
  });

const clicar = (nome: string) => clicarEm(obterBotao(nome));
const abrirAba = (name: string) => clicarEm(screen.getByRole("tab", { name }));

async function ligar() {
  const falso = criarStream();
  getUserMedia.mockResolvedValueOnce(falso.stream);
  await clicar("Iniciar câmera");
  expect(falso.track.readyState).toBe("live");
  return falso;
}

/** Deixa uma decodificação em andamento, para ser respondida quando o teste quiser. */
async function iniciarDecodificacao() {
  const decodificacao = criarPromessa<CodigoLido[]>();
  const anteriores = decodificar.mock.calls.length;
  decodificar.mockReturnValueOnce(decodificacao.promessa);
  await avancar(INTERVALO);
  expect(decodificar).toHaveBeenCalledTimes(anteriores + 1);
  return decodificacao;
}

async function ler(...codigos: CodigoLido[]) {
  decodificar.mockResolvedValueOnce(codigos);
  await avancar(INTERVALO);
}

const montarTela = () => render(<TelaCamera aoLer={aoLer} aoEnviarImagem={aoEnviarImagem} />);

/** Tudo o que a tela mostra, para que cada estado também recuse o que sobrar de outro. */
const resumirTela = () => ({
  textos: [...document.querySelectorAll(".tela-camera p")].map((p) => p.textContent),
  alertas: screen.queryAllByRole("alert").map((alerta) => alerta.textContent),
  botoes: [...document.querySelectorAll(".tela-camera button")].map((b) => b.textContent),
  video: document.querySelector("video") !== null,
  guia: document.querySelector(".guia") !== null,
});

const TEXTO_FALHA = "Não foi possível ler os códigos. Tente de novo.";

const PARADA = {
  textos: ["Inicie a câmera para ler um QR Code ou código de barras."],
  alertas: [],
  botoes: ["Iniciar câmera"],
  video: false,
  guia: false,
};
const INICIANDO = { ...PARADA, textos: ["Permita o uso da câmera, se o navegador pedir."] };
const LENDO = {
  textos: ["Aponte a câmera para o código."],
  alertas: [],
  botoes: ["Desligar câmera"],
  video: true,
  guia: true,
};
const LIDA = {
  ...LENDO,
  textos: ["Leitura pausada."],
  botoes: ["Ler de novo", "Desligar câmera"],
  guia: false,
};
const FALHA = { ...LIDA, textos: [TEXTO_FALHA], alertas: [TEXTO_FALHA] };

test("passa de parada a iniciando, lendo, lida e parada", async () => {
  const pedido = criarPromessa<MediaStream>();
  getUserMedia.mockReturnValueOnce(pedido.promessa);
  montarTela();
  await avancar(INTERVALO * 3);
  expect(resumirTela()).toEqual(PARADA);
  expect(getUserMedia).not.toHaveBeenCalled();

  await clicar("Iniciar câmera");
  expect(resumirTela()).toEqual(INICIANDO);
  // `disabled` tiraria o foco do botão.
  expect(obterBotao("Iniciar câmera")).toBeEnabled();
  expect(obterBotao("Iniciar câmera")).toHaveAttribute("aria-disabled", "true");
  await clicar("Iniciar câmera");
  expect(getUserMedia).toHaveBeenCalledTimes(1);

  await pedido.resolver(criarStream().stream);
  expect(resumirTela()).toEqual(LENDO);
  expect(obterBotao("Desligar câmera")).toHaveAttribute("aria-disabled", "false");

  await ler(QR);
  expect(resumirTela()).toEqual(LIDA);

  await clicar("Desligar câmera");
  expect(resumirTela()).toEqual(PARADA);
});

/** Trecho que orienta o usuário em cada erro; nenhum deles pode servir a outro erro. */
const ORIENTACOES = {
  permissao_negada: /Libere a câmera nas configurações/,
  camera_ausente: /Nenhuma câmera foi encontrada/,
  camera_em_uso: /Feche outros programas/,
  navegador_sem_suporte: /https:\/\//,
  desconhecido: /Não foi possível usar a câmera/,
};
type Erro = keyof typeof ORIENTACOES;

const DETALHE = "detalhe técnico fictício";
const recusarCom = (nome: string) => () =>
  void getUserMedia.mockRejectedValueOnce(new DOMException(DETALHE, nome));

/** O `afterEach` desfaz a troca, junto com a feita no `beforeEach`. */
const trocarMediaDevices = (value: unknown) => () =>
  void Object.defineProperty(navigator, "mediaDevices", { configurable: true, value });

const FALHAS_CAMERA: [string, Erro, () => void][] = [
  ["NotAllowedError", "permissao_negada", recusarCom("NotAllowedError")],
  ["SecurityError", "permissao_negada", recusarCom("SecurityError")],
  ["NotFoundError", "camera_ausente", recusarCom("NotFoundError")],
  ["NotReadableError", "camera_em_uso", recusarCom("NotReadableError")],
  ["AbortError", "camera_em_uso", recusarCom("AbortError")],
  ["OverconstrainedError", "desconhecido", recusarCom("OverconstrainedError")],
  ["sem mediaDevices", "navegador_sem_suporte", trocarMediaDevices(undefined)],
  ["sem getUserMedia", "navegador_sem_suporte", trocarMediaDevices({})],
];

test.each(FALHAS_CAMERA)("falha da câmera (%s) mostra só a orientação de %s", async (nome, erro, falhar) => {
  montarTela();
  falhar();
  await clicar("Iniciar câmera");

  const alerta = screen.getByRole("alert");
  const mensagem = alerta.textContent;
  const orientacoes = Object.entries(ORIENTACOES).filter(([, trecho]) => trecho.test(mensagem));
  expect(orientacoes.map(([id]) => id)).toEqual([erro]);
  // A ordem dos botões também é conferida; o envio fica depois da ação principal.
  expect(resumirTela()).toEqual({
    ...PARADA,
    textos: [mensagem],
    alertas: [mensagem],
    botoes: ["Iniciar câmera", "Enviar uma imagem"],
  });
  expect(alerta).not.toContainElement(obterBotao("Enviar uma imagem"));
  expect(obterBotao("Iniciar câmera")).toHaveFocus();
  expect(obterBotao("Iniciar câmera")).toHaveAttribute("aria-disabled", "false");
  for (const detalhe of [nome, erro, DETALHE]) expect(document.body.innerHTML).not.toContain(detalhe);
});

test.each(FALHAS_CAMERA)("o mesmo erro repetido (%s) é alertado de novo", async (_nome, _erro, falhar) => {
  const { rerender } = montarTela();
  falhar();
  await clicar("Iniciar câmera");
  const primeiro = screen.getByRole("alert");

  // Sem nova tentativa, o alerta não pode ser anunciado outra vez.
  rerender(<TelaCamera aoLer={aoLer} aoEnviarImagem={aoEnviarImagem} />);
  expect(screen.getByRole("alert")).toBe(primeiro);

  falhar();
  await clicar("Iniciar câmera");
  const segundo = screen.getByRole("alert");
  expect(segundo).not.toBe(primeiro);
  expect(segundo.textContent).toBe(primeiro.textContent);
  expect(obterBotao("Iniciar câmera")).toHaveFocus();
});

test("nova tentativa depois do erro remove o aviso e liga a câmera", async () => {
  montarTela();
  recusarCom("NotAllowedError")();
  await clicar("Iniciar câmera");
  expect(screen.getByRole("alert")).toBeInTheDocument();

  const pedido = criarPromessa<MediaStream>();
  getUserMedia.mockReturnValueOnce(pedido.promessa);
  await clicar("Iniciar câmera");
  expect(resumirTela()).toEqual(INICIANDO);

  await pedido.resolver(criarStream().stream);
  expect(resumirTela()).toEqual(LENDO);
});

test("Enviar uma imagem só avisa quando clicado, sem pedir a câmera", async () => {
  montarTela();
  recusarCom("NotFoundError")();
  await clicar("Iniciar câmera");
  expect(aoEnviarImagem).not.toHaveBeenCalled();

  await clicar("Enviar uma imagem");
  expect(aoEnviarImagem).toHaveBeenCalledTimes(1);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
});

test("o vídeo recebe o stream, tem nome e toca mudo dentro da página", async () => {
  montarTela();
  const { stream } = await ligar();

  const elemento = screen.getByLabelText<HTMLVideoElement>("Imagem da câmera");
  expect(elemento.tagName).toBe("VIDEO");
  expect(elemento).toHaveAttribute("playsinline");
  expect(elemento.muted).toBe(true);
  expect(video.atribuicoes).toEqual([stream]);
  expect(video.tocando).toBe(true);
});

test("cada decodificação espera a anterior terminar e mais um intervalo", async () => {
  montarTela();
  await ligar();
  await avancar(INTERVALO - 1);
  expect(decodificar).not.toHaveBeenCalled();

  const primeira = criarPromessa<CodigoLido[]>();
  const segunda = criarPromessa<CodigoLido[]>();
  decodificar.mockReturnValueOnce(primeira.promessa).mockReturnValueOnce(segunda.promessa);
  await avancar(1);
  expect(decodificar).toHaveBeenCalledTimes(1);

  await avancar(INTERVALO * 10);
  expect(decodificar).toHaveBeenCalledTimes(1);

  await primeira.resolver([]);
  await avancar(INTERVALO - 1);
  expect(decodificar).toHaveBeenCalledTimes(1);
  await avancar(1);
  expect(decodificar).toHaveBeenCalledTimes(2);

  await avancar(INTERVALO * 10);
  expect(decodificar).toHaveBeenCalledTimes(2);
  expect(aoLer.mock.calls).toEqual([[[]]]);
});

test("só captura quadros depois que o vídeo começa", async () => {
  const inicio = criarPromessa<void>();
  vi.mocked(HTMLVideoElement.prototype.play).mockReturnValueOnce(inicio.promessa);
  montarTela();
  await ligar();
  await avancar(INTERVALO * 3);
  expect(decodificar).not.toHaveBeenCalled();

  await inicio.resolver();
  await avancar(INTERVALO);
  expect(decodificar).toHaveBeenCalledTimes(1);
});

test("decodifica o quadro atual do vídeo, inclusive quando a resolução muda", async () => {
  montarTela();
  await ligar();

  for (const [largura, altura] of [[640, 480], [480, 640]]) {
    Object.assign(video, { largura, altura });
    await avancar(INTERVALO);
    expect(decodificar).toHaveBeenLastCalledWith({ width: largura, height: altura });
    const canvas = vi.mocked(HTMLCanvasElement.prototype.getContext).mock.contexts.at(-1);
    expect(canvas).toMatchObject({ width: largura, height: altura });
  }
  expect(drawImage.mock.calls).toEqual(Array(2).fill([document.querySelector("video"), 0, 0]));
});

test.each([
  ["sem dados", { readyState: 1 }],
  ["sem largura", { largura: 0 }],
  ["sem altura", { altura: 0 }],
])("quadro %s é ignorado, e a leitura continua", async (_nome, ausencia) => {
  const completo = { ...video };
  montarTela();
  Object.assign(video, ausencia);
  await ligar();

  await avancar(INTERVALO * 3);
  expect(decodificar).not.toHaveBeenCalled();
  expect(drawImage).not.toHaveBeenCalled();
  expect(resumirTela()).toEqual(LENDO);

  const { readyState, largura, altura } = completo;
  Object.assign(video, { readyState, largura, altura });
  await avancar(INTERVALO);
  expect(decodificar).toHaveBeenCalledTimes(1);
});

test("ao ler, descarta repetidos, avisa uma vez e pausa com a câmera ligada", async () => {
  const mesmoTexto: CodigoLido = { ...EAN, formato: "code_128" };
  montarTela();
  const { track } = await ligar();

  await ler(QR, EAN, { ...QR }, mesmoTexto, { ...EAN });
  await avancar(INTERVALO * 10);

  expect(aoLer.mock.calls).toEqual([[[]], [[QR, EAN, mesmoTexto]]]);
  expect(decodificar).toHaveBeenCalledTimes(1);
  expect(video.tocando).toBe(false);
  expect(track.readyState).toBe("live");
});

test("ler de novo limpa a lista e retoma sem pedir a câmera outra vez", async () => {
  montarTela();
  const { stream } = await ligar();
  await ler(QR);
  aoLer.mockClear();

  await clicar("Ler de novo");
  expect(aoLer.mock.calls).toEqual([[[]]]);
  expect(resumirTela()).toEqual(LENDO);
  expect(video.tocando).toBe(true);
  // Logo após retomar, o vídeo ainda mostra o quadro já lido.
  await avancar(INTERVALO - 1);
  expect(decodificar).toHaveBeenCalledTimes(1);

  decodificar.mockResolvedValueOnce([EAN]);
  await avancar(1);
  expect(aoLer.mock.calls).toEqual([[[]], [[EAN]]]);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  // Atribuir de novo o mesmo stream reiniciaria o vídeo.
  expect(video.atribuicoes).toEqual([stream]);
});

test("um novo aoLer durante a leitura é o avisado, sem reiniciá-la", async () => {
  const { rerender } = montarTela();
  await ligar();
  const decodificacao = await iniciarDecodificacao();
  const novo = vi.fn();

  rerender(<TelaCamera aoLer={novo} aoEnviarImagem={aoEnviarImagem} />);
  await decodificacao.resolver([QR]);

  expect(novo.mock.calls).toEqual([[[QR]]]);
  expect(aoLer.mock.calls).toEqual([[[]]]);
});

type Camera = Awaited<ReturnType<typeof ligar>>;

const ENCERRAMENTOS: [string, (camera: Camera) => unknown][] = [
  ["desligar", () => clicar("Desligar câmera")],
  ["desmontar", () => cleanup()],
  [
    "interrupção externa",
    ({ track }) => act(async () => void track.dispatchEvent(new Event("ended"))),
  ],
];

test.each(ENCERRAMENTOS)("%s encerra a câmera e descarta o atrasado", async (_nome, encerrar) => {
  montarTela();
  const camera = await ligar();
  const decodificacao = await iniciarDecodificacao();

  await encerrar(camera);
  expect(camera.track.readyState).toBe("ended");
  expect(video.tocando).toBe(false);

  await decodificacao.resolver([QR]);
  await avancar(INTERVALO * 3);
  expect(aoLer.mock.calls).toEqual([[[]]]);
  expect(decodificar).toHaveBeenCalledTimes(1);
});

test.each(ENCERRAMENTOS)("%s durante o intervalo impede a próxima leitura", async (_nome, encerrar) => {
  montarTela();
  const camera = await ligar();
  await avancar(INTERVALO / 2);

  await encerrar(camera);
  await avancar(INTERVALO * 3);

  expect(decodificar).not.toHaveBeenCalled();
  expect(drawImage).not.toHaveBeenCalled();
});

test.each(["leitura", "falha"])("%s atrasada não afeta a câmera religada", async (resposta) => {
  montarTela();
  await ligar();
  const antiga = await iniciarDecodificacao();
  await clicar("Desligar câmera");
  const { stream } = await ligar();

  await (resposta === "leitura" ? antiga.resolver([QR]) : antiga.rejeitar(new Error("simulada")));
  expect(resumirTela()).toEqual(LENDO);
  expect(video.atribuicoes.at(-1)).toBe(stream);

  await ler(EAN);
  expect(aoLer.mock.calls).toEqual([[[]], [[]], [[EAN]]]);
});

test("desligar antes de o vídeo começar não é tratado como falha", async () => {
  montarTela();
  vi.mocked(HTMLVideoElement.prototype.play).mockImplementationOnce(
    () => new Promise((_resolver, rejeitar) => (video.rejeitarInicio = rejeitar)),
  );
  await ligar();
  await clicar("Desligar câmera");
  expect(resumirTela()).toEqual(PARADA);

  await ligar();
  expect(resumirTela()).toEqual(LENDO);
});

test.each([
  ["do decodificador", () => decodificar.mockRejectedValueOnce(new Error("simulada"))],
  [
    "de play()",
    () =>
      vi
        .mocked(HTMLVideoElement.prototype.play)
        .mockRejectedValueOnce(new DOMException("simulada", "NotAllowedError")),
  ],
  [
    "do canvas",
    () => vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null),
  ],
])("falha %s para a leitura e permite tentar de novo", async (_nome, falhar) => {
  montarTela();
  falhar();
  const { track } = await ligar();
  await avancar(INTERVALO);
  expect(resumirTela()).toEqual(FALHA);
  expect(track.readyState).toBe("live");

  const tentativas = decodificar.mock.calls.length;
  await avancar(INTERVALO * 10);
  expect(decodificar).toHaveBeenCalledTimes(tentativas);

  await clicar("Ler de novo");
  expect(resumirTela()).toEqual(LENDO);
  await ler(QR);
  expect(aoLer).toHaveBeenLastCalledWith([QR]);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
});

test.each([
  ["leitura", () => ler(QR)],
  ["falha", () => {
    decodificar.mockRejectedValueOnce(new Error("simulada"));
    return avancar(INTERVALO);
  }],
])("religar depois de %s volta a ler", async (_nome, pausar) => {
  montarTela();
  await ligar();
  await pausar();
  await clicar("Desligar câmera");

  await ligar();

  expect(resumirTela()).toEqual(LENDO);
  expect(aoLer).toHaveBeenLastCalledWith([]);
});

test("o foco permanece no botão ao ligar e desligar", async () => {
  montarTela();
  const botao = obterBotao("Iniciar câmera");

  await ligar();
  expect(obterBotao("Desligar câmera")).toBe(botao);
  expect(botao).toHaveFocus();

  await clicar("Desligar câmera");
  expect(obterBotao("Iniciar câmera")).toBe(botao);
  expect(botao).toHaveFocus();
});

test("ler de novo passa o foco a Desligar câmera", async () => {
  montarTela();
  await ligar();
  await ler(QR);

  await clicar("Ler de novo");

  expect(obterBotao("Desligar câmera")).toHaveFocus();
});

const obterContagem = () =>
  within(screen.getByRole("region", { name: "Resultados" })).getByRole("status").textContent;

const obterConteudos = () =>
  screen
    .queryAllByRole("article")
    .map((cartao) => within(cartao).getByRole("group", { name: /^Conteúdo do código/ }).textContent);

test.each([
  [[QR], [QR.texto], "1 código lido."],
  [[QR, EAN], [QR.texto, EAN.texto], "2 códigos lidos."],
  [[QR, { ...QR }], [QR.texto], "1 código lido."],
])("no App, a contagem e os cartões acompanham a leitura (%#)", async (codigos, textos, contagem) => {
  render(<App />);
  await ligar();
  expect(obterContagem()).toBe("Nenhum código lido ainda.");

  await ler(...codigos);
  // A igualdade exata garante que o conteúdo fique fora do `status`.
  expect(obterContagem()).toBe(contagem);
  expect(obterConteudos()).toEqual(textos);

  await clicar("Ler de novo");
  expect(obterContagem()).toBe("Nenhum código lido ainda.");
  expect(screen.queryAllByRole("article")).toEqual([]);
  for (const texto of textos) expect(document.body).not.toHaveTextContent(texto);
});

test("no App, trocar de aba desliga a câmera, mantém a lista e não a religa ao voltar", async () => {
  render(<App />);
  const { track } = await ligar();
  await ler(QR);

  await abrirAba("Imagem");
  expect(track.readyState).toBe("ended");
  expect(obterContagem()).toBe("1 código lido.");

  await abrirAba("Câmera");
  await avancar(INTERVALO * 3);
  expect(resumirTela()).toEqual(PARADA);
  expect(obterContagem()).toBe("1 código lido.");
  expect(getUserMedia).toHaveBeenCalledTimes(1);
});

test("no App, Enviar uma imagem leva à aba Imagem, com o foco, e remove o aviso", async () => {
  render(<App />);
  recusarCom("NotAllowedError")();
  await clicar("Iniciar câmera");
  expect(screen.getByRole("alert")).toBeInTheDocument();

  await clicar("Enviar uma imagem");
  const aba = screen.getByRole("tab", { name: "Imagem" });
  expect(aba).toHaveAttribute("aria-selected", "true");
  expect(aba).toHaveFocus();
  expect(screen.getByRole("tabpanel", { name: "Imagem" })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Enviar uma imagem" })).not.toBeInTheDocument();

  await abrirAba("Câmera");
  expect(resumirTela()).toEqual(PARADA);
});

test("no App, uma leitura que termina depois da troca de aba é descartada", async () => {
  render(<App />);
  const { track } = await ligar();
  const decodificacao = await iniciarDecodificacao();

  await abrirAba("Imagem");
  expect(track.readyState).toBe("ended");
  expect(video.tocando).toBe(false);
  await decodificacao.resolver([QR]);
  await avancar(INTERVALO * 3);

  expect(obterContagem()).toBe("Nenhum código lido ainda.");
  expect(decodificar).toHaveBeenCalledTimes(1);
});

test("funciona em StrictMode, com um só pedido e um só laço de leitura", async () => {
  render(<App />, { wrapper: StrictMode });
  await avancar(INTERVALO * 3);
  expect(getUserMedia).not.toHaveBeenCalled();

  const { track } = await ligar();
  await avancar(INTERVALO);
  expect(decodificar).toHaveBeenCalledTimes(1);
  await ler(QR);
  expect(decodificar).toHaveBeenCalledTimes(2);
  expect(obterContagem()).toBe("1 código lido.");
  expect(enviar.mock.calls.map(([codigo]) => codigo)).toEqual([QR]);

  await clicar("Ler de novo");
  expect(resumirTela()).toEqual(LENDO);
  await ler(QR, EAN);
  expect(obterContagem()).toBe("2 códigos lidos.");
  expect(enviar.mock.calls.map(([codigo]) => codigo)).toEqual([QR, QR, EAN]);
  expect(getUserMedia).toHaveBeenCalledTimes(1);

  await abrirAba("Imagem");
  expect(track.readyState).toBe("ended");
  await abrirAba("Câmera");
  await ligar();
  expect(resumirTela()).toEqual(LENDO);
});
