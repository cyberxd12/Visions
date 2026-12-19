import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  ResultadoBoleto,
  ResultadoPix,
  type DadosBoleto,
  type DadosPix,
} from "../../frontend/src/resultado/ResultadoPagamento";

const COPIADA = "Linha digitável copiada.";
const NAO_COPIADA = "Não foi possível copiar. Selecione o texto acima e copie.";
const ROTULO_BOTAO = "Copiar linha digitável";
const SEM_VALOR = "Não informado no código";
const HTML = `<img src="x" onerror="window.open()"><a href="https://exemplo.test">a</a>&amp;`;

const writeText = vi.fn<Clipboard["writeText"]>();

const trocarClipboard = (value: unknown) =>
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });

beforeEach(() => {
  // Sem `globals` no Vitest, a Testing Library não ativa os avisos de `act`.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error");
  writeText.mockReset().mockResolvedValue();
  trocarClipboard({ writeText });
});

afterEach(() => {
  cleanup();
  const erros = vi.mocked(console.error).mock.calls;
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(erros).toEqual([]);
});

const PIX: DadosPix = { recebedor: "Loja Fictícia", cidade: "São Paulo", valor: "10.50" };

// Dados fictícios, com as linhas copiadas da saída de `interpretar_boleto`.
// As duas parcelas só diferem no vencimento e nos dígitos verificadores.
const PARCELA_1 = {
  codigo: "99991000100000150751234567890123456789000000",
  linha_digitavel: "99991234596789012345767890000002100010000015075",
};
const PARCELA_2 = {
  codigo: "99999003200000150751234567890123456789000000",
  linha_digitavel: "99991234596789012345767890000002900320000015075",
};
// Outro boleto, com o mesmo vencimento e valor da primeira parcela.
const MESMO_FINAL = {
  codigo: "99991000100000150759876543210987654321000000",
  linha_digitavel: "99999876554321098765743210000006100010000015075",
};
const CONTA_CONSUMO = {
  codigo: "84670000001435900240200240500024384221010811",
  linha_digitavel: "846700000017435900240209024050002435842210108119",
};
const SEM_LINHA: DadosBoleto = {
  codigo: "00194373700000001000500940144816060680935031",
  linha_digitavel: null,
};

/** Lê os pares de rótulo e valor, na ordem da tela e sem normalizar espaços. */
const lerCampos = () =>
  [...document.querySelectorAll("dl > div")].map((grupo) => [
    grupo.querySelector("dt")!.textContent,
    ...[...grupo.querySelectorAll("dd > bdi")].map((valor) => valor.textContent),
  ]);

const camposBoleto = ({ codigo, linha_digitavel }: DadosBoleto) => [
  ["Código", codigo],
  ...(linha_digitavel === null ? [] : [["Linha digitável", linha_digitavel]]),
];

const obterBotao = (linha: string, numero = 1) =>
  screen.getByRole("button", {
    name: `${ROTULO_BOTAO} do código ${numero}, final ${linha.slice(-14)}`,
  });
const obterExplicacoes = () => screen.queryAllByText(/não passou na validação/);

/** O `userEvent` troca `navigator.clipboard` pelo simulador dele. */
const clicarEm = (elemento: HTMLElement) => act(async () => elemento.click());

function conferirPix(valor: string | null, esperado: string) {
  const { container } = render(<ResultadoPix dados={{ ...PIX, valor }} />);

  expect(lerCampos()).toEqual([
    ["Recebedor", PIX.recebedor],
    ["Valor", esperado],
    ["Cidade", PIX.cidade],
  ]);
  expect(
    screen.getByText(/confira o recebedor e o valor no aplicativo do seu banco/),
  ).toBeVisible();
  expect(container.querySelector("a, button, [href], [role]")).toBeNull();
}

// Todos, menos os dois últimos, têm o formato que `SaidaPix` serializa a partir do código.
test.each([
  ["7", "7,00"],
  ["10", "10,00"],
  ["10.5", "10,50"],
  ["10.50", "10,50"],
  ["0.01", "0,01"],
  ["0.5", "0,50"],
  ["999.99", "999,99"],
  ["1234.56", "1.234,56"],
  ["1234567.8", "1.234.567,80"],
  ["123456789012345678901234567890.12", "123.456.789.012.345.678.901.234.567.890,12"],
  ["9".repeat(60) + ".99", Array(20).fill("999").join(".") + ",99"],
  ["0010.05", "10,05"],
  ["000", "0,00"],
])("Pix de valor %s aparece em reais", (valor, esperado) => {
  conferirPix(valor, `R$\u00A0${esperado}`);
});

test("Pix sem valor informa a ausência", () => conferirPix(null, SEM_VALOR));

test.each(["", "abc", "-1", "1E+5", "1,50", "1.", ".5", "1.234", "1.2.3", " 10 ", "10\n", "NaN", HTML])(
  "Pix com valor inesperado %j mostra o texto como veio",
  (valor) => conferirPix(valor, valor),
);

test("HTML e espaços no recebedor e na cidade são mostrados como texto exato", () => {
  const [recebedor, cidade] = [`  ${HTML}  1 `, `  ${HTML}  2 `];
  const { container } = render(<ResultadoPix dados={{ ...PIX, recebedor, cidade }} />);

  expect(lerCampos()).toEqual([
    ["Recebedor", recebedor],
    ["Valor", "R$\u00A010,50"],
    ["Cidade", cidade],
  ]);
  expect(container.querySelector("img, a, [href], [src]")).toBeNull();
});

