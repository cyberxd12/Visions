import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  ListaCampos,
  ResultadoContato,
  ResultadoWifi,
  type DadosContato,
  type DadosWifi,
} from "../../frontend/src/resultado/ListaCampos";

const COPIADA = "Senha copiada.";
const NAO_COPIADA = "Não foi possível copiar. Selecione o texto acima e copie.";
const HTML = `<img src="x" onerror="window.open()"><a href="https://exemplo.test">a</a>&amp;`;

const writeText = vi.fn<Clipboard["writeText"]>();

const trocarClipboard = (value: unknown) =>
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });

beforeEach(() => {
  // Sem `globals` no Vitest, a Testing Library não ativa os avisos de `act`.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error");
  vi.spyOn(window, "open").mockReturnValue(null);
  writeText.mockReset().mockResolvedValue();
  trocarClipboard({ writeText });
});

afterEach(() => {
  cleanup();
  const erros = vi.mocked(console.error).mock.calls;
  const aberturas = vi.mocked(window.open).mock.calls;
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(erros).toEqual([]);
  expect(aberturas).toEqual([]);
});

const WIFI: DadosWifi = { rede: "Rede Fictícia", seguranca: "WPA", senha: "senha-ficticia" };
const CONTATO: DadosContato = {
  nome: "Pessoa Fictícia",
  // O repetido confere que a lista chega inteira e que as chaves do React não colidem.
  telefones: ["+55 11 5550-0002", "+55 11 5550-0001", "+55 11 5550-0002"],
  emails: ["b@exemplo.test", "a@exemplo.test"],
};

const montarWifi = (dados: Partial<DadosWifi> = {}) =>
  render(<ResultadoWifi dados={{ ...WIFI, ...dados }} numero={1} />);
const montarContato = (dados: Partial<DadosContato> = {}) =>
  render(<ResultadoContato dados={{ ...CONTATO, ...dados }} />);

/** Lê cada rótulo com os valores associados a ele, na ordem da tela e sem normalizar espaços. */
const lerCampos = (raiz: ParentNode = document) =>
  [...raiz.querySelectorAll("dl > div")].map((grupo) => {
    const [rotulo, ...valores] = grupo.children;
    expect(rotulo.tagName).toBe("DT");
    return [
      rotulo.textContent,
      valores.map((valor) => {
        expect(valor.tagName).toBe("DD");
        // O `bdi` isola a direção do valor.
        expect(valor.firstElementChild?.tagName).toBe("BDI");
        return valor.firstElementChild!.textContent;
      }),
    ];
  });

const obterBotao = (rede = WIFI.rede, numero = 1) =>
  screen.getByRole("button", { name: `Copiar senha da rede ${rede} (código ${numero})` });
const obterNotas = () => screen.queryAllByText(/caracteres invisíveis/);

function obterRegiaoAviso(raiz: ParentNode = document) {
  const regioes = raiz.querySelectorAll<HTMLElement>("[aria-live]");
  expect(regioes).toHaveLength(1);
  expect(regioes[0]).toHaveAttribute("aria-live", "polite");
  return regioes[0];
}

/** O `userEvent` troca `navigator.clipboard` pelo simulador dele. */
const clicarEm = (elemento: HTMLElement) => act(async () => elemento.click());

test.each<[string, Partial<DadosWifi>, [string, string[]][]]>([
  ["completo", {}, [["Rede", [WIFI.rede]], ["Segurança", ["WPA"]], ["Senha", ["senha-ficticia"]]]],
  ["sem segurança", { seguranca: null }, [["Rede", [WIFI.rede]], ["Senha", ["senha-ficticia"]]]],
  ["sem senha", { senha: null }, [["Rede", [WIFI.rede]], ["Segurança", ["WPA"]]]],
  ["só com a rede", { seguranca: null, senha: null }, [["Rede", [WIFI.rede]]]],
])("Wi-Fi %s mostra só os campos informados, na ordem", (_nome, dados, campos) => {
  const { container } = montarWifi(dados);
  const temSenha = dados.senha !== null;

  expect(lerCampos()).toEqual(campos);
  expect(screen.queryAllByRole("button")).toEqual(temSenha ? [obterBotao()] : []);
  // O texto inteiro também barra conclusões que o código não traz, como "rede aberta".
  expect(container.textContent).toBe(campos.flat(2).join("") + (temSenha ? "Copiar senha" : ""));
});

