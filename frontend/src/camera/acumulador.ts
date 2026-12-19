import { removerRepetidos } from "../codigos";
import {
  FORMATOS_COM_CONFIRMACAO,
  LIMITE_CARACTERES_TEXTO,
  LIMITE_CODIGOS_ENVIO,
} from "../config";
import type { CodigoLido } from "./decodificador";

export type ResultadoQuadro<T extends CodigoLido> = {
  /** Todos os confirmados até agora, na ordem da confirmação; a lista só é trocada ao mudar. */
  confirmados: CodigoLido[];
  /** Os códigos deste quadro que estão confirmados, como foram recebidos. */
  visiveis: T[];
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

  function adicionarQuadro<T extends CodigoLido>(codigos: T[]): ResultadoQuadro<T> {
    const doQuadro = removerRepetidos(codigos).filter(ehAceitoPelaApi);

    for (const codigo of doQuadro) {
      if (confirmados.length >= LIMITE_CODIGOS_ENVIO) break;
      if (contem(confirmados, codigo)) continue;

      const { texto, formato } = codigo;
      if (FORMATOS_COM_CONFIRMACAO.includes(formato) && !contem(pendentes, codigo)) {
        pendentes.push({ texto, formato });
      } else {
        confirmados = [...confirmados, { texto, formato }];
      }
    }

    return {
      confirmados,
      visiveis: doQuadro.filter((codigo) => contem(confirmados, codigo)),
    };
  }

  return { adicionarQuadro };
}
