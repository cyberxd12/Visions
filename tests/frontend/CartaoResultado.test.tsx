import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Leitura } from "../../frontend/src/api/cliente";
import { App } from "../../frontend/src/App";
import type { CodigoLido } from "../../frontend/src/camera/decodificador";
import {
  FORMATOS_CODIGO,
  LIMITE_CARACTERES_TEXTO,
  type FormatoCodigo,
} from "../../frontend/src/config";
import { CartaoResultado, type Interpretacao } from "../../frontend/src/resultado/CartaoResultado";

type AoLer = (codigos: CodigoLido[]) => void;

/** Guarda o `aoLer` recebido do `App`, para entregar leituras sem simular a câmera. */
const camera = vi.hoisted(() => ({ aoLer: undefined as AoLer | undefined }));

vi.mock("../../frontend/src/camera/TelaCamera", () => ({
  TelaCamera: ({ aoLer }: { aoLer: AoLer }) => {
    camera.aoLer = aoLer;
    return null;
  },
}));

// O `App` envia os códigos lidos; a resposta simulada evita a rede.
vi.mock("../../frontend/src/api/cliente", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("../../frontend/src/api/cliente")>()),
  enviarTextos: vi.fn(async (codigos: CodigoLido[]) =>
    codigos.map((codigo) => ({ ...codigo, tipo: "texto", dados: null })),
  ),
}));

const COPIADO = "Conteúdo copiado.";
const NAO_COPIADO = "Não foi possível copiar. Selecione o texto acima e copie.";

/** Com interpretação, o texto fica recolhido, e não "acima" do botão. */
const NAO_COPIADO_RECOLHIDO =
  "Não foi possível copiar. Abra “Conteúdo original”, selecione o texto e copie.";

const writeText = vi.fn<Clipboard["writeText"]>();

/** Só confirma que nada chega à rede. */
const buscar = vi.fn<typeof fetch>();

const trocarClipboard = (value: unknown) =>
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });

/** Criado pelo Vitest; relata as tentativas de navegação, que não chegam ao `console` simulado. */
declare const jsdom: {
  virtualConsole: Record<"on" | "off", (evento: "jsdomError", ouvinte: (erro: Error) => void) => void>;
};
const aoErroJsdom = vi.fn<(erro: Error) => void>();

beforeEach(() => {
  // Sem `globals` no Vitest, a Testing Library não ativa os avisos de `act`.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", buscar.mockReset());
  vi.spyOn(console, "error");
  vi.spyOn(window, "open").mockReturnValue(null);
  jsdom.virtualConsole.on("jsdomError", aoErroJsdom.mockReset());
  writeText.mockReset().mockResolvedValue();
  trocarClipboard({ writeText });
});

afterEach(() => {
  cleanup();
  const erros = vi.mocked(console.error).mock.calls;
  const aberturas = vi.mocked(window.open).mock.calls;
  jsdom.virtualConsole.off("jsdomError", aoErroJsdom);
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(erros).toEqual([]);
  expect(aoErroJsdom).not.toHaveBeenCalled();
  expect(buscar).not.toHaveBeenCalled();
  expect(aberturas).toEqual([]);
});

const montar = (texto: string, formato: FormatoCodigo = "qr_code", numero = 1) =>
  render(<CartaoResultado codigo={{ texto, formato }} numero={numero} />);

const obterConteudo = (numero = 1) =>
  screen.getByRole("group", { name: `Conteúdo do código ${numero}` });
const obterBotao = (numero = 1) => screen.getByRole("button", { name: `Copiar código ${numero}` });
const obterBotaoOriginal = (numero: number) =>
  screen.getByRole("button", { name: `Copiar conteúdo original do código ${numero}` });
const obterCartao = (numero = 1) =>
  screen.getByRole("article", { name: new RegExp(`^Código ${numero}: `) });

function obterRegiaoAviso(numero = 1) {
  const regioes = obterCartao(numero).querySelectorAll<HTMLElement>("[aria-live]");
  expect(regioes).toHaveLength(1);
  expect(regioes[0]).toHaveAttribute("aria-live", "polite");
  return regioes[0];
}

