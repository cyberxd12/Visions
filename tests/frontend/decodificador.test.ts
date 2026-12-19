import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type {
  CodigoLido,
  CodigoLocalizado,
  Ponto,
} from "../../frontend/src/camera/decodificador";

// Tipos mínimos do Node, porque `@types/node` não está instalado.
declare const process: {
  getBuiltinModule(nome: "node:fs"): {
    readFileSync(caminho: string): Uint8Array<ArrayBuffer>;
  };
  getBuiltinModule(nome: "node:url"): { fileURLToPath(url: string): string };
};

type CasoReferencia = { nome: string; esperado: CodigoLido[]; modulos: string[] };

const { readFileSync } = process.getBuiltinModule("node:fs");
const { fileURLToPath } = process.getBuiltinModule("node:url");

function lerArquivo(caminho: string) {
  return readFileSync(fileURLToPath(new URL(caminho, import.meta.url).href));
}

const bytesLeitor = lerArquivo(
  "../../frontend/node_modules/zxing-wasm/dist/reader/zxing_reader.wasm",
);

// O mesmo arquivo é conferido em `tests/core/test_codigos_referencia.py`, que explica como gerá-lo.
const casos: CasoReferencia[] = JSON.parse(
  new TextDecoder().decode(lerArquivo("../codigosReferencia.json")),
);

// Iguais às do teste do core, para que os dois leiam a mesma imagem.
const ESCALA = 4;
const MARGEM = 40;
const ALTURA_BARRAS = 50;

// Dois módulos, em pixels: a biblioteca não devolve a borda exata do desenho.
const TOLERANCIA_CANTOS = 2 * ESCALA;

/** Desenha os módulos ("1" é preto); uma única linha representa barras. */
function desenhar(modulos: string[]): ImageData {
  const linhas =
    modulos.length === 1 ? Array<string>(ALTURA_BARRAS).fill(modulos[0]) : modulos;
  const width = linhas[0].length * ESCALA + 2 * MARGEM;
  const height = linhas.length * ESCALA + 2 * MARGEM;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = MARGEM; y < height - MARGEM; y++) {
    for (let x = MARGEM; x < width - MARGEM; x++) {
      const linha = linhas[Math.floor((y - MARGEM) / ESCALA)];
      if (linha[Math.floor((x - MARGEM) / ESCALA)] === "1") {
        data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
      }
    }
  }
  // O jsdom não tem `ImageData`.
  return { data, width, height, colorSpace: "srgb" } as ImageData;
}

/** Desenha barras com 2 pixels por módulo e gira o quadro, como uma foto torta. */
function desenharInclinado(barras: string, altura: number, graus: number): ImageData {
  const ESCALA_INCLINADO = 2;
  const largura = barras.length * ESCALA_INCLINADO;
  const seno = Math.sin((graus * Math.PI) / 180);
  const cosseno = Math.cos((graus * Math.PI) / 180);
  const width = Math.ceil(largura * cosseno + altura * seno) + 2 * MARGEM;
  const height = Math.ceil(largura * seno + altura * cosseno) + 2 * MARGEM;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Posição do pixel no desenho original, girando em torno do centro.
      const dx = x + 0.5 - width / 2;
      const dy = y + 0.5 - height / 2;
      const coluna = Math.floor((dx * cosseno - dy * seno + largura / 2) / ESCALA_INCLINADO);
      const linha = dx * seno + dy * cosseno + altura / 2;
      if (linha >= 0 && linha < altura && barras[coluna] === "1") {
        data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
      }
    }
  }
  return { data, width, height, colorSpace: "srgb" } as ImageData;
}

/** Empilha dois quadros sobre um fundo branco. */
function empilhar(acima: ImageData, abaixo: ImageData): ImageData {
  const width = Math.max(acima.width, abaixo.width);
  const height = acima.height + abaixo.height;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  let topo = 0;
  for (const quadro of [acima, abaixo]) {
    for (let y = 0; y < quadro.height; y++) {
      const inicio = y * quadro.width * 4;
      data.set(
        quadro.data.subarray(inicio, inicio + quadro.width * 4),
        (topo + y) * width * 4,
      );
    }
    topo += quadro.height;
  }
  return { data, width, height, colorSpace: "srgb" } as ImageData;
}

