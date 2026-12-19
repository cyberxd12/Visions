import { act, cleanup, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { enviarTextos } from "../../frontend/src/api/cliente";
import { App } from "../../frontend/src/App";
import {
  decodificarQuadro,
  type CodigoLido,
  type CodigoLocalizado,
} from "../../frontend/src/camera/decodificador";
import { TelaCamera } from "../../frontend/src/camera/TelaCamera";
import {
  ESPERA_SEM_CODIGO_NOVO_MS,
  INTERVALO_LEITURA_CAMERA_MS as INTERVALO,
  MINIMO_QUADROS_SEM_CODIGO_NOVO,
  TETO_LEITURA_MS,
} from "../../frontend/src/config";

vi.mock("../../frontend/src/camera/decodificador", () => ({ decodificarQuadro: vi.fn() }));

// O `App` envia os códigos lidos; a resposta simulada evita a rede.
vi.mock("../../frontend/src/api/cliente", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("../../frontend/src/api/cliente")>()),
  enviarTextos: vi.fn(async (codigos: CodigoLido[]) =>
    codigos.map((codigo) => ({ ...codigo, tipo: "texto", dados: null })),
  ),
}));

const QR: CodigoLido = { texto: "código fictício", formato: "qr_code" };
const EAN: CodigoLido = { texto: "7891234567895", formato: "ean_13" };
/** Só vale depois de aparecer em dois quadros. */
const ITF: CodigoLido = { texto: "17891234567892", formato: "itf" };

/** Da última novidade à conclusão, com a decodificação simulada sem demora. */
const ATE_CONCLUIR =
  INTERVALO *
  Math.max(Math.ceil(ESPERA_SEM_CODIGO_NOVO_MS / INTERVALO), MINIMO_QUADROS_SEM_CODIGO_NOVO);

/** Dá a cada código uma posição própria no quadro, como faz o decodificador. */
const localizar = (codigos: CodigoLido[]): CodigoLocalizado[] =>
  codigos.map((codigo, indice) => {
    const x = indice * 100;
    return {
      ...codigo,
      cantos: [
        { x, y: 10 },
        { x: x + 50, y: 12 },
        { x: x + 48, y: 60 },
        { x: x + 2, y: 58 },
      ],
    };
  });

const decodificar = vi.mocked(decodificarQuadro);
const enviar = vi.mocked(enviarTextos);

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
  const decodificacao = criarPromessa<CodigoLocalizado[]>();
  const anteriores = decodificar.mock.calls.length;
  decodificar.mockReturnValueOnce(decodificacao.promessa);
  await avancar(INTERVALO);
  expect(decodificar).toHaveBeenCalledTimes(anteriores + 1);
  return {
    resolver: (...codigos: CodigoLido[]) => decodificacao.resolver(localizar(codigos)),
    rejeitar: decodificacao.rejeitar,
  };
}

/** Um quadro com estes códigos; os seguintes ficam vazios até o teste dizer o contrário. */
async function ler(...codigos: CodigoLido[]) {
  decodificar.mockResolvedValueOnce(localizar(codigos));
  await avancar(INTERVALO);
}

async function lerAteConcluir(...codigos: CodigoLido[]) {
  await ler(...codigos);
  await avancar(ATE_CONCLUIR);
}

const montarTela = () => render(<TelaCamera aoLer={aoLer} aoEnviarImagem={aoEnviarImagem} />);

/** Tudo o que a tela mostra, para que cada estado também recuse o que sobrar de outro. */
const resumirTela = () => ({
  textos: [...document.querySelectorAll(".tela-camera p")].map((p) => p.textContent),
  alertas: screen.queryAllByRole("alert").map((alerta) => alerta.textContent),
  botoes: [...document.querySelectorAll(".tela-camera button")].map((b) => b.textContent),
  video: document.querySelector("video") !== null,
  guia: document.querySelector(".guia") !== null,
  contornos: document.querySelectorAll(".contorno-codigos g").length,
});

const TEXTO_FALHA = "Não foi possível ler os códigos. Tente de novo.";