/** O `userEvent` troca `navigator.clipboard` pelo simulador dele. Como nele, o clique leva o foco. */
const clicarEm = (elemento: HTMLElement) =>
  act(async () => {
    elemento.focus();
    elemento.click();
  });

/** Deixa uma cópia em andamento, para ser respondida quando o teste quiser. */
async function iniciarCopia(numero = 1) {
  let resolver!: () => void;
  let rejeitar!: (falha: unknown) => void;
  writeText.mockReturnValueOnce(
    new Promise<void>((resolve, reject) => {
      resolver = resolve;
      rejeitar = reject;
    }),
  );
  await clicarEm(obterBotao(numero));
  return {
    concluir: () => act(async () => resolver()),
    recusar: () => act(async () => rejeitar(new Error("simulada"))),
  };
}

test.each([
  ["script", "<script>window.open('https://exemplo.invalid')</script>"],
  ["imagem", `<img src="x" onerror="window.open('https://exemplo.invalid')">`],
  ["âncora", `<a href="https://exemplo.invalid">abrir</a> &amp; <b>negrito</b>`],
  ["link", "https://exemplo.invalid/caminho?a=1&b=2"],
  ["link com script", "javascript:window.open('https://exemplo.invalid')"],
])("conteúdo com %s é só texto, e clicar nele não faz nada", async (_nome, texto) => {
  const { container } = montar(texto);
  const conteudo = obterConteudo();

  expect(conteudo.textContent).toBe(texto);
  expect([...conteudo.querySelectorAll("*")].map(({ tagName }) => tagName)).toEqual(["BDI"]);
  expect(container.querySelector("a, img, script, iframe, [href], [src]")).toBeNull();
  expect(screen.getAllByRole("button")).toEqual([obterBotao()]);

  const endereco = window.location.href;
  await clicarEm(conteudo);
  expect(window.location.href).toBe(endereco);
  expect(writeText).not.toHaveBeenCalled();
});

const NOMES_FORMATOS: Record<FormatoCodigo, string> = {
  qr_code: "QR Code",
  ean_13: "EAN-13",
  ean_8: "EAN-8",
  upc_a: "UPC-A",
  upc_e: "UPC-E",
  itf: "ITF",
  code_128: "Code 128",
  code_39: "Code 39",
};

test.each(FORMATOS_CODIGO)("o título mostra o nome legível de %s", (formato) => {
  montar("12345", formato);

  const titulo = `Código 1: ${NOMES_FORMATOS[formato]}`;
  expect(screen.getByRole("heading").textContent).toBe(titulo);
  expect(screen.getByRole("article", { name: titulo })).toBeInTheDocument();
});

const obterMarcas = () =>
  [...obterConteudo().querySelectorAll<HTMLElement>(".caractere-oculto")].map((marca) => [
    marca.dataset.codigo,
    marca.textContent,
  ]);
const obterNota = () => screen.queryByText(/caracteres invisíveis/);

test.each([
  ["inversão de direção", "\u202E", "U+202E"],
  ["isolamento à esquerda", "\u2066", "U+2066"],
  ["isolamento à direita", "\u2067", "U+2067"],
  ["isolamento automático", "\u2068", "U+2068"],
  ["fim de isolamento", "\u2069", "U+2069"],
  ["espaço de largura zero", "\u200B", "U+200B"],
  ["marca de ordem de bytes", "\uFEFF", "U+FEFF"],
  ["NUL", "\0", "U+0000"],
  ["CR isolado", "\r", "U+000D"],
  ["separador de linha", "\u2028", "U+2028"],
  ["U+200D solto", "\u200D", "U+200D"],
  ["seletor de variação solto", "\uFE0F", "U+FE0F"],
  ["tag solta", "\u{E0061}", "U+E0061"],
])("%s é marcado e continua no texto", (_nome, caractere, codigo) => {
  // Início, meio, repetição e fim, para conferir também a posição.
  const texto = `${caractere}ab${caractere}${caractere}cd${caractere}`;
  montar(texto);

  expect(obterMarcas()).toEqual(Array(4).fill([codigo, caractere]));
  expect(obterConteudo().textContent).toBe(texto);
  expect(obterNota()).toBeInTheDocument();
});

