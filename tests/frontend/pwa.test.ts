// @vitest-environment node
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

// Tipos mínimos do Node, porque `@types/node` não está instalado.
type ModulosNode = {
  "node:fs": {
    existsSync(caminho: string): boolean;
    mkdtempSync(prefixo: string): string;
    readdirSync(caminho: string, opcoes: { recursive: true }): string[];
    readFileSync(caminho: string): Uint8Array<ArrayBuffer>;
    readFileSync(caminho: string, codificacao: "utf-8"): string;
    rmSync(caminho: string, opcoes: { recursive: true; force: true }): void;
  };
  "node:module": { createRequire(caminho: string): (nome: string) => unknown };
  "node:os": { tmpdir(): string };
  "node:path": { join(...partes: string[]): string };
  "node:url": { fileURLToPath(url: string): string };
  "node:vm": {
    createContext(globais: object): object;
    runInContext(codigo: string, contexto: object): unknown;
  };
};
declare const process: {
  getBuiltinModule<Nome extends keyof ModulosNode>(nome: Nome): ModulosNode[Nome];
};

const fs = process.getBuiltinModule("node:fs");
const vm = process.getBuiltinModule("node:vm");
const { join } = process.getBuiltinModule("node:path");

const PASTA_FRONTEND = process
  .getBuiltinModule("node:url")
  .fileURLToPath(new URL("../../frontend", import.meta.url).href);

// Estes pacotes não estão em `resolve.dedupe`, então são procurados a partir de `frontend/`.
const exigir = process
  .getBuiltinModule("node:module")
  .createRequire(join(PASTA_FRONTEND, "package.json"));

const ORIGEM = "https://leitor.exemplo";

let pastaSaida: string | undefined;
let pagina: Document;
let manifesto: {
  icons: { src: string; sizes: string; type: string; purpose: string }[];
  [campo: string]: unknown;
};

beforeAll(async () => {
  pastaSaida = fs.mkdtempSync(join(process.getBuiltinModule("node:os").tmpdir(), "leitor-pwa-"));
  // O Vitest usa "test", que geraria uma saída diferente da publicada.
  vi.stubEnv("NODE_ENV", "production");
  try {
    const { build } = exigir("vite") as { build(opcoes: object): Promise<unknown> };
    await build({
      root: PASTA_FRONTEND,
      mode: "production",
      logLevel: "error",
      build: { outDir: pastaSaida, emptyOutDir: true },
    });
  } finally {
    vi.unstubAllEnvs();
  }
  pagina = interpretarHtml(lerSaida("/index.html"));
  manifesto = JSON.parse(lerSaida(obterHref('link[rel="manifest"]')));
}, 60_000);

afterAll(() => {
  if (pastaSaida) fs.rmSync(pastaSaida, { recursive: true, force: true });
});

function localizar(endereco: string): string {
  const { origin, pathname } = new URL(endereco, ORIGEM);
  if (origin !== ORIGEM) throw new Error(`Endereço externo: ${endereco}`);
  return join(pastaSaida!, pathname);
}

const lerSaida = (endereco: string) => fs.readFileSync(localizar(endereco), "utf-8");

function interpretarHtml(html: string): Document {
  const { JSDOM } = exigir("jsdom") as {
    JSDOM: new (html: string) => { window: { document: Document } };
  };
  return new JSDOM(html).window.document;
}

/** Exige um único elemento, para que um repetido nunca passe. */
function obterAtributo(seletor: string, atributo: string): string {
  const elementos = pagina.querySelectorAll(seletor);
  expect(elementos, seletor).toHaveLength(1);
  return elementos[0].getAttribute(atributo) ?? "";
}

const obterHref = (seletor: string) => obterAtributo(seletor, "href");

/** Lê a dimensão do cabeçalho do PNG, no formato usado pelo manifest. */
function lerDimensao(endereco: string): string {
  const bytes = fs.readFileSync(localizar(endereco));
  expect([...bytes.subarray(0, 8)], endereco).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const cabecalho = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return `${cabecalho.getUint32(16)}x${cabecalho.getUint32(20)}`;
}