const PARADA = {
  textos: ["Inicie a câmera para ler um QR Code ou código de barras."],
  alertas: [],
  botoes: ["Iniciar câmera"],
  video: false,
  guia: false,
  contornos: 0,
};
const INICIANDO = { ...PARADA, textos: ["Permita o uso da câmera, se o navegador pedir."] };
const LENDO = {
  textos: ["Aponte a câmera para o código."],
  alertas: [],
  botoes: ["Desligar câmera"],
  video: true,
  guia: true,
  contornos: 0,
};
/** `contornos` conta só os códigos visíveis no último quadro. */
const ENCONTRADOS = (quantidade: number, contornos: number) => ({
  ...LENDO,
  textos: [quantidade === 1 ? "1 código encontrado." : `${quantidade} códigos encontrados.`],
  contornos,
});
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
  expect(resumirTela()).toEqual(ENCONTRADOS(1, 1));
  await avancar(ATE_CONCLUIR);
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

  const primeira = criarPromessa<CodigoLocalizado[]>();
  const segunda = criarPromessa<CodigoLocalizado[]>();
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

test("ao concluir, entrega sem repetidos, uma só vez, e pausa com a câmera ligada", async () => {
  const mesmoTexto: CodigoLido = { ...EAN, formato: "code_128" };
  montarTela();
  const { track } = await ligar();

  await ler(QR, EAN, { ...QR }, mesmoTexto, { ...EAN });
  expect(video.tocando).toBe(true);
  await avancar(ATE_CONCLUIR);
  const quadros = decodificar.mock.calls.length;
  await avancar(INTERVALO * 10);

  // A igualdade também recusa a posição dos códigos, que só serve à tela.
  expect(aoLer.mock.calls).toEqual([[[]], [[QR, EAN, mesmoTexto]]]);
  expect(decodificar).toHaveBeenCalledTimes(quadros);
  expect(video.tocando).toBe(false);
  expect(track.readyState).toBe("live");
});

test("códigos de quadros diferentes chegam em uma única chamada", async () => {
  const outro: CodigoLido = { texto: "PECA-02", formato: "code_128" };
  montarTela();
  await ligar();

  await ler(QR);
  await ler(EAN, QR);
  await ler();
  await ler(outro);
  expect(aoLer.mock.calls).toEqual([[[]]]);

  await avancar(ATE_CONCLUIR);
  expect(aoLer.mock.calls).toEqual([[[]], [[QR, EAN, outro]]]);
});

test("só conclui depois da espera completa, reiniciada por um código novo", async () => {
  montarTela();
  await ligar();
  await ler(QR);
  await avancar(ATE_CONCLUIR - INTERVALO);
  await ler(EAN, QR);
  // Continuar vendo os mesmos códigos não adia o fim.
  decodificar.mockResolvedValue(localizar([QR, EAN]));

  await avancar(ATE_CONCLUIR - 1);
  expect(resumirTela()).toEqual(ENCONTRADOS(2, 2));
  expect(aoLer.mock.calls).toEqual([[[]]]);

  await avancar(1);
  expect(resumirTela()).toEqual(LIDA);
  expect(aoLer.mock.calls).toEqual([[[]], [[QR, EAN]]]);
});

test("sem nenhum código, a leitura não termina sozinha", async () => {
  montarTela();
  await ligar();

  await avancar(TETO_LEITURA_MS * 2);

  expect(resumirTela()).toEqual(LENDO);
  expect(aoLer.mock.calls).toEqual([[[]]]);
});

test("códigos novos sem parar não passam do teto de tempo", async () => {
  let quadro = 0;
  decodificar.mockImplementation(async () =>
    localizar([{ texto: `código ${++quadro}`, formato: "qr_code" }]),
  );
  montarTela();
  await ligar();
  await avancar(INTERVALO);

  const ateTeto = Math.ceil(TETO_LEITURA_MS / INTERVALO) * INTERVALO;
  await avancar(ateTeto - 1);
  expect(aoLer.mock.calls).toEqual([[[]]]);

  await avancar(1);
  expect(resumirTela()).toEqual(LIDA);
  const lidos = Array.from({ length: quadro }, (_, indice) => ({
    texto: `código ${indice + 1}`,
    formato: "qr_code",
  }));
  expect(aoLer.mock.calls).toEqual([[[]], [lidos]]);
});

test("um quadro demorado não conclui a leitura sozinho", async () => {
  montarTela();
  await ligar();
  await ler(QR);

  const demorada = await iniciarDecodificacao();
  await avancar(ATE_CONCLUIR * 2);
  await demorada.resolver();
  expect(resumirTela()).toEqual(ENCONTRADOS(1, 0));

  await avancar(INTERVALO * (MINIMO_QUADROS_SEM_CODIGO_NOVO - 1));
  expect(resumirTela()).toEqual(LIDA);
});