test.each([
  ["CR antes de CRLF", "a\r\r\nb", ["U+000D"]],
  ["U+200D depois de emoji, sem outro emoji", "\u{1F469}\u200Da", ["U+200D"]],
  ["seletor repetido em emoji", "\u2764\uFE0F\uFE0F", ["U+FE0F"]],
  ["seletor em número que não é tecla", "1\uFE0F", ["U+FE0F"]],
  ["bandeira incompleta", "\u{1F3F4}\u{E0067}\u{E0062}", ["U+E0067", "U+E0062"]],
  [
    "tags de bandeira em outro emoji",
    "\u{1F600}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}",
    ["U+E0067", "U+E0062", "U+E0073", "U+E0063", "U+E0074", "U+E007F"],
  ],
  ["oculto entre emojis legítimos", "\u2764\uFE0F\u202E\u2764\uFE0F", ["U+202E"]],
])("marca só o que não é legítimo: %s", (_nome, texto, codigos) => {
  montar(texto);

  expect(obterMarcas().map(([codigo]) => codigo)).toEqual(codigos);
  expect(obterConteudo().textContent).toBe(texto);
});

test.each([
  ["LF", "linha 1\nlinha 2\n"],
  ["CRLF", "linha 1\r\nlinha 2\r\n"],
  ["tabulação", "a\tb"],
  ["espaços repetidos", "  a   b  "],
  ["acentos compostos", "a\u00E7\u00E3o \u00E9"],
  ["acentos decompostos", "ac\u0327a\u0303o e\u0301"],
  ["emoji simples", "\u{1F600}"],
  ["emoji com variação", "\u2764\uFE0F e \u2764\uFE0E"],
  ["emoji com tom de pele", "\u{1F44D}\u{1F3FD}"],
  ["família unida por U+200D", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}"],
  ["união com tom de pele e variação", "\u{1F3C3}\u{1F3FD}\u200D\u2640\uFE0F"],
  ["bandeira unida por U+200D", "\u{1F3F3}\uFE0F\u200D\u{1F308}"],
  ["teclas", "1\uFE0F\u20E3#\uFE0F\u20E3"],
  ["bandeira de país", "\u{1F1E7}\u{1F1F7}"],
  ["bandeira regional", "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}"],
])("não marca nem altera %s", (_nome, texto) => {
  montar(texto);

  expect(obterMarcas()).toEqual([]);
  expect(obterConteudo().textContent).toBe(texto);
  expect(obterNota()).not.toBeInTheDocument();
});

const repetirAteLimite = (trecho: string) =>
  [...trecho.repeat(LIMITE_CARACTERES_TEXTO)].slice(0, LIMITE_CARACTERES_TEXTO).join("");

test.each([
  ["comum", repetirAteLimite("a\u00E7\u00E3o 123\n")],
  ["com ocultos e emojis", repetirAteLimite("ab\u202Ec\r\n\u2764\uFE0F\u{1F469}\u200D\u{1F467}\0")],
])("texto %s no tamanho máximo é mostrado e copiado inteiro", async (_nome, texto) => {
  expect([...texto]).toHaveLength(7_089);
  montar(texto);
  // `===` evita que uma falha imprima os textos inteiros.
  expect(obterConteudo().textContent === texto).toBe(true);

  await clicarEm(obterBotao());
  expect(writeText.mock.calls[0][0] === texto).toBe(true);
});

test("Copiar entrega o original exato, só depois do clique", async () => {
  const texto = " \u202E<b>a\u0303</b>\0\r\n\u{1F600}\t ";
  montar(texto);
  expect(writeText).not.toHaveBeenCalled();

  await clicarEm(obterBotao());

  expect(writeText.mock.calls).toEqual([[texto]]);
});

const DETALHE = "detalhe técnico fictício";