function obterCaso(nome: string): CasoReferencia {
  const caso = casos.find((candidato) => candidato.nome === nome);
  if (!caso) throw new Error(`Caso de referência não encontrado: ${nome}`);
  return caso;
}

const qrCode = obterCaso("QR Code");
const ean13 = obterCaso("EAN-13");
const itfBoleto = obterCaso("ITF com 44 dígitos");
const itfRecusado = obterCaso("ITF com 8 dígitos, tamanho não aceito");

const buscar = vi.fn<typeof fetch>();
let decodificarQuadro: (quadro: ImageData) => Promise<CodigoLocalizado[]>;

/** Confere e retira só a posição; qualquer outro campo continua na comparação exata. */
function retirarCantos(codigos: CodigoLocalizado[]): CodigoLido[] {
  return codigos.map(({ cantos, ...codigo }) => {
    const ponto = { x: expect.any(Number), y: expect.any(Number) };
    expect(cantos).toEqual([ponto, ponto, ponto, ponto]);
    return codigo;
  });
}

/** Desenha o quadro de cabeça para baixo. */
function inverter(quadro: ImageData): ImageData {
  const pixels = new Uint32Array(quadro.data.slice().buffer).reverse();
  return { ...quadro, data: new Uint8ClampedArray(pixels.buffer) } as ImageData;
}

/** Cantos do desenho feito por `desenhar`, sem a margem, na ordem do contorno. */
function obterCantosDesenho({ width, height }: ImageData, topo = 0): Ponto[] {
  const [esquerda, direita] = [MARGEM, width - MARGEM];
  const [acima, abaixo] = [topo + MARGEM, topo + height - MARGEM];
  return [
    { x: esquerda, y: acima },
    { x: direita, y: acima },
    { x: direita, y: abaixo },
    { x: esquerda, y: abaixo },
  ];
}

/** Maior distância, em pixels e por eixo, entre cada canto e o esperado na mesma ordem. */
function medirDesvio(cantos: Ponto[], esperados: Ponto[]): number {
  return Math.max(
    ...cantos.flatMap(({ x, y }, indice) => [
      Math.abs(x - esperados[indice].x),
      Math.abs(y - esperados[indice].y),
    ]),
  );
}

/** Confere todos os pedidos, inclusive os que falharam. */
function conferirPedidosLocais() {
  expect(buscar).toHaveBeenCalled();
  for (const [pedido] of buscar.mock.calls) {
    const endereco = new URL(
      pedido instanceof Request ? pedido.url : pedido,
      window.location.href,
    );
    expect(endereco.origin).toBe(window.location.origin);
    expect(endereco.pathname).toMatch(/\/zxing_reader\.wasm$/);
  }
}

beforeEach(async () => {
  buscar.mockImplementation(
    async () =>
      new Response(bytesLeitor, { headers: { "Content-Type": "application/wasm" } }),
  );
  vi.stubGlobal("fetch", buscar);
  // O leitor carregado fica guardado no módulo; cada teste começa sem ele.
  vi.resetModules();
  ({ decodificarQuadro } = await import("../../frontend/src/camera/decodificador"));
});

