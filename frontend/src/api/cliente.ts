import type { CodigoLido } from "../camera/decodificador";
import {
  FORMATOS_CODIGO,
  ROTA_LEITURA_IMAGEM,
  ROTA_LEITURA_TEXTO,
  ROTA_LEITURA_TEXTOS,
  TEMPO_LIMITE_IMAGEM_MS,
  TEMPO_LIMITE_TEXTO_MS,
} from "../config";
import type { DadosContato, DadosWifi } from "../resultado/ListaCampos";
import type { DadosLink } from "../resultado/ResultadoLink";
import type { DadosBoleto, DadosPix } from "../resultado/ResultadoPagamento";

type DadosPorTipo = {
  texto: null;
  link: DadosLink;
  wifi: DadosWifi;
  contato: DadosContato;
  pix: DadosPix;
  boleto: DadosBoleto;
};

type TipoConteudo = keyof DadosPorTipo;

/** Código interpretado pela API, com os nomes do JSON; `tipo` define o formato de `dados`. */
export type Leitura = {
  [Tipo in TipoConteudo]: CodigoLido & { tipo: Tipo; dados: DadosPorTipo[Tipo] };
}[TipoConteudo];

// O `Record` obriga todo tipo novo a entrar na conferência da resposta.
const TIPO_TEM_DADOS: Record<TipoConteudo, boolean> = {
  texto: false,
  link: true,
  wifi: true,
  contato: true,
  pix: true,
  boleto: true,
};

export type MotivoErroApi =
  | "sem_conexao"
  | "tempo_esgotado"
  | "imagem_grande"
  | "tipo_nao_aceito"
  | "conteudo_invalido"
  | "muitas_tentativas"
  | "servidor";

const MENSAGENS: Record<MotivoErroApi, string> = {
  // O navegador não informa a causa: pode ser a internet, o servidor ou um envio recusado no meio.
  sem_conexao:
    "Não foi possível falar com o servidor. Confira sua conexão com a internet e tente novamente.",
  tempo_esgotado:
    "O servidor demorou demais para responder. Tente novamente, de preferência com uma conexão melhor.",
  imagem_grande: "A imagem é grande demais. Envie uma imagem menor.",
  tipo_nao_aceito: "Este tipo de arquivo não é aceito. Escolha uma imagem em outro formato.",
  conteudo_invalido:
    "Não foi possível ler o conteúdo enviado. Leia o código de novo ou use outra imagem.",
  muitas_tentativas: "Muitas tentativas em pouco tempo. Aguarde um pouco e tente novamente.",
  servidor: "O servidor não conseguiu concluir a leitura. Tente novamente em instantes.",
};

const MOTIVOS_POR_STATUS = new Map<number, MotivoErroApi>([
  [413, "imagem_grande"],
  [415, "tipo_nao_aceito"],
  [422, "conteudo_invalido"],
  [429, "muitas_tentativas"],
]);

// Só nestes casos a mensagem da API orienta melhor que a daqui.
const CODIGOS_COM_MENSAGEM_UTIL: Partial<Record<MotivoErroApi, string>> = {
  imagem_grande: "imagem_grande",
  tipo_nao_aceito: "tipo_nao_aceito",
  conteudo_invalido: "imagem_invalida",
};

/** Falha na chamada à API; a mensagem pode ser mostrada ao usuário e não traz conteúdo lido. */
export class ErroApi extends Error {
  readonly motivo: MotivoErroApi;

  constructor(motivo: MotivoErroApi, mensagem = MENSAGENS[motivo]) {
    super(mensagem);
    this.name = "ErroApi";
    this.motivo = motivo;
  }
}

/**
 * Interpreta um código lido pela câmera.
 *
 * Rejeita com `ErroApi` ou, se `sinal` for abortado, com o motivo do próprio sinal.
 */
export function enviarTexto(
  { texto, formato }: CodigoLido,
  sinal?: AbortSignal,
): Promise<Leitura[]> {
  return enviar(
    ROTA_LEITURA_TEXTO,
    JSON.stringify({ texto, formato }),
    "application/json",
    TEMPO_LIMITE_TEXTO_MS,
    sinal,
  );
}

/**
 * Interpreta, em um só envio, os códigos lidos pela câmera; devolve uma leitura por código, na
 * mesma ordem. A API recusa lista vazia e o envio inteiro se um dos códigos for inválido.
 *
 * Rejeita com `ErroApi` ou, se `sinal` for abortado, com o motivo do próprio sinal.
 */
