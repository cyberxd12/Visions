import {
  LIMITE_BYTES_IMAGEM,
  LIMITE_PIXELS_IMAGEM,
  LIMITE_TENTATIVAS_REDUCAO,
  MARGEM_REDUCAO_AREA,
  PIXELS_CANVAS_SEGURO,
  QUALIDADES_JPEG,
} from "../config";

/**
 * Devolve a própria imagem se ela estiver nos limites da API, ou um JPEG reduzido.
 *
 * Rejeita se a imagem não abrir ou não puder ser reduzida. Não valida o tipo do arquivo.
 */
export async function reduzirImagem(imagem: Blob): Promise<Blob> {
  const url = URL.createObjectURL(imagem);
  const elemento = new Image();
  const canvas = document.createElement("canvas");

  try {
    // Carregar o elemento informa as dimensões sem exigir a decodificação dos pixels.
    await carregar(elemento, url);
    const pixels = elemento.naturalWidth * elemento.naturalHeight;
    if (imagem.size <= LIMITE_BYTES_IMAGEM && pixels <= LIMITE_PIXELS_IMAGEM) return imagem;

    return await gerarReduzida(elemento, canvas, Math.min(pixels, LIMITE_PIXELS_IMAGEM));
  } finally {
    // O Safari limita a memória total dos canvas e demora a liberá-la.
    canvas.width = 0;
    elemento.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}

function carregar(elemento: HTMLImageElement, url: string) {
  return new Promise<void>((resolver, rejeitar) => {
    elemento.onload = () => resolver();
    elemento.onerror = () => rejeitar(new Error("Não foi possível abrir a imagem."));
    elemento.src = url;
  });
}

async function gerarReduzida(
  elemento: HTMLImageElement,
  canvas: HTMLCanvasElement,
  areaInicial: number,
): Promise<Blob> {
  let area = areaInicial;
  let indiceQualidade = 0;
  let desenhada = false;

  for (let tentativa = 0; tentativa < LIMITE_TENTATIVAS_REDUCAO; tentativa++) {
    desenhada ||= desenhar(elemento, canvas, area);
    const jpeg = desenhada ? await gerarJpeg(canvas, QUALIDADES_JPEG[indiceQualidade]) : null;
    if (jpeg && jpeg.size <= LIMITE_BYTES_IMAGEM) return jpeg;

    if (jpeg && indiceQualidade < QUALIDADES_JPEG.length - 1) {
      indiceQualidade++;
      continue;
    }

    if (jpeg) {
      area *= (LIMITE_BYTES_IMAGEM / jpeg.size) * MARGEM_REDUCAO_AREA;
    } else {
      // O navegador não aceitou um canvas deste tamanho.
      area = area > PIXELS_CANVAS_SEGURO ? PIXELS_CANVAS_SEGURO : area / 2;
    }
    desenhada = false;
  }
  throw new Error("Não foi possível reduzir a imagem.");
}

/** Desenha com cerca de `area` pixels; devolve `false` se o canvas não aceitar o tamanho. */
function desenhar(elemento: HTMLImageElement, canvas: HTMLCanvasElement, area: number): boolean {
  const { naturalWidth: largura, naturalHeight: altura } = elemento;
  const escala = Math.min(1, Math.sqrt(area / (largura * altura)));
  canvas.width = Math.max(1, Math.floor(largura * escala));
  canvas.height = Math.max(1, Math.floor(altura * escala));

  try {
    const contexto = canvas.getContext("2d", { willReadFrequently: true });
    if (!contexto) return false;

    // JPEG não tem transparência; sem o fundo, ela viraria preto.
    contexto.fillStyle = "white";
    contexto.fillRect(0, 0, canvas.width, canvas.height);
    // Um canvas grande demais pode ignorar os desenhos sem gerar erro.
    if (contexto.getImageData(0, 0, 1, 1).data[3] === 0) return false;

    // `drawImage` já aplica a orientação EXIF, e o JPEG gerado sai sem ela.
    contexto.imageSmoothingQuality = "high";
    contexto.drawImage(elemento, 0, 0, canvas.width, canvas.height);
    return true;
  } catch {
    return false;
  }
}

function gerarJpeg(canvas: HTMLCanvasElement, qualidade: number) {
  return new Promise<Blob | null>((resolver) => canvas.toBlob(resolver, "image/jpeg", qualidade));
}