describe("manifest e página", () => {
  test("o manifest identifica o app e o abre em janela própria", () => {
    expect(manifesto).toMatchObject({
      id: "/",
      name: "Leitor QrCode",
      short_name: "Leitor QR",
      lang: "pt-BR",
      display: "standalone",
      start_url: "/",
      scope: "/",
    });
  });

  test("os ícones existem e têm a dimensão declarada, com o maskable separado", () => {
    expect(manifesto.icons.map(({ sizes, purpose }) => `${purpose} ${sizes}`).sort()).toEqual([
      "any 192x192",
      "any 512x512",
      "maskable 512x512",
    ]);
    expect(new Set(manifesto.icons.map(({ src }) => src)).size).toBe(3);
    for (const { src, sizes, type } of manifesto.icons) {
      expect(type).toBe("image/png");
      expect(lerDimensao(src), src).toBe(sizes);
    }
  });

  test("o ícone do iOS tem 180x180", () => {
    expect(lerDimensao(obterHref('link[rel="apple-touch-icon"]'))).toBe("180x180");
  });

  test("as cores do navegador e do manifest são as de fundo de cada tema", () => {
    const css = fs.readFileSync(join(PASTA_FRONTEND, "src/estilos.css"), "utf-8");
    const folha = interpretarHtml(`<style>${css}</style>`).styleSheets[0];
    const buscarCor = (regras: CSSRuleList) =>
      [...regras]
        .filter((regra): regra is CSSStyleRule => "selectorText" in regra)
        .find((regra) => regra.selectorText === ":root")
        ?.style.getPropertyValue("--cor-fundo")
        .trim();
    const escuro = [...folha.cssRules]
      .filter((regra): regra is CSSMediaRule => "media" in regra)
      .find((regra) => regra.media.mediaText === "(prefers-color-scheme: dark)");
    const corClara = buscarCor(folha.cssRules);
    const corEscura = escuro && buscarCor(escuro.cssRules);
    for (const cor of [corClara, corEscura]) expect(cor).toMatch(/^#[0-9a-f]{6}$/i);
    expect(corClara).not.toBe(corEscura);

    const lerTema = (tema: string) =>
      obterAtributo(`meta[name="theme-color"][media="(prefers-color-scheme: ${tema})"]`, "content");
    expect(pagina.querySelectorAll('meta[name="theme-color"]')).toHaveLength(2);
    expect(lerTema("light")).toBe(corClara);
    expect(lerTema("dark")).toBe(corEscura);
    expect(manifesto.theme_color).toBe(corClara);
    expect(manifesto.background_color).toBe(corClara);
  });

  test("o registro do service worker usa arquivo externo, sem script embutido", () => {
    const scripts = [...pagina.querySelectorAll("script")];
    for (const script of scripts) {
      expect(script.textContent).toBe("");
      expect(fs.existsSync(localizar(script.getAttribute("src")!))).toBe(true);
    }
    // A CSP também bloqueia atributos como `onload`.
    const atributos = [...pagina.querySelectorAll("*")].flatMap((item) => item.getAttributeNames());
    expect(atributos.filter((nome) => nome.startsWith("on"))).toEqual([]);

    const registrar = vi.fn();
    const janela = new EventTarget();
    const navigator = { serviceWorker: { register: registrar } };
    const classicos = scripts.filter((script) => script.type !== "module");
    const contexto = vm.createContext({ window: janela, navigator });
    for (const script of classicos) vm.runInContext(lerSaida(script.getAttribute("src")!), contexto);
    janela.dispatchEvent(new Event("load"));

    expect(registrar.mock.calls).toEqual([["/sw.js", { scope: "/" }]]);
  });
});

/** `Request` do Node recusa endereços relativos, aceitos em um service worker. */
class Requisicao extends Request {
  constructor(entrada: RequestInfo | URL, opcoes?: RequestInit) {
    super(entrada instanceof Request ? entrada : new URL(entrada, `${ORIGEM}/`), opcoes);
  }
}

/** Executa o `sw.js` gerado, com as APIs do navegador simuladas em memória. */
function carregarServiceWorker() {
  const ouvintes = new Map<string, ((evento: object) => void)[]>();
  const caches = new Map<string, Map<string, Response>>();
  // Sem `vi.fn`, porque o Vitest apaga as chamadas dele antes de cada teste.
  const registros = {
    scripts: [] as string[],
    buscas: [] as string[],
    rotas: 0,
    esperasPuladas: 0,
    paginasAssumidas: 0,
  };
  const buscar = async (entrada: RequestInfo | URL) => {
    const { url } = new Requisicao(entrada);
    registros.buscas.push(url);
    const caminho = localizar(url);
    return fs.existsSync(caminho)
      ? new Response(fs.readFileSync(caminho))
      : new Response(null, { status: 404 });
  };

  const obterUrl = (entrada: RequestInfo | URL) => new Requisicao(entrada).url;
  const abrirCache = (nome: string) => {
    const itens = caches.get(nome) ?? new Map<string, Response>();
    caches.set(nome, itens);
    return {
      match: async (entrada: RequestInfo | URL) => itens.get(obterUrl(entrada))?.clone(),
      put: async (entrada: RequestInfo | URL, resposta: Response) =>
        void itens.set(obterUrl(entrada), resposta),
      keys: async () => [...itens.keys()].map((url) => new Requisicao(url)),
      delete: async (entrada: RequestInfo | URL) => itens.delete(obterUrl(entrada)),
    };
  };

  const globais: Record<string, unknown> = {
    URL,
    Response,
    Headers,
    Request: Requisicao,
    FetchEvent: class {},
    console,
    setTimeout,
    location: new URL("/sw.js", ORIGEM),
    registration: { scope: `${ORIGEM}/` },
    clients: { claim: async () => void registros.paginasAssumidas++ },
    skipWaiting: async () => void registros.esperasPuladas++,
    fetch: buscar,
    caches: {
      open: async (nome: string) => abrirCache(nome),
      keys: async () => [...caches.keys()],
      delete: async (nome: string) => caches.delete(nome),
      match: (entrada: RequestInfo | URL, { cacheName }: { cacheName: string }) =>
        abrirCache(cacheName).match(entrada),
    },
    addEventListener: (tipo: string, ouvinte: (evento: object) => void) =>
      ouvintes.set(tipo, [...(ouvintes.get(tipo) ?? []), ouvinte]),
    importScripts: (endereco: string) => {
      registros.scripts.push(endereco);
      // Envolve o `registerRoute` do Workbox, para contar as rotas além do pré-cache.
      type Fabrica = (exportados: Record<string, (...args: unknown[]) => unknown>) => void;
      const definir = globais.define as (dependencias: string[], fabrica: Fabrica) => void;
      globais.define = (dependencias: string[], fabrica: Fabrica) =>
        definir(dependencias, (exportados) => {
          fabrica(exportados);
          const original = exportados.registerRoute;
          exportados.registerRoute = (...args) => {
            registros.rotas++;
            return original(...args);
          };
        });
      vm.runInContext(lerSaida(endereco), contexto);
      globais.define = definir;
    },
  };
  globais.self = globais;
  const contexto = vm.createContext(globais);
  vm.runInContext(lerSaida("/sw.js"), contexto);

  /** Entrega o evento e devolve a resposta do service worker, se ele assumir o pedido. */
  async function disparar(tipo: string, dados: object = {}): Promise<Response | undefined> {
    const esperas: Promise<unknown>[] = [];
    let resposta: Promise<Response> | undefined;
    const evento = {
      ...dados,
      type: tipo,
      waitUntil: (espera: Promise<unknown>) => void esperas.push(espera),
      respondWith: (valor: Promise<Response>) => void (resposta = valor),
    };
    for (const ouvinte of ouvintes.get(tipo) ?? []) ouvinte(evento);
    const final = await resposta;
    await Promise.all(esperas);
    return final;
  }

  return {
    disparar,
    /** `new Request` não aceita `mode: "navigate"`, por isso o pedido é um objeto simples. */
    pedir: (endereco: string, mode = "navigate", method = "GET") =>
      disparar("fetch", {
        request: { url: new URL(endereco, ORIGEM).href, method, mode, headers: new Headers() },
      }),
    caches,
    registros,
  };
}

type ServiceWorker = ReturnType<typeof carregarServiceWorker>;

describe("service worker", () => {
  let sw: ServiceWorker;

  // Instala e ativa de verdade: um item do pré-cache ausente na saída faz a instalação falhar.
  beforeAll(async () => {
    sw = carregarServiceWorker();
    // As dependências do `sw.js` são carregadas em promessas.
    await vi.waitFor(() => expect(sw.registros.rotas).toBeGreaterThan(0));
    await sw.disparar("install");
    await sw.disparar("activate");
  });

  const listarCache = () =>
    [...sw.caches.values()].flatMap((itens) => [...itens.keys()].map((url) => new URL(url).pathname));

  test("o pré-cache tem o app inteiro, sem nada da API, e só arquivos da saída", () => {
    const itens = listarCache();
    const arquivosSaida = fs
      .readdirSync(pastaSaida!, { recursive: true })
      .map((caminho) => `/${caminho.replaceAll("\\", "/")}`);
    const necessarios = arquivosSaida.filter((caminho) => /\.(wasm|css|png|svg)$/.test(caminho));
    for (const extensao of [".wasm", ".css", ".png", ".svg"]) {
      expect(necessarios.some((caminho) => caminho.endsWith(extensao)), extensao).toBe(true);
    }
    const daPagina = [...pagina.querySelectorAll("script")].map((item) => item.getAttribute("src"));

    expect(itens).toEqual(expect.arrayContaining(["/index.html", ...daPagina, ...necessarios]));
    expect(arquivosSaida).toEqual(expect.arrayContaining(itens));
    expect(itens.filter((caminho) => caminho.startsWith("/api"))).toEqual([]);
  });

  test("só carrega scripts e arquivos do próprio app", () => {
    const { scripts, buscas } = sw.registros;
    expect(scripts.length).toBeGreaterThan(0);
    expect(buscas.length).toBeGreaterThan(0);
    for (const url of [...scripts, ...buscas]) expect(new URL(url).origin).toBe(ORIGEM);
  });

  test("sem conexão, a página e os arquivos saem do pré-cache", async () => {
    const buscasAntes = sw.registros.buscas.length;
    for (const endereco of ["/", "/index.html", "/outra/pagina?x=1", "/apixyz"]) {
      const resposta = await sw.pedir(endereco);
      expect(await resposta?.text(), endereco).toBe(lerSaida("/index.html"));
    }
    for (const item of listarCache()) {
      const resposta = await sw.pedir(item, "no-cors");
      const bytes = new Uint8Array(await resposta!.arrayBuffer());
      expect(bytes, item).toEqual(new Uint8Array(fs.readFileSync(localizar(item))));
    }
    expect(sw.registros.buscas).toHaveLength(buscasAntes);
  });

  test.each(["/api", "/api/", "/api/leituras/texto", "/api?x=1", "/api/docs?x=1"])(
    "a navegação para %s vai direto para a rede",
    async (endereco) => {
      expect(await sw.pedir(endereco)).toBeUndefined();
    },
  );

  test("não há cache em tempo de execução", async () => {
    // A única rota além do pré-cache é a das navegações.
    expect(sw.registros.rotas).toBe(1);
    const antes = listarCache();

    for (const [endereco, metodo] of [
      ["/api/leituras/texto", "POST"],
      ["/api/leituras/imagem", "POST"],
      ["/api/leituras/texto", "GET"],
      ["/arquivo-ausente.png", "GET"],
      ["https://externo.exemplo/arquivo.js", "GET"],
    ]) {
      expect(await sw.pedir(endereco, "cors", metodo), `${metodo} ${endereco}`).toBeUndefined();
    }
    expect(listarCache()).toEqual(antes);
  });

  test("assume as páginas abertas, mas só troca de versão se receber a mensagem", async () => {
    expect(sw.registros.paginasAssumidas).toBeGreaterThan(0);
    await sw.disparar("message", { data: { type: "OUTRA" } });
    expect(sw.registros.esperasPuladas).toBe(0);

    // Confirma que a simulação detectaria a chamada.
    await sw.disparar("message", { data: { type: "SKIP_WAITING" } });
    expect(sw.registros.esperasPuladas).toBe(1);
  });

  test("nada na página envia a mensagem que troca de versão", () => {
    const scripts = listarCache().filter((caminho) => caminho.endsWith(".js"));
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) expect(lerSaida(script), script).not.toContain("SKIP_WAITING");
  });
});
