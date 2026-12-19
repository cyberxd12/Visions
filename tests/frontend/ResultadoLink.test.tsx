import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ResultadoLink, type DadosLink } from "../../frontend/src/resultado/ResultadoLink";

const NOME_LINK = "Abrir link em nova aba";
const AVISO_RECUSA = "Por segurança, este endereço não pode ser aberto por aqui.";
const AVISO_HTTP = "Conexão sem criptografia: não informe senhas nem dados pessoais.";

const buscar = vi.fn<typeof fetch>();

/** O jsdom não relata o clique em link de nova aba; nenhum teste daqui clica em um. */
let cliquesEmLinks: EventTarget[];
const registrarClique = ({ target }: Event) => {
  if (target instanceof Element && target.closest("a")) cliquesEmLinks.push(target);
};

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
  // Uma imagem fora do documento também carregaria o endereço.
  vi.spyOn(HTMLImageElement.prototype, "src", "set");
  cliquesEmLinks = [];
  document.addEventListener("click", registrarClique, true);
});

// Vale para todos os testes: nada é aberto, buscado ou carregado só por mostrar o resultado.
afterEach(() => {
  // Procura no documento todo porque o React leva `link` para o `head`.
  const carregamentos = document.querySelectorAll("img, iframe, link, script, [src]").length;
  cleanup();
  const erros = vi.mocked(console.error).mock.calls;
  const aberturas = vi.mocked(window.open).mock.calls;
  jsdom.virtualConsole.off("jsdomError", aoErroJsdom);
  const imagens = vi.spyOn(HTMLImageElement.prototype, "src", "set").mock.calls;
  document.removeEventListener("click", registrarClique, true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(erros).toEqual([]);
  expect(aoErroJsdom).not.toHaveBeenCalled();
  expect(aberturas).toEqual([]);
  expect(imagens).toEqual([]);
  expect(cliquesEmLinks).toEqual([]);
  expect(buscar).not.toHaveBeenCalled();
  expect(carregamentos).toBe(0);
});

const criarDados = (
  endereco: string,
  dominio = "exemplo.test",
  dominio_punycode: string | null = null,
): DadosLink => ({ endereco, dominio, dominio_punycode });

const montar = (...campos: Parameters<typeof criarDados>) =>
  render(<ResultadoLink dados={criarDados(...campos)} />);

const obterCaixa = () => screen.getByRole("group", { name: "Endereço completo" });
const lerMarcas = () =>
  [...obterCaixa().querySelectorAll<HTMLElement>(".caractere-oculto")].map((marca) => [
    marca.dataset.codigo,
    marca.textContent,
  ]);
const obterExplicacoes = () => screen.queryAllByText(/caracteres invisíveis/);
const obterDominio = () => screen.getByRole("strong");

function conferirLink({ endereco, dominio }: DadosLink) {
  const link = screen.getByRole("link", { name: NOME_LINK });
  expect(link).toHaveAttribute("href", new URL(endereco).href);
  expect(link).toHaveAttribute("target", "_blank");
  expect([...(link as HTMLAnchorElement).relList]).toEqual(
    expect.arrayContaining(["noopener", "noreferrer"]),
  );
  expect(link).toHaveAccessibleDescription(`Site de destino: ${dominio}`);
  expect(screen.queryByText(AVISO_RECUSA)).not.toBeInTheDocument();
}

function conferirRecusa({ endereco }: DadosLink) {
  expect(document.querySelector("a, [href]")).toBeNull();
  expect(screen.getByText(AVISO_RECUSA)).toBeVisible();
  expect(screen.queryByText(AVISO_HTTP)).not.toBeInTheDocument();
  expect(obterCaixa()).toBeVisible();
  expect(obterCaixa().textContent).toBe(endereco);
}

// Domínio e punycode foram obtidos executando `interpretar_link`, do core.
test.each<[string, string, string, (string | null)?]>([
  ["http", "http://exemplo.test", "exemplo.test"],
  ["https", "https://exemplo.test/a?b=1&c=é#fim", "exemplo.test"],
  ["usuário falso", "https://banco.test@golpe.test/a", "golpe.test"],
  ["usuário e senha falsos", "https://banco.test:senha@golpe.test:8443/a", "golpe.test"],
  ["porta", "https://exemplo.test:8443/a", "exemplo.test"],
  ["porta padrão", "https://exemplo.test:443/a", "exemplo.test"],
  ["maiúsculas", "HTTPS://EXEMPLO.Test/Pagina", "exemplo.test"],
  ["ponto final", "https://exemplo.test./a", "exemplo.test."],
  ["ponto ideográfico", "https://exemplo。test/a", "exemplo.test"],
  ["IPv4", "http://192.0.2.10:8080/a", "192.0.2.10"],
  ["IPv6", "http://[2001:db8::1]:8080/a", "[2001:db8::1]"],
  ["IPv6 por extenso", "https://[2001:DB8:0:0:0:0:0:1]/a", "[2001:db8::1]"],
  ["acentos", "https://AÇÃO.test/a", "ação.test", "xn--ao-siap.test"],
  ["acentos em http", "http://ação.test/", "ação.test", "xn--ao-siap.test"],
  ["eszett", "https://faß.example.com/a", "faß.example.com", "xn--fa-hia.example.com"],
  ["punycode", "https://xn--fa-hia.example.com/a", "faß.example.com", "xn--fa-hia.example.com"],
  ["letra cirílica", "https://b\u0430nco.test", "b\u0430nco.test", "xn--bnco-53d.test"],
  ["sigma final", "https://ΟΔΟΣ.test", "οδοσ.test", "xn--pxavbq.test"],
])("link legítimo com %s pode ser aberto", (_nome, endereco, dominio, punycode = null) => {
  const { container } = montar(endereco, dominio, punycode);

  conferirLink(criarDados(endereco, dominio));
  expect(obterDominio().textContent).toBe(dominio);
  expect(obterCaixa().textContent).toBe(endereco);
  expect(screen.queryAllByText(AVISO_HTTP)).toHaveLength(/^http:/i.test(endereco) ? 1 : 0);
  expect(lerMarcas()).toEqual([]);
  expect(obterExplicacoes()).toHaveLength(0);
  if (punycode) {
    expect(screen.getByText(/punycode/).textContent).toBe(`Forma técnica (punycode): ${punycode}`);
  } else {
    expect(container.textContent).not.toMatch(/punycode|null/);
  }
});

test.each([
  ["javascript:", "javascript:window.open('https://exemplo.test')"],
  // Com `//`, o domínio coincide, e só o esquema justifica a recusa.
  ["javascript: com domínio", "javascript://exemplo.test/%0Awindow.open()"],
  ["javascript: em maiúsculas", "JavaScript://exemplo.test/%0Awindow.open()"],
  ["data:", "data:text/html,<script>window.open()</script>"],
  ["data: com domínio", "data://exemplo.test/text/html,a"],
  ["file:", "file://exemplo.test/a"],
  ["ftp:", "ftp://exemplo.test/a"],
  ["blob:", "blob:https://exemplo.test/a"],
  ["blob: com domínio", "blob://exemplo.test/a"],
  ["caminho relativo", "/exemplo.test"],
  ["sem esquema", "exemplo.test/a"],
  ["só barras", "//exemplo.test/a"],
  ["porta inválida", "https://exemplo.test:65536"],
  ["espaço no domínio", "https://exemplo .test"],
  ["vazio", ""],
])("endereço não aceito não vira link: %s", (_nome, endereco) => {
  // O segundo domínio é o que o navegador extrai, e não pode bastar para liberar o link.
  const extraido = URL.canParse(endereco) ? new URL(endereco).hostname : window.location.hostname;
  for (const dominio of ["exemplo.test", extraido]) {
    const { unmount } = montar(endereco, dominio);
    conferirRecusa(criarDados(endereco, dominio));
    unmount();
  }
});

test.each<[string, string, string, (string | null)?]>([
  ["outro", "https://golpe.test", "exemplo.test"],
  ["outro, em http", "http://golpe.test", "exemplo.test"],
  ["usuário no lugar do destino", "https://exemplo.test@golpe.test", "exemplo.test"],
  ["subdomínio no endereço", "https://www.exemplo.test", "exemplo.test"],
  ["subdomínio no domínio", "https://exemplo.test", "www.exemplo.test"],
  ["prefixo", "https://exemplo.test.golpe.test", "exemplo.test"],
  ["sufixo", "https://golpe-exemplo.test", "exemplo.test"],
  ["maiúsculas", "https://exemplo.test", "EXEMPLO.test"],
  ["ponto final", "https://exemplo.test.", "exemplo.test"],
  ["porta no domínio", "https://exemplo.test:8443", "exemplo.test:8443"],
  ["domínio vazio", "https://exemplo.test", ""],
  ["punycode ausente", "https://b\u0430nco.test", "b\u0430nco.test"],
  ["punycode de outro", "https://b\u0430nco.test", "b\u0430nco.test", "xn--ao-siap.test"],
  ["punycode em maiúsculas", "https://ação.test", "ação.test", "XN--AO-SIAP.test"],
  ["só o punycode diverge", "https://exemplo.test", "exemplo.test", "xn--ao-siap.test"],
])("domínio divergente não vira link: %s", (_nome, endereco, dominio, punycode) => {
  montar(endereco, dominio, punycode);

  conferirRecusa(criarDados(endereco, dominio));
  // Mostra o domínio da API, sem trocá-lo pelo do endereço.
  expect(obterDominio().textContent).toBe(dominio);
});

test.each([
  ["U+034F", "\u034F", "%CD%8F"],
  ["U+3164", "\u3164", "%E3%85%A4"],
  ["U+FE0F", "\uFE0F", "%EF%B8%8F"],
  ["U+202E", "\u202E", "%E2%80%AE"],
])("%s no endereço é marcado e explicado, sem alterar o link", (codigo, caractere, codificado) => {
  const endereco = `https://exemplo.test/a${caractere}b?c=${caractere}`;
  montar(endereco);

  expect(lerMarcas()).toEqual(Array(2).fill([codigo, caractere]));
  expect(obterExplicacoes()).toHaveLength(1);
  expect(obterCaixa()).not.toContainElement(obterExplicacoes()[0]);
  expect(obterCaixa().textContent).toBe(endereco);
  conferirLink(criarDados(endereco));
  expect(screen.getByRole("link")).toHaveAttribute(
    "href",
    `https://exemplo.test/a${codificado}b?c=${codificado}`,
  );
});

test("caractere oculto também é marcado em endereço que não pode ser aberto", () => {
  const endereco = "javascript://exemplo.test/a\u3164b";
  montar(endereco);

  expect(lerMarcas()).toEqual([["U+3164", "\u3164"]]);
  expect(obterExplicacoes()).toHaveLength(1);
  conferirRecusa(criarDados(endereco));
});

const HTML = `<img src="x" onerror="window.open()"><b>a</b>&amp;`;

test.each([
  ["endereço com link", `https://exemplo.test/${HTML}`, "exemplo.test", null],
  ["todos os campos", HTML, `${HTML}1`, `${HTML}2`],
])("HTML é mostrado como texto exato e isolado: %s", (_nome, endereco, dominio, punycode) => {
  const { container } = montar(endereco, dominio, punycode);

  expect(container.querySelector("img, b")).toBeNull();
  for (const texto of [endereco, dominio, punycode]) {
    if (texto === null) continue;
    const elemento = screen.getByText(
      (_conteudo, item) => item?.matches("[dir]") === true && item.textContent === texto,
    );
    // `dir` isola o trecho e fixa a direção dele.
    expect(elemento).toHaveAttribute("dir", "ltr");
    expect(elemento.childElementCount).toBe(0);
  }
});

test("a caixa do endereço recebe foco, e clicar nela não faz nada", async () => {
  montar("https://exemplo.test/a");
  const caixa = obterCaixa();
  const pagina = window.location.href;

  expect(caixa).toHaveAttribute("tabindex", "0");
  await act(async () => {
    caixa.focus();
    caixa.click();
  });

  expect(caixa).toHaveFocus();
  expect(window.location.href).toBe(pagina);
});

test("com dois links na tela, cada descrição traz o próprio domínio", () => {
  const dominios = ["um.test", "dois.test"];
  render(
    dominios.map((dominio) => (
      <section key={dominio} aria-label={dominio}>
        <ResultadoLink dados={criarDados(`https://${dominio}/`, dominio)} />
      </section>
    )),
  );

  for (const dominio of dominios) {
    const link = within(screen.getByRole("region", { name: dominio })).getByRole("link");
    expect(link).toHaveAttribute("href", `https://${dominio}/`);
    expect(link).toHaveAccessibleDescription(`Site de destino: ${dominio}`);
  }
});

test("outros dados substituem por completo o link anterior", () => {
  const { container, rerender } = montar("http://ação.test/", "ação.test", "xn--ao-siap.test");
  expect(screen.getByRole("link")).toBeInTheDocument();

  for (const [dados, conferir] of [
    [criarDados("https://exemplo.test/b"), conferirLink],
    [criarDados("https://golpe.test/c"), conferirRecusa],
    [criarDados("https://novo.test/d", "novo.test"), conferirLink],
    [criarDados("javascript:void(0)", "novo.test"), conferirRecusa],
  ] as const) {
    rerender(<ResultadoLink dados={dados} />);
    conferir(dados);
    expect(obterDominio().textContent).toBe(dados.dominio);
    expect(obterCaixa().textContent).toBe(dados.endereco);
    expect(container.innerHTML).not.toMatch(/ação|xn--|punycode|Conexão sem/);
  }
});
