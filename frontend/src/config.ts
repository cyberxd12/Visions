/** Configuração central do frontend. Não coloque segredos aqui: tudo vai para o navegador. */

// Endereços relativos: o frontend e a API ficam no mesmo domínio.
export const ROTA_LEITURA_TEXTO = "/api/leituras/texto";
export const ROTA_LEITURA_IMAGEM = "/api/leituras/imagem";

// Os formatos, tipos e limites abaixo espelham `src/config/constants.py`: altere os dois juntos.

export const FORMATOS_CODIGO = [
  "qr_code",
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "itf",
  "code_128",
  "code_39",
] as const;

export type FormatoCodigo = (typeof FORMATOS_CODIGO)[number];

export const TIPOS_IMAGEM_ACEITOS = ["image/jpeg", "image/png", "image/webp"] as const;

export const LIMITE_BYTES_IMAGEM = 4 * 1024 * 1024;

export const LIMITE_PIXELS_IMAGEM = 64_000_000;

// A API conta caracteres Unicode; `.length` conta unidades UTF-16. Compare com `[...texto].length`.
export const LIMITE_CARACTERES_TEXTO = 7_089;

// Valor inicial, a ajustar em aparelhos reais.
export const INTERVALO_LEITURA_CAMERA_MS = 200;

// Preferência, não exigência: a câmera pode entregar outra resolução.
export const RESOLUCAO_DESEJADA_CAMERA = { largura: 1920, altura: 1080 } as const;