test.each([
  ["sucesso", COPIADO, () => {}],
  [
    "recusa",
    NAO_COPIADO,
    () => void writeText.mockRejectedValue(new DOMException(DETALHE, "NotAllowedError")),
  ],
  ["falta de clipboard", NAO_COPIADO, () => void trocarClipboard(undefined)],
])("%s avisa em região já presente, e a repetição insere outro aviso", async (_nome, aviso, preparar) => {
  preparar();
  montar("abc");
  const regiao = obterRegiaoAviso();
  expect(regiao).toBeEmptyDOMElement();

  await clicarEm(obterBotao());
  const primeiro = regiao.firstElementChild;
  expect(regiao.textContent).toBe(aviso);
  expect(document.body.innerHTML).not.toMatch(new RegExp(`${DETALHE}|NotAllowedError|TypeError`));
  expect(obterBotao()).toHaveFocus();

  await clicarEm(obterBotao());
  expect(obterRegiaoAviso()).toBe(regiao);
  expect(regiao.textContent).toBe(aviso);
  expect(regiao.firstElementChild).not.toBe(primeiro);
  expect(obterBotao()).toHaveFocus();
  // O `status` é reservado à contagem do `App`.
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

test("um novo clique remove o aviso anterior enquanto copia", async () => {
  montar("abc");
  await clicarEm(obterBotao());
  const copia = await iniciarCopia();
  expect(obterRegiaoAviso()).toBeEmptyDOMElement();

  await copia.recusar();
  expect(obterRegiaoAviso().textContent).toBe(NAO_COPIADO);
});

test.each([
  ["antes", "concluir", "recusar", NAO_COPIADO],
  ["antes", "recusar", "concluir", COPIADO],
  ["depois", "concluir", "recusar", NAO_COPIADO],
  ["depois", "recusar", "concluir", COPIADO],
] as const)(
  "resposta do primeiro clique %s da do último (%s) é ignorada",
  async (ordem, respostaPrimeira, respostaUltima, aviso) => {
    montar("abc");
    const primeira = await iniciarCopia();
    const ultima = await iniciarCopia();

    if (ordem === "antes") {
      await primeira[respostaPrimeira]();
      expect(obterRegiaoAviso()).toBeEmptyDOMElement();
    }
    await ultima[respostaUltima]();
    if (ordem === "depois") await primeira[respostaPrimeira]();

    expect(obterRegiaoAviso().textContent).toBe(aviso);
  },
);

test.each(["concluir", "recusar"] as const)(
  "depois de desmontar, %s a cópia não gera erro nem aviso",
  async (resposta) => {
    const { unmount } = montar("abc");
    const copia = await iniciarCopia();
    unmount();

    await copia[resposta]();

    expect(document.body.textContent).toBe("");
  },
);

// Textos próprios de cada estado; um estado não pode mostrar o que é de outro.
const INTERPRETANDO = "Interpretando o conteúdo…";
const FALHOU = /Não foi possível interpretar/;

// O texto devolvido difere do lido, para revelar se o cartão trocar um pelo outro.
const LIDO: CodigoLido = { texto: " lido\u202E <b>pela</b>\r\ncâmera ", formato: "qr_code" };
const DEVOLVIDO = { texto: "devolvido pela API", formato: "qr_code" } as const;
const LINHA = "99991234596789012345767890000002100010000015075";
type Interpretado = Record<"rotulos" | "links" | "botoes", string[]>;
const SEM_INTERPRETADOS: Interpretado = { rotulos: [], links: [], botoes: ["Copiar código 3"] };

const INTERPRETADOS: [Leitura, Interpretado][] = [
  [
    {
      ...DEVOLVIDO,
      tipo: "link",
      dados: {
        endereco: "https://exemplo.test/a",
        dominio: "exemplo.test",
        dominio_punycode: null,
      },
    },
    { rotulos: [], links: ["https://exemplo.test/a"], botoes: [] },
  ],
  [
    { ...DEVOLVIDO, tipo: "wifi", dados: { rede: "Rede A", seguranca: "WPA", senha: "fictícia" } },
    {
      rotulos: ["Rede", "Segurança", "Senha"],
      links: [],
      botoes: ["Copiar senha da rede Rede A (código 3)"],
    },
  ],
  [
    {
      ...DEVOLVIDO,
      tipo: "contato",
      dados: { nome: "Pessoa Fictícia", telefones: ["1"], emails: ["a@exemplo.test"] },
    },
    { rotulos: ["Nome", "Telefones", "E-mails"], links: [], botoes: [] },
  ],
  [
    { ...DEVOLVIDO, tipo: "pix", dados: { recebedor: "Loja Fictícia", cidade: "Vila", valor: "1" } },
    { rotulos: ["Recebedor", "Valor", "Cidade"], links: [], botoes: [] },
  ],
  [
    {
      ...DEVOLVIDO,
      tipo: "boleto",
      dados: {
        codigo: "99991000100000150751234567890123456789000000",
        linha_digitavel: LINHA,
      },
    },
    {
      rotulos: ["Código", "Linha digitável"],
      links: [],
      botoes: ["Copiar linha digitável do código 3, final 00010000015075"],
    },
  ],
];

const criarCartao = (interpretacao?: Interpretacao) => (
  <CartaoResultado codigo={LIDO} numero={3} interpretacao={interpretacao} />
);

const obterDetalhes = () => document.querySelector("details");

const resumirInterpretado = () => ({
  rotulos: [...document.querySelectorAll("dt")].map((rotulo) => rotulo.textContent),
  links: [...document.querySelectorAll("a")].map((link) => link.getAttribute("href")),
  botoes: [...document.querySelectorAll("button")].map((botao) => botao.getAttribute("aria-label")),
});

/** Fora do `details`, o conteúdo lido fica sempre à vista. */
function conferirConteudoExposto() {
  expect(obterDetalhes()).toBeNull();
  expect(screen.getByRole("heading").textContent).toBe("Código 3: QR Code");
  expect(obterConteudo(3)).toBeVisible();
  expect(obterConteudo(3).textContent).toBe(LIDO.texto);
  expect(resumirInterpretado()).toEqual(SEM_INTERPRETADOS);
}

async function conferirCopiaDoLido(botao = obterBotao(3)) {
  await clicarEm(botao);
  expect(writeText.mock.calls).toEqual([[LIDO.texto]]);
}

test("enquanto interpreta, o cartão mostra o conteúdo lido e o andamento", async () => {
  render(criarCartao({ estado: "interpretando" }));

  conferirConteudoExposto();
  expect(screen.getByText(INTERPRETANDO)).toBeVisible();
  expect(screen.queryByText(FALHOU)).not.toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  await conferirCopiaDoLido();
});

test("na falha, texto e formato continuam visíveis, com o aviso", async () => {
  render(criarCartao({ estado: "falha", mensagem: "Motivo fictício <b>1</b>." }));

  conferirConteudoExposto();
  expect(screen.getByText(FALHOU)).toBeVisible();
  expect(screen.getByText(FALHOU).textContent).toBe(
    "Não foi possível interpretar o conteúdo. Motivo fictício <b>1</b>.",
  );
  expect(screen.queryByText(INTERPRETANDO)).not.toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  await conferirCopiaDoLido();
});

test("conteúdo do tipo texto fica igual ao cartão sem interpretação", async () => {
  const { container, rerender } = render(criarCartao());
  conferirConteudoExposto();
  expect(container.textContent).not.toMatch(/interpreta/i);
  const semInterpretacao = container.innerHTML;

  rerender(criarCartao({ estado: "interpretando" }));
  expect(container.innerHTML).not.toBe(semInterpretacao);
  rerender(
    criarCartao({ estado: "concluida", leitura: { ...DEVOLVIDO, tipo: "texto", dados: null } }),
  );

  expect(container.innerHTML).toBe(semInterpretacao);
  await conferirCopiaDoLido();
});

test.each(INTERPRETADOS.map(([leitura, esperado]) => [leitura.tipo, leitura, esperado] as const))(
  "conteúdo do tipo %s mostra os campos dele e recolhe o original",
  async (_tipo, leitura, esperado) => {
    const { container } = render(criarCartao({ estado: "concluida", leitura }));

    expect(screen.getByRole("heading").textContent).toBe("Código 3: QR Code");
    expect(container.textContent).not.toMatch(/interpreta/i);
    expect(container.textContent).not.toContain(DEVOLVIDO.texto);
    const detalhes = obterDetalhes()!;
    expect(detalhes.open).toBe(false);
    expect(detalhes.querySelector("summary")!.textContent).toBe("Conteúdo original");
    const original = detalhes.querySelector(".conteudo-lido")!;
    expect(original).not.toBeVisible();
    expect(original.textContent).toBe(LIDO.texto);
    expect(container.querySelector("b")).toBeNull();

    // Os campos interpretados vêm antes do original, e fora dele.
    expect(resumirInterpretado()).toEqual({
      ...esperado,
      botoes: [...esperado.botoes, "Copiar conteúdo original do código 3"],
    });
    expect(detalhes.querySelector("dt, a")).toBeNull();

    // Fora do bloco recolhido, o botão e o aviso dele ficam sempre à vista.
    const botao = obterBotaoOriginal(3);
    expect(botao.textContent).toBe("Copiar conteúdo original");
    expect(detalhes).not.toContainElement(botao);
    expect(botao).toBeVisible();
    await conferirCopiaDoLido(botao);
    expect(detalhes.open).toBe(false);
    expect(screen.getByText(COPIADO)).toBeVisible();

    detalhes.open = true;
    expect(original).toBeVisible();
  },
);

/** O botão de copiar o conteúdo lido é o último do cartão, e o aviso dele, a última região. */
const obterUltimo = (seletor: string) =>
  [...obterCartao(3).querySelectorAll<HTMLElement>(seletor)].at(-1)!;

test.each(INTERPRETADOS.map(([leitura]) => [leitura.tipo, leitura] as const))(
  "quando chega a interpretação do tipo %s, o botão é o mesmo e mantém o foco e o aviso",
  async (_tipo, leitura) => {
    const { rerender } = render(criarCartao({ estado: "interpretando" }));
    const botao = obterBotao(3);
    const regiao = obterRegiaoAviso(3);
    await clicarEm(botao);
    const aviso = regiao.firstElementChild;
    expect(regiao.textContent).toBe(COPIADO);

    rerender(criarCartao({ estado: "concluida", leitura }));

    expect(obterBotaoOriginal(3)).toBe(botao);
    expect(botao).toHaveFocus();
    expect(obterUltimo("[aria-live]")).toBe(regiao);
    // O mesmo elemento, para que o aviso não seja anunciado outra vez.
    expect(regiao.firstElementChild).toBe(aviso);
    expect(regiao.textContent).toBe(COPIADO);
    expect(regiao).toBeVisible();
  },
);

test.each([
  ["concluir", COPIADO],
  ["recusar", NAO_COPIADO_RECOLHIDO],
] as const)(
  "a cópia em andamento quando a interpretação chega ainda avisa ao %s",
  async (resposta, aviso) => {
    const { rerender } = render(criarCartao({ estado: "interpretando" }));
    const copia = await iniciarCopia(3);

    rerender(criarCartao({ estado: "concluida", leitura: INTERPRETADOS[0][0] }));
    await copia[resposta]();

    expect(obterUltimo("[aria-live]").textContent).toBe(aviso);
  },
);

test.each<[string, Interpretacao | undefined, string]>([
  ["sem interpretação", undefined, NAO_COPIADO],
  ["interpretando", { estado: "interpretando" }, NAO_COPIADO],
  ["com falha", { estado: "falha", mensagem: "Motivo fictício." }, NAO_COPIADO],
  [
    "do tipo texto",
    { estado: "concluida", leitura: { ...DEVOLVIDO, tipo: "texto", dados: null } },
    NAO_COPIADO,
  ],
  ...INTERPRETADOS.map(([leitura]): [string, Interpretacao, string] => [
    `do tipo ${leitura.tipo}`,
    { estado: "concluida", leitura },
    NAO_COPIADO_RECOLHIDO,
  ]),
])("cartão %s: a falha da cópia diz onde está o texto", async (_nome, interpretacao, aviso) => {
  writeText.mockRejectedValue(new Error("simulada"));
  render(criarCartao(interpretacao));

  await clicarEm(obterUltimo("button"));

  const regiao = obterUltimo("[aria-live]");
  expect(regiao.textContent).toBe(aviso);
  expect(regiao).toBeVisible();
});

const QR: CodigoLido = { texto: "código fictício", formato: "qr_code" };
const EAN: CodigoLido = { texto: "7891234567895", formato: "ean_13" };

test("vários cartões têm nomes distintos, conteúdo focável e avisos independentes", async () => {
  render([QR, EAN].map((codigo, i) => <CartaoResultado key={i} codigo={codigo} numero={i + 1} />));

  for (const [indice, { texto }] of [QR, EAN].entries()) {
    const numero = indice + 1;
    const cartao = obterCartao(numero);
    expect(cartao).toContainElement(obterConteudo(numero));
    expect(cartao).toContainElement(obterBotao(numero));
    expect(obterConteudo(numero).textContent).toBe(texto);
    expect(obterConteudo(numero)).toHaveAttribute("tabindex", "0");
  }
  const ids = [...document.querySelectorAll("[id]")].map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);

  const primeira = await iniciarCopia(1);
  const segunda = await iniciarCopia(2);
  expect(writeText.mock.calls).toEqual([[QR.texto], [EAN.texto]]);
  await segunda.recusar();
  expect(obterRegiaoAviso(1)).toBeEmptyDOMElement();
  await primeira.concluir();
  expect(obterRegiaoAviso(1).textContent).toBe(COPIADO);
  expect(obterRegiaoAviso(2).textContent).toBe(NAO_COPIADO);
});

const entregar = (...codigos: CodigoLido[]) => act(async () => camera.aoLer!(codigos));
const obterResultados = () => within(screen.getByRole("region", { name: "Resultados" }));
const trocarAba = (name: string) => clicarEm(screen.getByRole("tab", { name }));

test("no App, há um item por código, na ordem, e o status só tem a contagem", async () => {
  render(<App />);
  const resultados = obterResultados();
  expect(resultados.queryByRole("list")).not.toBeInTheDocument();

  await entregar(EAN, QR);
  const itens = within(resultados.getByRole("list")).getAllByRole("listitem");
  expect(itens.map((item) => within(item).getByRole("heading").textContent)).toEqual([
    "Código 1: EAN-13",
    "Código 2: QR Code",
  ]);
  expect(itens.map((item) => within(item).getByRole("group").textContent)).toEqual([
    EAN.texto,
    QR.texto,
  ]);
  // `getByRole` também falha se houver mais de um `status` na região.
  expect(resultados.getByRole("status").textContent).toBe("2 códigos lidos.");

  await clicarEm(obterBotao(1));
  expect(resultados.getByRole("status").textContent).toBe("2 códigos lidos.");

  await entregar();
  expect(resultados.queryByRole("list")).not.toBeInTheDocument();
  expect(resultados.queryByRole("article")).not.toBeInTheDocument();
  expect(resultados.getByRole("status").textContent).toBe("Nenhum código lido ainda.");
});

test("no App, trocar de aba mantém os cartões e o aviso de cópia", async () => {
  render(<App />);
  await entregar(QR);
  await clicarEm(obterBotao());
  const cartao = obterCartao();

  for (const aba of ["Imagem", "Câmera"]) {
    await trocarAba(aba);
    expect(obterCartao()).toBe(cartao);
    expect(obterRegiaoAviso().textContent).toBe(COPIADO);
  }
});

test.each([
  ["direta", false],
  ["depois de limpar a lista", true],
])("no App, nova leitura do mesmo código (%s) não herda o aviso", async (_nome, limpar) => {
  render(<App />);
  await entregar(QR);
  await clicarEm(obterBotao());
  expect(obterRegiaoAviso().textContent).toBe(COPIADO);

  if (limpar) await entregar();
  await entregar({ ...QR });
  expect(obterRegiaoAviso()).toBeEmptyDOMElement();

  // Uma cópia iniciada no cartão antigo também não aparece no novo.
  const pendente = await iniciarCopia();
  if (limpar) await entregar();
  await entregar({ ...QR });
  await pendente.concluir();
  expect(obterRegiaoAviso()).toBeEmptyDOMElement();
});