export async function enviarTextos(
  codigos: CodigoLido[],
  sinal?: AbortSignal,
): Promise<Leitura[]> {
  const leituras = await enviar(
    ROTA_LEITURA_TEXTOS,
    // A API recusa campos a mais, como a posição do código no vídeo.
    JSON.stringify({ codigos: codigos.map(({ texto, formato }) => ({ texto, formato })) }),
    "application/json",
    TEMPO_LIMITE_TEXTO_MS,
    sinal,
  );
  // Sem uma leitura por código, não dá para saber a qual deles cada uma pertence.
  if (leituras.length !== codigos.length) throw new ErroApi("servidor");
  return leituras;
}

/**
 * Lê os códigos de uma imagem; sem nenhum código, devolve lista vazia.
 *
 * Espera uma imagem já validada e reduzida. Rejeita como `enviarTexto`.
 */
export function enviarImagem(imagem: Blob, sinal?: AbortSignal): Promise<Leitura[]> {
  return enviar(ROTA_LEITURA_IMAGEM, imagem, imagem.type, TEMPO_LIMITE_IMAGEM_MS, sinal);
}

async function enviar(
  rota: string,
  corpo: string | Blob,
  tipoCorpo: string,
  tempoLimite: number,
  sinal?: AbortSignal,
): Promise<Leitura[]> {
  sinal?.throwIfAborted();

  // `AbortSignal.any` juntaria os dois cancelamentos, mas falta no Safari anterior ao 17.4.
  const controle = new AbortController();
  const cancelar = () => controle.abort();
  const temporizador = setTimeout(cancelar, tempoLimite);
  sinal?.addEventListener("abort", cancelar);

  let resposta: Response | undefined;
  let textoResposta = "";
  try {
    resposta = await fetch(rota, {
      method: "POST",
      headers: { "Content-Type": tipoCorpo },
      body: corpo,
      cache: "no-store",
      // A API não redireciona; seguir um desvio poderia levar o conteúdo lido a outro endereço.
      redirect: "manual",
      signal: controle.signal,
    });
    textoResposta = await resposta.text();
  } catch {
    sinal?.throwIfAborted();
    // Um status de erro já explica a falha, mesmo que o corpo não chegue inteiro.
    if (!resposta || resposta.ok) {
      throw new ErroApi(controle.signal.aborted ? "tempo_esgotado" : "sem_conexao");
    }
  } finally {
    clearTimeout(temporizador);
    sinal?.removeEventListener("abort", cancelar);
  }
  // O cancelamento pode chegar junto com o fim da resposta.
  sinal?.throwIfAborted();

  const conteudo = analisarJson(textoResposta);
  if (!resposta.ok) throw criarErroResposta(resposta.status, conteudo);
  if (!ehRespostaLeituras(conteudo)) throw new ErroApi("servidor");
  return conteudo.leituras;
}

/** Devolve `undefined` se não for JSON; o erro original é descartado porque cita o texto. */
function analisarJson(texto: string): unknown {
  try {
    return JSON.parse(texto);
  } catch {
    return undefined;
  }
}

function criarErroResposta(status: number, conteudo: unknown): ErroApi {
  const motivo = MOTIVOS_POR_STATUS.get(status) ?? "servidor";
  const codigoUtil = CODIGOS_COM_MENSAGEM_UTIL[motivo];
  // Firewall e hospedagem respondem em outros formatos, que não devem aparecer na tela.
  if (
    !codigoUtil ||
    !ehObjeto(conteudo) ||
    conteudo.codigo !== codigoUtil ||
    typeof conteudo.mensagem !== "string" ||
    !conteudo.mensagem.trim()
  ) {
    return new ErroApi(motivo);
  }
  // A mensagem de imagem inválida só explica a causa, sem dizer o que fazer.
  const orientacao = motivo === "conteudo_invalido" ? " Escolha outra imagem." : "";
  return new ErroApi(motivo, conteudo.mensagem + orientacao);
}

function ehObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function ehRespostaLeituras(valor: unknown): valor is { leituras: Leitura[] } {
  return ehObjeto(valor) && Array.isArray(valor.leituras) && valor.leituras.every(ehLeitura);
}

/** Confere só a estrutura geral; os campos de `dados` ficam por conta do schema da API. */
function ehLeitura(valor: unknown): valor is Leitura {
  if (!ehObjeto(valor)) return false;
  const { texto, formato, tipo, dados } = valor;
  return (
    typeof texto === "string" &&
    FORMATOS_CODIGO.some((conhecido) => conhecido === formato) &&
    typeof tipo === "string" &&
    Object.hasOwn(TIPO_TEM_DADOS, tipo) &&
    (TIPO_TEM_DADOS[tipo as TipoConteudo] ? ehObjeto(dados) : dados === null)
  );
}