test("quadro não capturado não conta para concluir", async () => {
  montarTela();
  await ligar();
  await ler(QR);

  video.readyState = HTMLMediaElement.HAVE_METADATA;
  await avancar(ATE_CONCLUIR * 2);
  expect(decodificar).toHaveBeenCalledTimes(1);
  expect(resumirTela()).toEqual(ENCONTRADOS(1, 1));

  // O tempo já passou, mas ainda faltam os quadros analisados.
  video.readyState = HTMLMediaElement.HAVE_ENOUGH_DATA;
  await avancar(INTERVALO * (MINIMO_QUADROS_SEM_CODIGO_NOVO - 1));
  expect(resumirTela()).toEqual(ENCONTRADOS(1, 0));
  await avancar(INTERVALO);
  expect(resumirTela()).toEqual(LIDA);
  expect(aoLer.mock.calls).toEqual([[[]], [[QR]]]);
});

test("ITF visto uma só vez não entra; visto em dois quadros, entra", async () => {
  montarTela();
  await ligar();
  await ler(ITF, QR);
  expect(resumirTela()).toEqual(ENCONTRADOS(1, 1));
  await avancar(ATE_CONCLUIR);
  expect(aoLer.mock.calls).toEqual([[[]], [[QR]]]);

  // O visto na leitura anterior também não vale como o primeiro dos dois.
  await clicar("Ler de novo");
  await ler(ITF);
  expect(resumirTela()).toEqual(LENDO);
  await ler(ITF);
  expect(resumirTela()).toEqual(ENCONTRADOS(1, 1));
  await avancar(ATE_CONCLUIR);
  expect(aoLer).toHaveBeenLastCalledWith([ITF]);
});

/** Os pontos de cada contorno; os dois polígonos de cada grupo precisam coincidir. */
const obterContornos = () =>
  [...document.querySelectorAll(".contorno-codigos g")].map((grupo) => {
    const [pontos, ...outros] = new Set(
      [...grupo.querySelectorAll("polygon")].map((poligono) => poligono.getAttribute("points")),
    );
    expect(outros).toEqual([]);
    return pontos;
  });

const PRIMEIRA_POSICAO = "0,10 50,12 48,60 2,58";
const SEGUNDA_POSICAO = "100,10 150,12 148,60 102,58";

test("o contorno acompanha os códigos do último quadro e some quando eles saem", async () => {
  montarTela();
  await ligar();
  await ler(QR, EAN);
  expect(obterContornos()).toEqual([PRIMEIRA_POSICAO, SEGUNDA_POSICAO]);

  // O QR sai, e o EAN muda de lugar.
  await ler(EAN);
  expect(obterContornos()).toEqual([PRIMEIRA_POSICAO]);
  expect(resumirTela()).toEqual(ENCONTRADOS(2, 1));

  await ler();
  expect(document.querySelector(".contorno-codigos")).toBeNull();
  expect(resumirTela()).toEqual(ENCONTRADOS(2, 0));

  await ler(QR);
  expect(resumirTela()).toEqual(ENCONTRADOS(2, 1));
});

test("ITF só é contornado depois de confirmado", async () => {
  montarTela();
  await ligar();
  await ler(QR, ITF);
  expect(obterContornos()).toEqual([PRIMEIRA_POSICAO]);

  await ler(QR, ITF);
  expect(obterContornos()).toEqual([PRIMEIRA_POSICAO, SEGUNDA_POSICAO]);
});

test("o contorno usa o tamanho do quadro lido, inclusive quando a resolução muda", async () => {
  montarTela();
  await ligar();

  for (const [largura, altura] of [[640, 480], [480, 640]]) {
    Object.assign(video, { largura, altura });
    await ler(QR);
    const contorno = document.querySelector(".visor .contorno-codigos");
    expect(contorno).toHaveAttribute("viewBox", `0 0 ${largura} ${altura}`);
    expect(contorno).toHaveAttribute("aria-hidden", "true");
  }
});

test.each<[string, object, () => Promise<unknown>]>([
  ["ao concluir", LIDA, () => avancar(ATE_CONCLUIR)],
  ["ao falhar", LIDA, () => {
    decodificar.mockRejectedValueOnce(new Error("simulada"));
    return avancar(INTERVALO);
  }],
  ["ao desligar", PARADA, () => clicar("Desligar câmera")],
])("o contorno some %s e não volta na leitura seguinte", async (_nome, final, terminar) => {
  montarTela();
  await ligar();
  // O código continua à vista até o fim.
  decodificar.mockResolvedValue(localizar([QR]));
  await avancar(INTERVALO);
  expect(resumirTela()).toEqual(ENCONTRADOS(1, 1));

  await terminar();
  expect(resumirTela()).toEqual(final);

  decodificar.mockResolvedValue([]);
  if (final === PARADA) await ligar();
  else await clicar("Ler de novo");
  expect(resumirTela()).toEqual(LENDO);
});

