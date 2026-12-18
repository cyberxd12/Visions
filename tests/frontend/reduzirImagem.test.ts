import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  LIMITE_BYTES_IMAGEM as LIMITE_BYTES,
  LIMITE_PIXELS_IMAGEM as LIMITE_PIXELS,
  LIMITE_TENTATIVAS_REDUCAO as LIMITE_TENTATIVAS,
  PIXELS_CANVAS_SEGURO,
  QUALIDADES_JPEG,
} from "../../frontend/src/config";
import { reduzirImagem } from "../../frontend/src/imagem/reduzirImagem";

const URL_IMAGEM = "blob:endereco-ficticio";
const NOME_ARQUIVO = "nome-ficticio.png";
const CONTEUDO = "conteudo-ficticio";

type Recusa =
  | "contexto nulo"
  | "exceção ao conferir"
  | "exceção ao desenhar"
  | "pixel transparente"
  | "toBlob nulo";

interface Camada {
  origem: unknown;
  posicao: number[];
}

interface Jpeg {
  largura: number;
  altura: number;
  qualidade: number | undefined;
  camadas: Camada[];
  blob: Blob | null;
}

/** O que o navegador simulado faz e o que ele registrou. */
const navegador = {
  abre: true,
  largura: 0,
  altura: 0,
  calcularBytes: (_area: number, _qualidade: number): number => 0,
  recusa: "contexto nulo" as Recusa,
  areaAceita: Infinity,
  elementos: [] as HTMLImageElement[],
  canvas: [] as HTMLCanvasElement[],
  areasTentadas: [] as number[],
  jpegs: [] as Jpeg[],
  urlAtiva: false,
};

const createObjectURL = vi.fn<(imagem: Blob) => string>();
const revokeObjectURL = vi.fn<(url: string) => void>();

/** O que está desenhado em cada canvas; como no navegador, mudar o tamanho apaga tudo. */
let conteudos = new WeakMap<HTMLCanvasElement, Camada[]>();
let restauracoes: (() => void)[] = [];

function simularPropriedade(alvo: object, nome: string, descritor: PropertyDescriptor) {
  const original = Object.getOwnPropertyDescriptor(alvo, nome);
  Object.defineProperty(alvo, nome, { configurable: true, ...descritor });
  restauracoes.push(() => {
    if (original) Object.defineProperty(alvo, nome, original);
    else Reflect.deleteProperty(alvo, nome);
  });
}

/** Só o tamanho é simulado, para não ocupar memória. */
const criarBlob = (bytes: number, type: string) =>
  Object.defineProperty(new Blob([], { type }), "size", { value: bytes });

const criarArquivo = (bytes: number) =>
  Object.defineProperty(new File([CONTEUDO], NOME_ARQUIVO, { type: "image/png" }), "size", {
    value: bytes,
  });

const calcularArea = ({ width, height }: HTMLCanvasElement) => width * height;

function recusar(canvas: HTMLCanvasElement, recusa: Recusa) {
  return navegador.recusa === recusa && calcularArea(canvas) > navegador.areaAceita;
}

function criarContexto(canvas: HTMLCanvasElement) {
  const desenhar = (camada: Camada) => {
    if (!recusar(canvas, "pixel transparente")) conteudos.get(canvas)?.push(camada);
  };
  return {
    fillStyle: "#000000",
    fillRect(...posicao: number[]) {
      desenhar({ origem: this.fillStyle, posicao });
    },
    drawImage(origem: unknown, ...posicao: number[]) {
      if (recusar(canvas, "exceção ao desenhar")) throw new Error(`${NOME_ARQUIVO} ${CONTEUDO}`);
      desenhar({ origem, posicao });
    },
    getImageData() {
      if (recusar(canvas, "exceção ao conferir")) throw new Error(`${NOME_ARQUIVO} ${CONTEUDO}`);
      const alfa = conteudos.get(canvas)?.length ? 255 : 0;
      return { data: new Uint8ClampedArray([alfa, alfa, alfa, alfa]) };
    },
  };
}

