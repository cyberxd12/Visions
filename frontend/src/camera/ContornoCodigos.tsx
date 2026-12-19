import type { CodigoLocalizado } from "./decodificador";

type Props = {
  /** Tamanho, em pixels, do quadro em que os códigos foram localizados. */
  largura: number;
  altura: number;
  /** Os quatro cantos de cada código, em pixels do quadro. */
  posicoes: CodigoLocalizado["cantos"][];
};

/** Contorna os códigos sobre o vídeo. É só visual: a contagem é informada em texto pela tela. */
export function ContornoCodigos({ largura, altura, posicoes }: Props) {
  return (
    // O `viewBox` faz o navegador converter os pixels do quadro para o tamanho do vídeo na tela.
    <svg
      className="contorno-codigos"
      viewBox={`0 0 ${largura} ${altura}`}
      aria-hidden="true"
      focusable="false"
    >
      {posicoes.map((cantos, indice) => {
        const pontos = cantos.map(({ x, y }) => `${x},${y}`).join(" ");
        return (
          // Traço claro sobre um escuro mais largo, para aparecer em qualquer fundo.
          <g key={indice}>
            <polygon className="contorno-borda" points={pontos} />
            <polygon className="contorno-traco" points={pontos} />
          </g>
        );
      })}
    </svg>
  );
}
