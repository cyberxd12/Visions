import type { CodigoLido } from "../camera/decodificador";
import type { FormatoCodigo } from "../config";
import { BotaoCopiar } from "./BotaoCopiar";
import { ExplicacaoOcultos, marcarOcultos } from "./TextoLido";

type Props = {
  codigo: CodigoLido;
  /** Posição na lista, a partir de 1; distingue os cartões para leitores de tela. */
  numero: number;
};

const NOMES_FORMATOS: Record<FormatoCodigo, string> = {
  qr_code: "QR Code",
  ean_13: "EAN-13",
  ean_8: "EAN-8",
  upc_a: "UPC-A",
  upc_e: "UPC-E",
  itf: "ITF",
  code_128: "Code 128",
  code_39: "Code 39",
};

export function CartaoResultado({ codigo: { texto, formato }, numero }: Props) {
  const { partes, temOcultos } = marcarOcultos(texto);

  return (
    <article className="resultado" aria-labelledby={`titulo-codigo-${numero}`}>
      <h3 id={`titulo-codigo-${numero}`}>
        Código {numero}: {NOMES_FORMATOS[formato]}
      </h3>

      {/* Recebe foco para que um texto longo possa ser rolado pelo teclado. */}
      <div
        className="conteudo-lido"
        role="group"
        aria-label={`Conteúdo do código ${numero}`}
        tabIndex={0}
      >
        <bdi>{partes}</bdi>
      </div>
      {temOcultos && <ExplicacaoOcultos />}

      <BotaoCopiar
        texto={texto}
        rotulo="Copiar"
        nomeAcessivel={`Copiar código ${numero}`}
        avisoSucesso="Conteúdo copiado."
      />
    </article>
  );
}