test("o contador muda com os códigos, no mesmo elemento anunciado", async () => {
  montarTela();
  await ligar();
  const contador = screen.getByText("Aponte a câmera para o código.");
  expect(contador).toHaveAttribute("aria-live", "polite");

  const conferir = (texto: string) => {
    expect(contador.textContent).toBe(texto);
    // Recriado, o elemento não seria anunciado pelos leitores de tela.
    expect(contador).toBeInTheDocument();
    expect(document.querySelectorAll(".tela-camera [aria-live]")).toHaveLength(1);
  };
  await ler(QR);
  conferir("1 código encontrado.");
  await ler(QR);
  conferir("1 código encontrado.");
  await ler(EAN);
  conferir("2 códigos encontrados.");
  // Sair do quadro não descarta o código.
  await ler();
  conferir("2 códigos encontrados.");
  await ler({ ...QR, texto: "outro código" });
  conferir("3 códigos encontrados.");
});

test("ler de novo limpa a lista e retoma sem pedir a câmera outra vez", async () => {
  montarTela();
  const { stream } = await ligar();
  await lerAteConcluir(QR);
  aoLer.mockClear();
  const quadros = decodificar.mock.calls.length;

  await clicar("Ler de novo");
  expect(aoLer.mock.calls).toEqual([[[]]]);
  expect(resumirTela()).toEqual(LENDO);
  expect(video.tocando).toBe(true);
  // Logo após retomar, o vídeo ainda mostra o quadro já lido.
  await avancar(INTERVALO - 1);
  expect(decodificar).toHaveBeenCalledTimes(quadros);

  decodificar.mockResolvedValueOnce(localizar([EAN]));
  await avancar(1);
  expect(decodificar).toHaveBeenCalledTimes(quadros + 1);
  // O código da leitura anterior não entra na contagem nem na entrega.
  expect(resumirTela()).toEqual(ENCONTRADOS(1, 1));
  await avancar(ATE_CONCLUIR);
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
  await decodificacao.resolver(QR);
  await avancar(ATE_CONCLUIR);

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

  await decodificacao.resolver(QR);
  await avancar(INTERVALO * 3);
  expect(aoLer.mock.calls).toEqual([[[]]]);
  expect(decodificar).toHaveBeenCalledTimes(1);
});

test.each(ENCERRAMENTOS)("%s com códigos confirmados", async (nome, encerrar) => {
  montarTela();
  const camera = await ligar();
  await ler(QR, ITF);
  await ler(EAN);
  const decodificacao = await iniciarDecodificacao();
  expect(aoLer.mock.calls).toEqual([[[]]]);

  await encerrar(camera);
  // Só os confirmados, e uma única vez; sair da tela descarta tudo.
  const entregas = nome === "desmontar" ? [[[]]] : [[[]], [[QR, EAN]]];
  expect(aoLer.mock.calls).toEqual(entregas);

  await decodificacao.resolver({ ...QR, texto: "atrasado" });
  await avancar(ATE_CONCLUIR * 2);
  expect(aoLer.mock.calls).toEqual(entregas);
  expect(camera.track.readyState).toBe("ended");
  expect(video.tocando).toBe(false);
});

test.each<[string, () => Promise<unknown>]>([
  ["concluir", () => avancar(ATE_CONCLUIR)],
  ["desligar no meio", async () => {}],
])("desligar depois de %s não repete a entrega, e religar começa do zero", async (_nome, terminar) => {
  montarTela();
  await ligar();
  await ler(QR);
  await terminar();
  await clicar("Desligar câmera");
  expect(aoLer.mock.calls).toEqual([[[]], [[QR]]]);

  await ligar();
  expect(resumirTela()).toEqual(LENDO);
  await ler(EAN);
  expect(resumirTela()).toEqual(ENCONTRADOS(1, 1));
  await clicar("Desligar câmera");
  expect(aoLer.mock.calls).toEqual([[[]], [[QR]], [[]], [[EAN]]]);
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

  await (resposta === "leitura" ? antiga.resolver(QR) : antiga.rejeitar(new Error("simulada")));
  expect(resumirTela()).toEqual(LENDO);
  expect(video.atribuicoes.at(-1)).toBe(stream);

  await lerAteConcluir(EAN);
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
  await lerAteConcluir(QR);
  expect(aoLer).toHaveBeenLastCalledWith([QR]);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
});

const FALHAS_DURANTE_LEITURA: [string, () => unknown][] = [
  ["do decodificador", () => decodificar.mockRejectedValueOnce(new Error("simulada"))],
  [
    "do canvas",
    () => vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null),
  ],
];

