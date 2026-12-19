import type { CodigoLido } from "./camera/decodificador";

/**
 * Mantém só o primeiro de cada código com o mesmo texto e formato.
 * Em imagens difíceis, o leitor pode devolver o mesmo código mais de uma vez.
 */
export function removerRepetidos<T extends CodigoLido>(codigos: T[]): T[] {
  return codigos.filter(
    ({ texto, formato }, indice) =>
      codigos.findIndex((outro) => outro.texto === texto && outro.formato === formato) === indice,
  );
}