afterEach(() => {
  buscar.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

test.each(casos)("lê como na API: $nome", async ({ modulos, esperado }) => {
  expect(retirarCantos(await decodificarQuadro(desenhar(modulos)))).toEqual(esperado);
});

test("lê dois códigos no mesmo quadro", async () => {
  const codigos = await decodificarQuadro(
    empilhar(desenhar(qrCode.modulos), desenhar(ean13.modulos)),
  );

  expect(codigos).toHaveLength(2);
  expect(retirarCantos(codigos)).toEqual(
    expect.arrayContaining([...qrCode.esperado, ...ean13.esperado]),
  );
});

test.each([
  { ordem: "QR Code acima", acima: qrCode, abaixo: ean13 },
  { ordem: "EAN-13 acima", acima: ean13, abaixo: qrCode },
])("cada posição fica sobre o próprio código: $ordem", async ({ acima, abaixo }) => {
  const quadroAcima = desenhar(acima.modulos);
  const quadroAbaixo = desenhar(abaixo.modulos);

  const codigos = await decodificarQuadro(empilhar(quadroAcima, quadroAbaixo));

  expect(codigos).toHaveLength(2);
  for (const [caso, cantosDesenho] of [
    [acima, obterCantosDesenho(quadroAcima)],
    [abaixo, obterCantosDesenho(quadroAbaixo, quadroAcima.height)],
  ] as const) {
    const codigo = codigos.find(({ texto }) => texto === caso.esperado[0].texto)!;
    expect(medirDesvio(codigo.cantos, cantosDesenho)).toBeLessThanOrEqual(TOLERANCIA_CANTOS);
  }
});

test("a ordem dos cantos acompanha o código de cabeça para baixo", async () => {
  const quadro = desenhar(qrCode.modulos);
  const [superiorEsquerdo, superiorDireito, inferiorDireito, inferiorEsquerdo] =
    obterCantosDesenho(quadro);

  const codigos = await decodificarQuadro(inverter(quadro));

  expect(retirarCantos(codigos)).toEqual(qrCode.esperado);
  expect(
    medirDesvio(codigos[0].cantos, [
      inferiorDireito,
      inferiorEsquerdo,
      superiorEsquerdo,
      superiorDireito,
    ]),
  ).toBeLessThanOrEqual(TOLERANCIA_CANTOS);
});

test("ITF recusado não afeta o outro código do quadro", async () => {
  const quadro = empilhar(desenhar(itfRecusado.modulos), desenhar(ean13.modulos));

  expect(retirarCantos(await decodificarQuadro(quadro))).toEqual(ean13.esperado);
});

// Sem o filtro, a biblioteca devolve pedaços do código nos dois quadros, inclusive de 14 dígitos.
test.each([
  { situacao: "só pedaços", altura: 80, graus: 12, esperado: [] },
  { situacao: "completo e pedaços", altura: 200, graus: 12, esperado: itfBoleto.esperado },
])("boleto inclinado não devolve pedaços: $situacao", async ({ altura, graus, esperado }) => {
  const quadro = desenharInclinado(itfBoleto.modulos[0], altura, graus);

  expect(retirarCantos(await decodificarQuadro(quadro))).toEqual(esperado);
});

test("pede o leitor uma só vez, ao próprio app, mesmo com chamadas simultâneas", async () => {
  const quadro = desenhar(qrCode.modulos);
  expect(buscar).not.toHaveBeenCalled();

  const simultaneas = await Promise.all([
    decodificarQuadro(quadro),
    decodificarQuadro(quadro),
    decodificarQuadro(quadro),
  ]);
  const seguinte = await decodificarQuadro(quadro);

  expect([...simultaneas, seguinte].map(retirarCantos)).toEqual(Array(4).fill(qrCode.esperado));
  expect(buscar).toHaveBeenCalledTimes(1);
  conferirPedidosLocais();
});

test("falha de carregamento rejeita, e a chamada seguinte funciona", async () => {
  // A biblioteca registra a falha no console.
  vi.spyOn(console, "error").mockImplementation(() => {});
  const quadro = desenhar(qrCode.modulos);
  const respostaNormal = buscar.getMockImplementation()!;
  buscar.mockRejectedValue(new TypeError("sem conexão"));

  const falhas = await Promise.allSettled([
    decodificarQuadro(quadro),
    decodificarQuadro(quadro),
  ]);

  expect(falhas.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  conferirPedidosLocais();

  buscar.mockClear();
  buscar.mockImplementation(respostaNormal);

  expect(retirarCantos(await decodificarQuadro(quadro))).toEqual(qrCode.esperado);
  expect(buscar).toHaveBeenCalledTimes(1);
  conferirPedidosLocais();
});