test("outros dados de Pix substituem os anteriores", () => {
  const { rerender } = render(<ResultadoPix dados={PIX} />);

  for (const [valor, esperado] of [
    [null, SEM_VALOR],
    ["2", "R$\u00A02,00"],
  ] as const) {
    rerender(<ResultadoPix dados={{ recebedor: "Outra", cidade: "Vila", valor }} />);
    expect(lerCampos()).toEqual([
      ["Recebedor", "Outra"],
      ["Valor", esperado],
      ["Cidade", "Vila"],
    ]);
  }
});

test.each([
  ["boleto bancário", 47, PARCELA_1],
  ["conta de consumo", 48, CONTA_CONSUMO],
])("%s copia só os %i dígitos da linha, e só com clique", async (_nome, tamanho, dados) => {
  render(<ResultadoBoleto dados={dados} numero={1} />);
  expect(dados.linha_digitavel).toHaveLength(tamanho);
  expect(lerCampos()).toEqual(camposBoleto(dados));
  expect(obterExplicacoes()).toHaveLength(0);
  expect(writeText).not.toHaveBeenCalled();

  const botao = obterBotao(dados.linha_digitavel);
  expect(screen.getAllByRole("button")).toEqual([botao]);
  // O nome acessível, conferido em `obterBotao`, começa com este rótulo visível.
  expect(botao.textContent).toBe(ROTULO_BOTAO);
  expect(botao.closest("dd")).toBe(screen.getAllByRole("definition")[1]);
  await clicarEm(botao);

  expect(writeText.mock.calls).toEqual([[dados.linha_digitavel]]);
});

test.each([
  ["sucesso", COPIADA, () => {}],
  ["recusa", NAO_COPIADA, () => void writeText.mockRejectedValue(new Error("simulada"))],
  ["falta de clipboard", NAO_COPIADA, () => void trocarClipboard(undefined)],
])("%s ao copiar a linha é avisado", async (_nome, aviso, preparar) => {
  preparar();
  const { container } = render(<ResultadoBoleto dados={PARCELA_1} numero={1} />);
  const regiao = container.querySelector("[aria-live=polite]");
  expect(regiao).toBeEmptyDOMElement();

  await clicarEm(obterBotao(PARCELA_1.linha_digitavel));

  expect(regiao!.textContent).toBe(aviso);
});

test.each([
  ["de vencimentos diferentes", PARCELA_2, false],
  ["com o mesmo final", MESMO_FINAL, true],
])("com dois boletos %s, cada botão copia a própria linha", async (_nome, outro, finalIgual) => {
  const [linha1, linha2] = [PARCELA_1.linha_digitavel, outro.linha_digitavel];
  expect(linha1.slice(-14) === linha2.slice(-14)).toBe(finalIgual);
  render(
    <>
      <ResultadoBoleto dados={PARCELA_1} numero={1} />
      <ResultadoBoleto dados={outro} numero={2} />
    </>,
  );

  // `getByRole` falharia se os dois botões tivessem o mesmo nome.
  await clicarEm(obterBotao(linha2, 2));
  await clicarEm(obterBotao(linha1, 1));

  expect(writeText.mock.calls).toEqual([[linha2], [linha1]]);
});

test("boleto sem linha mostra o código e explica a ausência, sem botão", () => {
  const { container } = render(<ResultadoBoleto dados={SEM_LINHA} numero={1} />);

  expect(lerCampos()).toEqual([["Código", SEM_LINHA.codigo]]);
  expect(obterExplicacoes()).toHaveLength(1);
  expect(obterExplicacoes()[0]).toBeVisible();
  expect(container.querySelector("a, button, [aria-live]")).toBeNull();
});

test("HTML e espaços no código e na linha são mostrados como texto exato", () => {
  const dados = { codigo: `  ${HTML}  1 `, linha_digitavel: `  ${HTML}  2 ` };
  const { container } = render(<ResultadoBoleto dados={dados} numero={1} />);

  expect(lerCampos()).toEqual(camposBoleto(dados));
  expect(container.querySelector("img, a, [href], [src]")).toBeNull();
});

test("outros dados de boleto substituem valores, explicação e botão", async () => {
  const { rerender } = render(<ResultadoBoleto dados={PARCELA_1} numero={1} />);

  rerender(<ResultadoBoleto dados={SEM_LINHA} numero={1} />);
  expect(lerCampos()).toEqual(camposBoleto(SEM_LINHA));
  expect(obterExplicacoes()).toHaveLength(1);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();

  for (const dados of [PARCELA_2, CONTA_CONSUMO]) {
    rerender(<ResultadoBoleto dados={dados} numero={1} />);
    expect(lerCampos()).toEqual(camposBoleto(dados));
    expect(obterExplicacoes()).toHaveLength(0);
    const botao = obterBotao(dados.linha_digitavel);
    expect(screen.getAllByRole("button")).toEqual([botao]);
    await clicarEm(botao);
    expect(writeText).toHaveBeenLastCalledWith(dados.linha_digitavel);
  }
});