beforeEach(() => {
  conteudos = new WeakMap();
  restauracoes = [];
  Object.assign(navegador, {
    abre: true,
    areaAceita: Infinity,
    calcularBytes: () => 1,
    elementos: [],
    canvas: [],
    areasTentadas: [],
    jpegs: [],
    urlAtiva: false,
  });

  createObjectURL.mockReset().mockImplementation(() => {
    navegador.urlAtiva = true;
    return URL_IMAGEM;
  });
  revokeObjectURL.mockReset().mockImplementation(() => void (navegador.urlAtiva = false));
  simularPropriedade(URL, "createObjectURL", { value: createObjectURL });
  simularPropriedade(URL, "revokeObjectURL", { value: revokeObjectURL });

  const carregadas = new WeakSet<HTMLImageElement>();
  const imagem = HTMLImageElement.prototype;
  simularPropriedade(imagem, "src", {
    set(this: HTMLImageElement, url: string) {
      this.setAttribute("src", url);
      navegador.elementos.push(this);
      queueMicrotask(() => {
        const abriu = navegador.abre && navegador.urlAtiva && url === URL_IMAGEM;
        if (abriu) carregadas.add(this);
        this.dispatchEvent(new Event(abriu ? "load" : "error"));
      });
    },
  });
  for (const [nome, lado] of [["naturalWidth", "largura"], ["naturalHeight", "altura"]] as const) {
    simularPropriedade(imagem, nome, {
      get(this: HTMLImageElement) {
        return carregadas.has(this) ? navegador[lado] : 0;
      },
    });
  }

  const prototipo = HTMLCanvasElement.prototype;
  for (const lado of ["width", "height"]) {
    const original = Object.getOwnPropertyDescriptor(prototipo, lado);
    simularPropriedade(prototipo, lado, {
      get: original?.get,
      set(this: HTMLCanvasElement, valor: number) {
        original?.set?.call(this, valor);
        conteudos.set(this, []);
      },
    });
  }
  simularPropriedade(prototipo, "getContext", {
    value(this: HTMLCanvasElement) {
      navegador.areasTentadas.push(calcularArea(this));
      return recusar(this, "contexto nulo") ? null : criarContexto(this);
    },
  });
  simularPropriedade(prototipo, "toBlob", {
    value(this: HTMLCanvasElement, aoGerar: BlobCallback, tipo = "image/png", qualidade?: number) {
      const area = calcularArea(this);
      const vazio = area === 0 || recusar(this, "toBlob nulo");
      const blob = vazio ? null : criarBlob(navegador.calcularBytes(area, qualidade ?? 0.92), tipo);
      navegador.jpegs.push({
        largura: this.width,
        altura: this.height,
        qualidade,
        camadas: [...(conteudos.get(this) ?? [])],
        blob,
      });
      queueMicrotask(() => aoGerar(blob));
    },
  });

  const criarElemento = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((nome: string) => {
    const elemento = criarElemento(nome);
    if (elemento instanceof HTMLCanvasElement) navegador.canvas.push(elemento);
    return elemento;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  restauracoes.forEach((restaurar) => restaurar());
});

/** Chama a função e, com sucesso ou erro, confere se tudo foi liberado. */
async function reduzir(bytes: number, largura: number, altura: number) {
  Object.assign(navegador, { largura, altura });
  const arquivo = criarArquivo(bytes);
  try {
    return { arquivo, resultado: await reduzirImagem(arquivo) };
  } finally {
    expect(navegador.canvas.map(calcularArea).filter((area) => area > 0)).toEqual([]);
    expect(navegador.elementos).toHaveLength(1);
    expect(navegador.elementos[0].hasAttribute("src")).toBe(false);
    expect(createObjectURL.mock.calls).toEqual([[arquivo]]);
    expect(revokeObjectURL.mock.calls).toEqual([[URL_IMAGEM]]);
  }
}

async function reduzirComErro(bytes: number, largura: number, altura: number) {
  const erro = await reduzir(bytes, largura, altura).then(
    () => expect.unreachable("a redução deveria falhar"),
    (falha: unknown) => falha,
  );
  expect(erro).toBeInstanceOf(Error);
  const { message, cause } = erro as Error;
  expect(message).not.toBe("");
  for (const dado of [NOME_ARQUIVO, CONTEUDO, URL_IMAGEM]) {
    expect(`${message} ${String(cause)}`).not.toContain(dado);
  }
  return message;
}

/** Confere o JPEG devolvido e retorna o registro dele. */
function conferirReducao(resultado: Blob) {
  const jpeg = navegador.jpegs.at(-1)!;
  const { largura, altura } = jpeg;
  expect(resultado).toBe(jpeg.blob);
  expect(resultado.type).toBe("image/jpeg");
  expect(resultado.size).toBeLessThanOrEqual(LIMITE_BYTES);
  expect(largura * altura).toBeLessThanOrEqual(LIMITE_PIXELS);
  expect(largura).toBeLessThanOrEqual(navegador.largura);
  expect(altura).toBeLessThanOrEqual(navegador.altura);
  // A proporção só pode variar pelo arredondamento, de até um pixel por lado.
  const desvio = Math.abs(largura * navegador.altura - altura * navegador.largura);
  expect(desvio).toBeLessThanOrEqual(Math.max(navegador.largura, navegador.altura));

  // Cada tentativa tem o fundo branco e, sobre ele, a imagem original, nos dois casos por inteiro.
  for (const { camadas, largura: l, altura: a } of navegador.jpegs) {
    expect(camadas).toHaveLength(2);
    expect(camadas[0].origem).toMatch(/^(white|#fff|#ffffff)$/i);
    expect(camadas[1].origem).toBe(navegador.elementos[0]);
    expect(camadas.map(({ posicao }) => posicao)).toEqual([[0, 0, l, a], [0, 0, l, a]]);
  }
  return jpeg;
}

const obterAreas = () => navegador.jpegs.map(({ largura, altura }) => largura * altura);
const obterQualidades = () => navegador.jpegs.map(({ qualidade }) => qualidade);

/** Confere as áreas tentadas, com folga de 1% para o arredondamento dos lados. */
function conferirAreas(esperadas: number[]) {
  expect(navegador.areasTentadas).toHaveLength(esperadas.length);
  navegador.areasTentadas.forEach((area, indice) => {
    expect(area / esperadas[indice]).toBeGreaterThan(0.99);
    expect(area / esperadas[indice]).toBeLessThanOrEqual(1);
  });
}

test("devolve a própria imagem quando ela está exatamente nos dois limites", async () => {
  expect(8000 * 8000).toBe(LIMITE_PIXELS);
  const { arquivo, resultado } = await reduzir(LIMITE_BYTES, 8000, 8000);

  expect(resultado).toBe(arquivo);
  expect(navegador.areasTentadas).toEqual([]);
  expect(navegador.jpegs).toEqual([]);
});

test("reduz a imagem com um byte acima do limite", async () => {
  const { resultado } = await reduzir(LIMITE_BYTES + 1, 8000, 8000);
  conferirReducao(resultado);
});

test("reduz a imagem com um pixel acima do limite", async () => {
  expect(159_601 * 401).toBe(LIMITE_PIXELS + 1);
  const { resultado } = await reduzir(LIMITE_BYTES, 159_601, 401);
  conferirReducao(resultado);
});

test.each([
  ["deitada", 12_000, 9_000],
  ["em pé", 9_000, 12_000],
  ["muito alongada", 100_000, 700],
  ["muito alongada em pé", 700, 100_000],
])("reduz ao limite de pixels a imagem leve %s", async (_caso, largura, altura) => {
  const { resultado } = await reduzir(1000, largura, altura);
  conferirReducao(resultado);
  conferirAreas([LIMITE_PIXELS]);
});

test.each([
  ["deitada", 4000, 3000],
  ["em pé", 3000, 4000],
  ["muito alongada", 12_000, 3],
])("mantém a resolução da imagem %s quando basta recodificar", async (_caso, largura, altura) => {
  const { resultado } = await reduzir(LIMITE_BYTES * 2, largura, altura);
  expect(conferirReducao(resultado)).toMatchObject({ largura, altura });
});

test.each(QUALIDADES_JPEG.map((qualidade, indice) => [qualidade, indice] as const))(
  "para na qualidade %d quando ela é a primeira que cabe",
  async (aceita, indice) => {
    navegador.calcularBytes = (_area, qualidade) => LIMITE_BYTES + (qualidade > aceita ? 1 : 0);
    const { resultado } = await reduzir(LIMITE_BYTES * 2, 4000, 3000);

    conferirReducao(resultado);
    expect(obterQualidades()).toEqual(QUALIDADES_JPEG.slice(0, indice + 1));
    expect(new Set(obterAreas())).toEqual(new Set([4000 * 3000]));
  },
);

test.each([
  ["deitada", 8000, 6000],
  ["em pé", 6000, 8000],
  ["muito alongada", 60_000, 800],
])("corta a resolução da imagem %s só depois da última qualidade", async (_caso, largura, altura) => {
  const areaOriginal = largura * altura;
  // Os bytes caem bem menos que a área, o que exige mais de um corte.
  navegador.calcularBytes = (area, qualidade) =>
    Math.ceil(LIMITE_BYTES * 6 * qualidade * Math.sqrt(area / areaOriginal));
  const { resultado } = await reduzir(LIMITE_BYTES * 8, largura, altura);
  conferirReducao(resultado);

  const total = QUALIDADES_JPEG.length;
  const areas = obterAreas();
  const cortes = areas.slice(total);
  expect(areas.slice(0, total)).toEqual(QUALIDADES_JPEG.map(() => areaOriginal));
  expect(cortes.length).toBeGreaterThan(1);
  cortes.forEach((area, indice) => expect(area).toBeLessThan(areas[total + indice - 1]));
  expect(obterQualidades()).toEqual([...QUALIDADES_JPEG, ...cortes.map(() => QUALIDADES_JPEG.at(-1))]);

  // Só a última saída cabe: as anteriores não poderiam ter sido devolvidas.
  const cabem = navegador.jpegs.map(({ blob }) => blob!.size <= LIMITE_BYTES);
  expect(cabem.indexOf(true)).toBe(cabem.length - 1);
});

const RECUSAS: Recusa[] = [
  "contexto nulo",
  "exceção ao conferir",
  "exceção ao desenhar",
  "pixel transparente",
  "toBlob nulo",
];

test.each(RECUSAS)("canvas recusado (%s): tenta o tamanho seguro e depois metades", async (recusa) => {
  Object.assign(navegador, { recusa, areaAceita: PIXELS_CANVAS_SEGURO / 4 });
  const { resultado } = await reduzir(LIMITE_BYTES * 2, 12_000, 9_000);

  // Uma recusa não diz nada sobre os bytes, então não gasta qualidade.
  expect(conferirReducaoAposRecusa(resultado).qualidade).toBe(QUALIDADES_JPEG[0]);
  conferirAreas([LIMITE_PIXELS, ...[1, 2, 4].map((divisor) => PIXELS_CANVAS_SEGURO / divisor)]);
});

test.each(RECUSAS)("canvas pequeno recusado (%s): tenta metades, sem ampliar", async (recusa) => {
  const area = 4000 * 3000;
  expect(area).toBeLessThan(PIXELS_CANVAS_SEGURO);
  Object.assign(navegador, { recusa, areaAceita: area / 4 });
  const { resultado } = await reduzir(LIMITE_BYTES * 2, 4000, 3000);

  conferirReducaoAposRecusa(resultado);
  conferirAreas([area, area / 2, area / 4]);
});

/** Descarta as gerações sem resultado, que nada informam sobre o que foi desenhado. */
function conferirReducaoAposRecusa(resultado: Blob) {
  navegador.jpegs = navegador.jpegs.filter(({ blob }) => blob);
  return conferirReducao(resultado);
}

test.each(RECUSAS)("desiste após o limite de tentativas se o canvas nunca servir (%s)", async (recusa) => {
  Object.assign(navegador, { recusa, areaAceita: 0 });
  const mensagem = await reduzirComErro(LIMITE_BYTES * 2, 8000, 6000);

  expect(mensagem).toBe("Não foi possível reduzir a imagem.");
  expect(navegador.areasTentadas).toHaveLength(LIMITE_TENTATIVAS);
});

test("desiste após o limite de tentativas se o JPEG nunca couber", async () => {
  navegador.calcularBytes = () => LIMITE_BYTES + 1;
  const mensagem = await reduzirComErro(LIMITE_BYTES * 2, 8000, 6000);

  expect(mensagem).toBe("Não foi possível reduzir a imagem.");
  expect(navegador.jpegs).toHaveLength(LIMITE_TENTATIVAS);
});

test("rejeita a imagem que não abre, sem tentar reduzi-la", async () => {
  navegador.abre = false;
  const mensagem = await reduzirComErro(1000, 4000, 3000);

  expect(mensagem).toBe("Não foi possível abrir a imagem.");
  expect(navegador.areasTentadas).toEqual([]);
});