test.each(FALHAS_DURANTE_LEITURA)(
  "falha %s com códigos confirmados os entrega, sem aviso de falha",
  async (_nome, falhar) => {
    montarTela();
    const { track } = await ligar();
    await ler(QR, ITF);
    await ler(EAN);

    falhar();
    await avancar(INTERVALO);
    expect(resumirTela()).toEqual(LIDA);
    expect(aoLer.mock.calls).toEqual([[[]], [[QR, EAN]]]);
    expect(track.readyState).toBe("live");

    const quadros = decodificar.mock.calls.length;
    await avancar(INTERVALO * 10);
    expect(decodificar).toHaveBeenCalledTimes(quadros);
    expect(aoLer).toHaveBeenCalledTimes(2);

    // A falha seguinte, sem códigos, não pode se valer dos já entregues.
    await clicar("Ler de novo");
    falhar();
    await avancar(INTERVALO);
    expect(resumirTela()).toEqual(FALHA);
    expect(aoLer.mock.calls).toEqual([[[]], [[QR, EAN]], [[]]]);
  },
);

test("falha só com ITF ainda não confirmado mostra o aviso e não entrega nada", async () => {
  montarTela();
  await ligar();
  await ler(ITF);

  decodificar.mockRejectedValueOnce(new Error("simulada"));
  await avancar(INTERVALO);

  expect(resumirTela()).toEqual(FALHA);
  expect(aoLer.mock.calls).toEqual([[[]]]);
});

test.each([
  ["leitura", () => lerAteConcluir(QR)],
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
  await lerAteConcluir(QR);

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
  // Durante a leitura, só a tela da câmera informa o andamento.
  expect(obterContagem()).toBe("Nenhum código lido ainda.");
  expect(obterConteudos()).toEqual([]);
  expect(enviar).not.toHaveBeenCalled();

  await avancar(ATE_CONCLUIR);
  expect(enviar).toHaveBeenCalledTimes(1);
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
  await lerAteConcluir(QR);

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
  await decodificacao.resolver(QR);
  await avancar(INTERVALO * 3);

  expect(obterContagem()).toBe("Nenhum código lido ainda.");
  expect(decodificar).toHaveBeenCalledTimes(1);
});

test.each([
  ["direto", undefined],
  ["em StrictMode", StrictMode],
])("no App, trocar de aba no meio da leitura descarta os confirmados (%s)", async (_nome, wrapper) => {
  render(<App />, { wrapper });
  const { track } = await ligar();
  await ler(QR, EAN);
  expect(resumirTela()).toEqual(ENCONTRADOS(2, 2));

  await abrirAba("Imagem");
  await avancar(ATE_CONCLUIR * 2);
  expect(track.readyState).toBe("ended");
  expect(obterContagem()).toBe("Nenhum código lido ainda.");

  await abrirAba("Câmera");
  await avancar(ATE_CONCLUIR);
  expect(resumirTela()).toEqual(PARADA);
  expect(obterContagem()).toBe("Nenhum código lido ainda.");
  expect(obterConteudos()).toEqual([]);
  expect(enviar).not.toHaveBeenCalled();
});

test("no App, desligar no meio da leitura mostra e envia os confirmados", async () => {
  render(<App />);
  await ligar();
  await ler(QR);
  await ler(EAN);

  await clicar("Desligar câmera");

  expect(resumirTela()).toEqual(PARADA);
  expect(obterContagem()).toBe("2 códigos lidos.");
  expect(obterConteudos()).toEqual([QR.texto, EAN.texto]);
  expect(enviar.mock.calls.map(([codigos]) => codigos)).toEqual([[QR, EAN]]);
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
  await avancar(ATE_CONCLUIR);
  expect(obterContagem()).toBe("1 código lido.");
  expect(enviar.mock.calls.map(([codigos]) => codigos)).toEqual([[QR]]);

  await clicar("Ler de novo");
  expect(resumirTela()).toEqual(LENDO);
  await ler(QR, EAN);
  await clicar("Desligar câmera");
  expect(obterContagem()).toBe("2 códigos lidos.");
  expect(enviar.mock.calls.map(([codigos]) => codigos)).toEqual([[QR], [QR, EAN]]);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  expect(track.readyState).toBe("ended");

  const { track: outra } = await ligar();
  await abrirAba("Imagem");
  expect(outra.readyState).toBe("ended");
  await abrirAba("Câmera");
  await ligar();
  expect(resumirTela()).toEqual(LENDO);
});