test.each([
  ["espaços nas pontas e duplos", "  a  b  "],
  ["barra, ponto e vírgula e aspas", `\\a\\\\;b:,"c"'d'`],
  ["HTML", HTML],
  ["caracteres ocultos", "\u202Ea\u200Bb\0"],
  ["acento decomposto e emoji", "a\u0303\u{1F600}"],
])("só a senha exata é copiada, e só com clique: %s", async (_nome, senha) => {
  montarWifi({ senha });
  expect(lerCampos()[2]).toEqual(["Senha", [senha]]);
  expect(writeText).not.toHaveBeenCalled();

  const botao = obterBotao();
  expect(screen.getAllByRole("button")).toEqual([botao]);
  expect(botao.closest("dd")).toBe(screen.getAllByRole("definition")[2]);
  await clicarEm(botao);

  expect(writeText.mock.calls).toEqual([[senha]]);
});

test.each([
  ["sucesso", COPIADA, () => {}],
  ["recusa", NAO_COPIADA, () => void writeText.mockRejectedValue(new Error("simulada"))],
  ["falta de clipboard", NAO_COPIADA, () => void trocarClipboard(undefined)],
])("%s ao copiar a senha é avisado em região própria", async (_nome, aviso, preparar) => {
  preparar();
  montarWifi();
  const regiao = obterRegiaoAviso();
  expect(regiao).toBeEmptyDOMElement();

  await clicarEm(obterBotao());

  expect(obterRegiaoAviso()).toBe(regiao);
  expect(regiao.textContent).toBe(aviso);
  // O `status` é reservado à contagem do `App`.
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

test.each([
  ["de redes diferentes", "Rede A", "Rede B"],
  ["da mesma rede", "Rede A", "Rede A"],
])("com dois Wi-Fi %s, cada botão copia a própria senha e avisa só no seu", async (_nome, redeA, redeB) => {
  const redes = [
    { ...WIFI, rede: redeA, senha: "senha-a" },
    { ...WIFI, rede: redeB, senha: "senha-b" },
  ];
  const [a, b] = redes.map(
    (dados, indice) => render(<ResultadoWifi dados={dados} numero={indice + 1} />).container,
  );

  // `getByRole` falharia se os dois botões tivessem o mesmo nome.
  await clicarEm(obterBotao(redeB, 2));
  expect(writeText.mock.calls).toEqual([["senha-b"]]);
  expect(obterRegiaoAviso(a)).toBeEmptyDOMElement();
  expect(obterRegiaoAviso(b).textContent).toBe(COPIADA);

  writeText.mockRejectedValueOnce(new Error("simulada"));
  await clicarEm(obterBotao(redeA, 1));
  expect(writeText.mock.calls).toEqual([["senha-b"], ["senha-a"]]);
  expect(obterRegiaoAviso(a).textContent).toBe(NAO_COPIADA);
  expect(obterRegiaoAviso(b).textContent).toBe(COPIADA);
});

const NOME = ["Nome", [CONTATO.nome]];
const TELEFONES = ["Telefones", CONTATO.telefones];
const EMAILS = ["E-mails", CONTATO.emails];

test.each<[string, Partial<DadosContato>, unknown[]]>([
  ["completo", {}, [NOME, TELEFONES, EMAILS]],
  ["sem nome", { nome: null }, [TELEFONES, EMAILS]],
  ["sem telefones", { telefones: [] }, [NOME, EMAILS]],
  ["sem e-mails", { emails: [] }, [NOME, TELEFONES]],
  ["só com o nome", { telefones: [], emails: [] }, [NOME]],
])("contato %s mostra só os campos informados, sem ações", (_nome, dados, campos) => {
  const { container } = montarContato(dados);

  expect(lerCampos()).toEqual(campos);
  expect(container.textContent).toBe(campos.flat(2).join(""));
  expect(container.querySelector("a, button, [href], [aria-live]")).toBeNull();
});

test("HTML e espaços em qualquer campo são mostrados como texto exato", () => {
  const texto = (numero: number) => `  ${HTML}  ${numero} `;
  const { container } = render(
    <>
      <ResultadoWifi
        dados={{ rede: texto(1), seguranca: texto(2), senha: texto(3) }}
        numero={1}
      />
      <ResultadoContato
        dados={{ nome: texto(4), telefones: [texto(5), texto(6)], emails: [texto(7)] }}
      />
    </>,
  );

  expect(lerCampos()).toEqual([
    ["Rede", [texto(1)]],
    ["Segurança", [texto(2)]],
    ["Senha", [texto(3)]],
    ["Nome", [texto(4)]],
    ["Telefones", [texto(5), texto(6)]],
    ["E-mails", [texto(7)]],
  ]);
  expect(container.querySelector("img, a, [href], [src]")).toBeNull();
  expect(obterNotas()).toHaveLength(0);
});

const OCULTO = "a\u202Eb";

test.each([
  ["rede", () => montarWifi({ rede: OCULTO }), 1],
  ["segurança", () => montarWifi({ seguranca: OCULTO }), 1],
  ["senha", () => montarWifi({ senha: OCULTO }), 1],
  ["nome", () => montarContato({ nome: OCULTO }), 1],
  ["segundo telefone", () => montarContato({ telefones: ["1", OCULTO] }), 1],
  ["segundo e-mail", () => montarContato({ emails: ["a@exemplo.test", OCULTO] }), 1],
  [
    "todos os campos",
    () => montarContato({ nome: OCULTO, telefones: [OCULTO, OCULTO], emails: [OCULTO] }),
    4,
  ],
])("caractere oculto é marcado, com uma só explicação: %s", (_nome, montar, quantidade) => {
  const { container } = montar();

  const marcas = [...container.querySelectorAll<HTMLElement>("dd > bdi > .caractere-oculto")];
  expect(marcas.map(({ dataset, textContent }) => [dataset.codigo, textContent])).toEqual(
    Array(quantidade).fill(["U+202E", "\u202E"]),
  );
  for (const marca of marcas) expect(marca.parentElement!.textContent).toBe(OCULTO);
  expect(obterNotas()).toHaveLength(1);
  expect(container.querySelector("dl")).not.toContainElement(obterNotas()[0]);
});

test("ListaCampos omite campos sem valores e copia cada valor do campo copiável", async () => {
  const copia = { rotulo: "Copiar", nomeAcessivel: "Copiar item", avisoSucesso: "Item copiado." };
  render(
    <ListaCampos
      campos={[
        { rotulo: "Vazio", valores: [], copia },
        { rotulo: "Nulo", valores: [null, null], copia },
        { rotulo: "Itens", valores: ["um", null, " dois "], copia },
        { rotulo: "Comum", valores: ["três"] },
      ]}
    />,
  );

  expect(lerCampos()).toEqual([
    ["Itens", ["um", " dois "]],
    ["Comum", ["três"]],
  ]);
  const itens = screen.getAllByRole("definition").slice(0, 2);
  const botoes = itens.map((item) => within(item).getByRole("button", { name: "Copiar item" }));
  expect(screen.getAllByRole("button")).toEqual(botoes);

  await clicarEm(botoes[1]);
  expect(obterRegiaoAviso(itens[0])).toBeEmptyDOMElement();
  expect(obterRegiaoAviso(itens[1]).textContent).toBe("Item copiado.");
  await clicarEm(botoes[0]);
  expect(writeText.mock.calls).toEqual([[" dois "], ["um"]]);
});

test("outros dados de Wi-Fi substituem os anteriores, também na cópia", async () => {
  const { rerender } = montarWifi({ rede: OCULTO });
  expect(obterNotas()).toHaveLength(1);

  rerender(
    <ResultadoWifi dados={{ rede: "Nova", seguranca: null, senha: "nova-senha" }} numero={2} />,
  );
  expect(lerCampos()).toEqual([
    ["Rede", ["Nova"]],
    ["Senha", ["nova-senha"]],
  ]);
  expect(obterNotas()).toHaveLength(0);
  await clicarEm(obterBotao("Nova", 2));
  expect(writeText.mock.calls).toEqual([["nova-senha"]]);

  rerender(<ResultadoWifi dados={{ rede: "Outra", seguranca: "WEP", senha: null }} numero={2} />);
  expect(lerCampos()).toEqual([
    ["Rede", ["Outra"]],
    ["Segurança", ["WEP"]],
  ]);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("outros dados de contato substituem os anteriores", () => {
  const { rerender } = montarContato();

  rerender(<ResultadoContato dados={{ nome: null, telefones: ["1"], emails: [] }} />);

  expect(lerCampos()).toEqual([["Telefones", ["1"]]]);
});
