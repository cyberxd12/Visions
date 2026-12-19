import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { App } from "../../frontend/src/App";
import type { CodigoLido } from "../../frontend/src/camera/decodificador";
import { TIPOS_IMAGEM_ACEITOS } from "../../frontend/src/config";
import { reduzirImagem } from "../../frontend/src/imagem/reduzirImagem";
import { TelaImagem } from "../../frontend/src/imagem/TelaImagem";

vi.mock("../../frontend/src/imagem/reduzirImagem", () => ({ reduzirImagem: vi.fn() }));

// No `App`, basta uma câmera que entregue um código.
vi.mock("../../frontend/src/camera/TelaCamera", () => ({
  TelaCamera: ({ aoLer }: { aoLer: (codigos: CodigoLido[]) => void }) => (
    <button onClick={() => aoLer([{ texto: "código fictício", formato: "qr_code" }])}>Ler</button>
  ),
}));

// O `App` envia cada código lido; a resposta simulada evita a rede.
vi.mock("../../frontend/src/api/cliente", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("../../frontend/src/api/cliente")>()),
  enviarTexto: vi.fn(async (codigo: CodigoLido) => [{ ...codigo, tipo: "texto", dados: null }]),
}));

const reduzir = vi.mocked(reduzirImagem);

/** Só confirma que nada chega à rede. */
const buscar = vi.fn<typeof fetch>();

const NOME_ARQUIVO = "foto-ficticia";
const DETALHE = "detalhe técnico fictício";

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
  vi.spyOn(console, "error");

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
  // O `accept` é só uma sugestão, e o usuário pode escolher outros tipos.
  // Sem `delay: null`, o `userEvent` espera um temporizador falso que ninguém avança.
  usuario = userEvent.setup({ applyAccept: false, delay: null });
});

