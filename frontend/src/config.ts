/** Configuração central do frontend. Não coloque segredos aqui: tudo vai para o navegador. */

// Endereços relativos: o frontend e a API ficam no mesmo domínio.
export const ROTA_LEITURA_TEXTO = "/api/leituras/texto";
export const ROTA_LEITURA_TEXTOS = "/api/leituras/textos";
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

// Únicos tamanhos de ITF aceitos, em dígitos. O de caixa exige também o dígito verificador.
export const TAMANHO_ITF_CAIXA = 14;
export const TAMANHO_ITF_BOLETO = 44;

export const TIPOS_IMAGEM_ACEITOS = ["image/jpeg", "image/png", "image/webp"] as const;

export const LIMITE_BYTES_IMAGEM = 4 * 1024 * 1024;

export const LIMITE_PIXELS_IMAGEM = 64_000_000;

// A API conta caracteres Unicode; `.length` conta unidades UTF-16. Compare com `[...texto].length`.
export const LIMITE_CARACTERES_TEXTO = 7_089;

export const LIMITE_CODIGOS_ENVIO = 50;

// Valor inicial, a ajustar em aparelhos reais.
export const INTERVALO_LEITURA_CAMERA_MS = 200;

// A leitura conclui após este tempo sem código novo. Valor inicial, a ajustar em aparelhos reais.
export const ESPERA_SEM_CODIGO_NOVO_MS = 1_000;

// Em aparelhos lentos, a espera sozinha poderia terminar depois de um único quadro.
export const MINIMO_QUADROS_SEM_CODIGO_NOVO = 2;

// Contado do primeiro código confirmado; vale mesmo que ainda apareçam códigos novos.
export const TETO_LEITURA_MS = 5_000;

// Mais sujeitos a leituras falsas: só valem depois de aparecer em dois quadros.
export const FORMATOS_COM_CONFIRMACAO: readonly FormatoCodigo[] = ["itf", "code_39"];

// Preferência, não exigência: a câmera pode entregar outra resolução.
export const RESOLUCAO_DESEJADA_CAMERA = { largura: 1920, altura: 1080 } as const;

// Da maior para a menor; só depois da última a resolução é reduzida.
export const QUALIDADES_JPEG = [0.9, 0.8, 0.7] as const;

// Corte extra de área: os bytes caem um pouco menos que ela, e isto evita novas tentativas.
export const MARGEM_REDUCAO_AREA = 0.9;

// Maior área de canvas aceita por alguns navegadores, como o Safari do iPhone.
export const PIXELS_CANVAS_SEGURO = 16_777_216;

// Soma as trocas de qualidade e de tamanho; garante que a redução sempre termine.
export const LIMITE_TENTATIVAS_REDUCAO = 12;

// Envio e resposta completos. O texto é mínimo: a folga é para a API, que pode estar iniciando.
export const TEMPO_LIMITE_TEXTO_MS = 20_000;

// 4 MB levam cerca de 70 s a 0,5 Mbit/s; o resto é para a API iniciar e ler a imagem.
export const TEMPO_LIMITE_IMAGEM_MS = 90_000;
