import { removerRepetidos } from "../codigos";
import {
  ESPERA_SEM_CODIGO_NOVO_MS,
  FORMATOS_COM_CONFIRMACAO,
  LIMITE_CARACTERES_TEXTO,
  LIMITE_CODIGOS_ENVIO,
  MINIMO_QUADROS_SEM_CODIGO_NOVO,
  TETO_LEITURA_MS,
} from "../config";
import type { CodigoLido } from "./decodificador";

export type ResultadoQuadro<T extends CodigoLido> = {
  /** Todos os confirmados até agora, na ordem da confirmação; a lista só é trocada ao mudar. */
  confirmados: CodigoLido[];
  /** Os códigos deste quadro que estão confirmados, como foram recebidos. */
  visiveis: T[];
  /** Indica que a leitura deve terminar com os confirmados atuais. */
  deveConcluir: boolean;
};

/** Um único código inválido faria a API recusar o envio inteiro. */
function ehAceitoPelaApi({ texto }: CodigoLido): boolean {
  return texto !== "" && [...texto].length <= LIMITE_CARACTERES_TEXTO;
}

/** Espera uma lista sem repetidos. */
function contem(lista: CodigoLido[], codigo: CodigoLido): boolean {
  return removerRepetidos([...lista, codigo]).length === lista.length;
}

/** Reúne os códigos de vários quadros. Cada leitura precisa de um acumulador novo. */
export function criarAcumulador() {
  let confirmados: CodigoLido[] = [];
  // Vistos em um só quadro, de formatos que exigem dois.
  const pendentes: CodigoLido[] = [];
  let instantePrimeiroConfirmado: number | undefined;
  let instanteUltimoNovo = 0;
  let quadrosSemNovo = 0;

  function deveConcluir(instante: number): boolean {
    if (instantePrimeiroConfirmado === undefined) return false;
    return (
      confirmados.length >= LIMITE_CODIGOS_ENVIO ||
      instante - instantePrimeiroConfirmado >= TETO_LEITURA_MS ||
      (quadrosSemNovo >= MINIMO_QUADROS_SEM_CODIGO_NOVO &&
        instante - instanteUltimoNovo >= ESPERA_SEM_CODIGO_NOVO_MS)
    );
  }

  /**
   * Recebe os códigos de um quadro analisado, ou lista vazia se não havia nenhum.
   * `instante` fica em milissegundos e nunca pode voltar, como em `performance.now()`.
   */
  function adicionarQuadro<T extends CodigoLido>(
    codigos: T[],
    instante: number,
  ): ResultadoQuadro<T> {
    const doQuadro = removerRepetidos(codigos).filter(ehAceitoPelaApi);

    quadrosSemNovo++;

    for (const codigo of doQuadro) {
      if (confirmados.length >= LIMITE_CODIGOS_ENVIO) break;
      if (contem(confirmados, codigo)) continue;

      // Chega aqui só ao entrar nos pendentes ou ao ser confirmado: cada um reinicia a espera.
      quadrosSemNovo = 0;
      instanteUltimoNovo = instante;

      const { texto, formato } = codigo;
      if (FORMATOS_COM_CONFIRMACAO.includes(formato) && !contem(pendentes, codigo)) {
        pendentes.push({ texto, formato });
      } else {
        confirmados = [...confirmados, { texto, formato }];
        instantePrimeiroConfirmado ??= instante;
      }
    }

    return {
      confirmados,
      visiveis: doQuadro.filter((codigo) => contem(confirmados, codigo)),
      deveConcluir: deveConcluir(instante),
    };
  }

  return { adicionarQuadro };
}