afterEach(() => {
  cleanup();
  const erros = vi.mocked(console.error).mock.calls;
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  expect(erros).toEqual([]);
  expect(buscar).not.toHaveBeenCalled();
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

type Resposta = "imagem" | "falha";

/** Escolhe o arquivo e deixa a redução em andamento, para ser respondida quando o teste quiser. */
async function iniciarReducao(arquivo = criarArquivo()) {
  const { promise, resolve, reject } = criarPromessa();
  const anteriores = reduzir.mock.calls.length;
  reduzir.mockReturnValueOnce(promise);
  await escolher(arquivo);
  await pintar();
  expect(reduzir).toHaveBeenCalledTimes(anteriores + 1);

  const reduzida = new Blob(["imagem reduzida"], { type: "image/jpeg" });
  return {
    reduzida,
    responder: (resposta: Resposta) =>
      act(async () => (resposta === "imagem" ? resolve(reduzida) : reject(new Error(DETALHE)))),
  };
}

function criarPromessa() {
  let resolve!: (imagem: Blob) => void;
  let reject!: (falha: Error) => void;
  const promise = new Promise<Blob>((resolver, rejeitar) => {
    resolve = resolver;
    reject = rejeitar;
  });
  return { promise, resolve, reject };
}

async function preparar(resposta: Resposta, arquivo?: File) {
  const { reduzida, responder } = await iniciarReducao(arquivo);
  await responder(resposta);
  return reduzida;
}

const recusar = () => escolher(criarArquivo("image/gif"));

/** Tudo o que a tela mostra, para que cada estado também recuse o que sobrar de outro. */
const resumirTela = () => ({
  status: [...document.querySelectorAll('.tela-imagem [role="status"]')].map((p) => p.textContent),
  alertas: screen.queryAllByRole("alert").map((alerta) => alerta.textContent),
  seletor: obterSeletor().labels?.[0].textContent,
  previas: screen.queryAllByRole("img").length,
  urls: urls.size,
});

const INICIAL = {
  status: [expect.stringMatching(/^Escolha uma imagem .*JPEG, PNG ou WebP/)],
  alertas: [],
  seletor: "Escolher imagem",
  previas: 0,
  urls: 0,
};
const PREPARANDO = {
  ...INICIAL,
  status: ["Preparando a imagem…"],
  seletor: "Escolher outra imagem",
};
const PRONTA = {
  ...PREPARANDO,
  status: [expect.stringMatching(/^Imagem pronta/)],
  previas: 1,
  urls: 1,
};
const RECUSADA = {
  ...PREPARANDO,
  status: [""],
  alertas: [expect.stringMatching(/não é aceito.*JPEG, PNG ou WebP/)],
};
const FALHA = {
  ...RECUSADA,
  alertas: [expect.stringMatching(/^Não foi possível preparar a imagem/)],
};

function esperarPrevia(imagem: Blob) {
  expect(resumirTela()).toEqual(PRONTA);
  const url = screen.getByRole("img", { name: "Imagem escolhida" }).getAttribute("src");
  // `toBe`, porque `toEqual` não diferencia o conteúdo de dois `Blob`.
  expect(urls.get(url ?? "")).toBe(imagem);
}

test("começa pedindo uma imagem, em um seletor só dos tipos aceitos", async () => {
  render(<TelaImagem />);
  await pintar();

  expect(resumirTela()).toEqual(INICIAL);
  const seletor = obterSeletor();
  expect(seletor).toHaveAccessibleName("Escolher imagem");
  expect(seletor.accept).toBe(TIPOS_IMAGEM_ACEITOS.join(","));
  expect(seletor).not.toHaveAttribute("multiple");
  // `capture` abriria direto a câmera, sem deixar escolher uma foto já tirada.
  expect(seletor).not.toHaveAttribute("capture");
  expect(reduzir).not.toHaveBeenCalled();
});

test.each(TIPOS_IMAGEM_ACEITOS)("%s mostra o andamento antes de reduzir e depois a prévia", async (tipo) => {
  render(<TelaImagem />);
  const arquivo = criarArquivo(tipo);
  const { promise, resolve } = criarPromessa();
  reduzir.mockReturnValueOnce(promise);

  await escolher(arquivo);
  expect(resumirTela()).toEqual(PREPARANDO);
  expect(reduzir).not.toHaveBeenCalled();
  // O quadro roda antes da pintura; reduzir nele ainda esconderia o andamento.
  await executarQuadros();
  expect(reduzir).not.toHaveBeenCalled();

  await pintar();
  expect(reduzir).toHaveBeenCalledTimes(1);
  expect(reduzir.mock.calls[0][0]).toBe(arquivo);
  expect(resumirTela()).toEqual(PREPARANDO);

  const reduzida = new Blob(["imagem reduzida"]);
  await act(async () => resolve(reduzida));
  esperarPrevia(reduzida);
  expect(obterSeletor()).toHaveAccessibleName("Escolher outra imagem");
});

test.each(["image/gif", "application/pdf", ""])("o tipo %j é recusado sem reduzir", async (tipo) => {
  render(<TelaImagem />);

  await escolher(criarArquivo(tipo));
  await pintar();

  expect(resumirTela()).toEqual(RECUSADA);
  expect(document.body.innerHTML).not.toContain(NOME_ARQUIVO);
  expect(reduzir).not.toHaveBeenCalled();
});

test("a falha da redução é avisada sem detalhes, e outra escolha funciona", async () => {
  render(<TelaImagem />);

  await preparar("falha");
  expect(resumirTela()).toEqual(FALHA);
  for (const detalhe of [DETALHE, NOME_ARQUIVO]) {
    expect(document.body.innerHTML).not.toContain(detalhe);
  }

  esperarPrevia(await preparar("imagem"));
});

test.each([
  ["recusa", recusar],
  ["falha da redução", () => preparar("falha")],
])("a mesma %s repetida é alertada de novo e some com uma imagem válida", async (_nome, falhar) => {
  const { rerender } = render(<TelaImagem />);
  await falhar();
  const primeiro = screen.getByRole("alert");

  // Sem nova escolha, o alerta não pode ser anunciado outra vez.
  rerender(<TelaImagem />);
  expect(screen.getByRole("alert")).toBe(primeiro);

  await falhar();
  const segundo = screen.getByRole("alert");
  expect(segundo).not.toBe(primeiro);
  expect(segundo.textContent).toBe(primeiro.textContent);

  const { reduzida, responder } = await iniciarReducao();
  expect(resumirTela()).toEqual(PREPARANDO);
  await responder("imagem");
  esperarPrevia(reduzida);
});

test.each([
  ["inicial", async () => {}],
  ["com prévia", () => preparar("imagem")],
  ["com recusa", recusar],
  ["com falha", () => preparar("falha")],
])("cancelar a escolha mantém a tela %s", async (_nome, chegar) => {
  render(<TelaImagem />);
  await chegar();
  const antes = document.body.innerHTML;
  const reducoes = reduzir.mock.calls.length;

  await cancelarEscolha();
  await pintar();

  expect(document.body.innerHTML).toBe(antes);
  expect(reduzir).toHaveBeenCalledTimes(reducoes);
});

test("cancelar a escolha não interrompe a preparação em andamento", async () => {
  render(<TelaImagem />);
  const { reduzida, responder } = await iniciarReducao();

  await cancelarEscolha();
  expect(resumirTela()).toEqual(PREPARANDO);

  await responder("imagem");
  esperarPrevia(reduzida);
});

test.each(["imagem", "falha"] as const)("o mesmo arquivo pode ser escolhido depois de %s", async (resposta) => {
  render(<TelaImagem />);
  const arquivo = criarArquivo();
  await preparar(resposta, arquivo);

  esperarPrevia(await preparar("imagem", arquivo));
});

const abrirAba = (name: string) => usuario.click(screen.getByRole("tab", { name }));

async function abrirImagemNoApp() {
  render(<App />);
  await abrirAba("Imagem");
}

const SAIDAS: [string, () => Promise<unknown>][] = [
  ["escolher outro arquivo", () => iniciarReducao()],
  ["outro arquivo ficar pronto", () => preparar("imagem")],
  ["escolher um recusado", recusar],
  ["trocar de aba", () => abrirAba("Câmera")],
  ["trocar de aba e voltar", async () => {
    await abrirAba("Câmera");
    await abrirAba("Imagem");
  }],
  ["desmontar", async () => cleanup()],
];

test.each(
  SAIDAS.flatMap(([nome, sair]) =>
    (["imagem", "falha"] as const).map((resposta) => [resposta, nome, sair] as const),
  ),
)("%s atrasada é descartada depois de %s", async (resposta, _nome, sair) => {
  await abrirImagemNoApp();
  const antiga = await iniciarReducao();
  await sair();
  const antes = document.body.innerHTML;
  const urlsAntes = [...urls];

  await antiga.responder(resposta);

  expect(document.body.innerHTML).toBe(antes);
  expect([...urls]).toEqual(urlsAntes);
});

test("depois de um resultado atrasado, vale o do arquivo mais novo", async () => {
  render(<TelaImagem />);
  const antiga = await iniciarReducao();
  const nova = await iniciarReducao();

  await antiga.responder("imagem");
  expect(resumirTela()).toEqual(PREPARANDO);
  await nova.responder("imagem");
  esperarPrevia(nova.reduzida);
});

test.each(SAIDAS)("%s antes da pintura dispensa a redução anterior", async (_nome, sair) => {
  await abrirImagemNoApp();
  const antigo = criarArquivo();
  await escolher(antigo);

  await sair();
  await pintar();

  expect(reduzir.mock.calls.some(([arquivo]) => arquivo === antigo)).toBe(false);
});

test.each([
  ["direto", undefined],
  ["em StrictMode", StrictMode],
])("a URL da prévia é revogada ao sair de uso (%s)", async (_nome, wrapper) => {
  const { unmount } = render(<TelaImagem />, { wrapper });
  esperarPrevia(await preparar("imagem"));

  // `PREPARANDO`, `RECUSADA` e `FALHA` exigem que não sobre nenhuma URL.
  const { reduzida, responder } = await iniciarReducao();
  expect(resumirTela()).toEqual(PREPARANDO);
  await responder("imagem");
  esperarPrevia(reduzida);

  await recusar();
  expect(resumirTela()).toEqual(RECUSADA);

  esperarPrevia(await preparar("imagem"));
  await preparar("falha");
  expect(resumirTela()).toEqual(FALHA);

  esperarPrevia(await preparar("imagem"));
  unmount();
  expect(urls.size).toBe(0);
});

test("o status e o seletor são sempre os mesmos elementos, e o foco fica no seletor", async () => {
  render(<TelaImagem />);
  const status = screen.getByRole("status");
  const seletor = obterSeletor();
  const conferir = () => {
    expect(screen.getByRole("status")).toBe(status);
    expect(obterSeletor()).toBe(seletor);
    expect(seletor).toHaveFocus();
    expect(seletor).toBeEnabled();
  };

  for (const resposta of ["imagem", "falha"] as const) {
    const { responder } = await iniciarReducao();
    conferir();
    await responder(resposta);
    conferir();
  }
  await recusar();
  conferir();
});

test("no App, a imagem não muda os resultados, e a aba recomeça ao voltar", async () => {
  render(<App />);
  await usuario.click(screen.getByRole("button", { name: "Ler" }));
  const resultados = screen.getByRole("region", { name: "Resultados" });
  const conferirResultados = () =>
    expect(within(resultados).getByRole("status")).toHaveTextContent(/^1 código lido\.$/);

  for (const chegar of [() => preparar("imagem"), () => preparar("falha"), recusar]) {
    await abrirAba("Imagem");
    expect(resumirTela()).toEqual(INICIAL);
    await chegar();
    expect(resumirTela()).not.toEqual(INICIAL);
    conferirResultados();

    await abrirAba("Câmera");
    expect(urls.size).toBe(0);
    conferirResultados();
  }
});
