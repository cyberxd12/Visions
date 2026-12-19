import {
  prepareZXingModule,
  purgeZXingModule,
  readBarcodes,
  type BarcodeSymbology,
  type ReaderOptions,
  type ReadOutputBarcodeFormat,
  type ReadResult,
} from "zxing-wasm/reader";
import enderecoLeitor from "zxing-wasm/reader/zxing_reader.wasm?url";

import { TAMANHO_ITF_BOLETO, TAMANHO_ITF_CAIXA, type FormatoCodigo } from "../config";

export type CodigoLido = { texto: string; formato: FormatoCodigo };

/** Ponto em pixels do quadro, a partir do canto superior esquerdo. */
export type Ponto = { x: number; y: number };

/** Código com a posição no quadro, que só serve à tela e não vai para a API. */
export type CodigoLocalizado = CodigoLido & {
  /** Na ordem do contorno, começando pelo canto superior esquerdo do próprio código. */
  cantos: [Ponto, Ponto, Ponto, Ponto];
};

// As chaves também definem os formatos pedidos na leitura.
const FORMATOS_ZXING = {
  QRCode: "qr_code",
  EAN13: "ean_13",
  EAN8: "ean_8",
  UPCA: "upc_a",
  UPCE: "upc_e",
  ITF: "itf",
  Code128: "code_128",
  Code39: "code_39",
} as const satisfies Partial<Record<ReadOutputBarcodeFormat, FormatoCodigo>>;

const OPCOES_LEITURA: ReaderOptions = {
  formats: Object.keys(FORMATOS_ZXING) as (keyof typeof FORMATOS_ZXING)[],
  // O modo padrão troca caracteres de controle por marcas como "<LF>".
  textMode: "Plain",
  // O resto fica no padrão: sem `tryHarder`, por exemplo, a leitura é mais rápida, mas falha bem mais.
};

let carregamento: Promise<unknown> | undefined;

function carregarLeitor() {
  carregamento ??= prepareZXingModule({
    // Sem `locateFile`, a biblioteca baixa o arquivo de uma CDN.
    overrides: { locateFile: () => enderecoLeitor },
    fireImmediately: true,
  }).catch((falha: unknown) => {
    // A biblioteca guarda a falha; sem a limpeza, as próximas tentativas a repetiriam.
    purgeZXingModule();
    carregamento = undefined;
    throw falha;
  });
  return carregamento;
}

/** Converte como `_converter_codigo`, em `src/core/decodificador.py`: altere os dois juntos. */
function converterCodigo({ format, symbology, text, extra }: ReadResult): CodigoLido {
  const formatos: Partial<Record<ReadOutputBarcodeFormat | BarcodeSymbology, FormatoCodigo>> =
    FORMATOS_ZXING;
  // Variantes, como Micro QR Code, só são reconhecidas pela família.
  const formato = (formatos[format] ?? formatos[symbology])!;

  // O texto do UPC-E vem expandido para 13 dígitos.
  if (formato === "upc_e") return { texto: JSON.parse(extra).UPCE, formato };

  // UPC-A é um EAN-13 iniciado por 0, e a biblioteca o devolve assim.
  if ((formato === "ean_13" || formato === "upc_a") && text.startsWith("0")) {
    return { texto: text.slice(1), formato: "upc_a" };
  }

  return { texto: text, formato };
}

function localizarCodigo(resultado: ReadResult): CodigoLocalizado {
  const { topLeft, topRight, bottomRight, bottomLeft } = resultado.position;
  return {
    ...converterCodigo(resultado),
    cantos: [topLeft, topRight, bottomRight, bottomLeft],
  };
}

/** Confere o último dígito pelo cálculo GS1, com pesos 3 e 1 alternados a partir do primeiro. */
function temDigitoVerificadorValido(texto: string): boolean {
  // O último dígito fica com peso 1, e por isso a soma completa é múltipla de 10.
  const soma = [...texto].reduce(
    (total, digito, posicao) => total + Number(digito) * (posicao % 2 === 0 ? 3 : 1),
    0,
  );
  return soma % 10 === 0;
}

/**
 * Confere o tamanho do ITF e, no de caixa, o dígito verificador; os outros formatos são sempre
 * aceitos. Segue a mesma regra de `src/core/decodificador.py`: altere os dois juntos.
 */
function ehCodigoAceito({ texto, formato }: CodigoLido): boolean {
  if (formato !== "itf") return true;

  // Um ITF inclinado pode ser lido em pedaços que parecem códigos inteiros, inclusive de 14 dígitos.
  if (texto.length === TAMANHO_ITF_CAIXA) return temDigitoVerificadorValido(texto);
  return texto.length === TAMANHO_ITF_BOLETO;
}

/**
 * Lê os códigos do quadro, com a posição, sem os ITF que parecem pedaços de outro código.
 * Se não restar nenhum, devolve lista vazia. Rejeita se o leitor não carregar.
 */
export async function decodificarQuadro(quadro: ImageData): Promise<CodigoLocalizado[]> {
  await carregarLeitor();
  const codigos = await readBarcodes(quadro, OPCOES_LEITURA);
  return codigos.map(localizarCodigo).filter(ehCodigoAceito);
}
