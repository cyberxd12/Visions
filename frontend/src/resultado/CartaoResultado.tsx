import type { Leitura } from "../api/cliente";
import type { CodigoLido } from "../camera/decodificador";
import type { FormatoCodigo } from "../config";
import { BotaoCopiar } from "./BotaoCopiar";
import { ResultadoContato, ResultadoWifi } from "./ListaCampos";
import { ResultadoLink } from "./ResultadoLink";
import { ResultadoBoleto, ResultadoPix } from "./ResultadoPagamento";
import { ExplicacaoOcultos, marcarOcultos } from "./TextoLido";

/** Andamento da interpretação do código pela API. */
export type Interpretacao =
  | { estado: "interpretando" }
  | { estado: "concluida"; leitura: Leitura }
  | { estado: "falha"; mensagem: string };

type Props = {
  codigo: CodigoLido;
  /** Posição na lista, a partir de 1; distingue os cartões para leitores de tela. */
  numero: number;
  /** Sem ela, o cartão mostra só o conteúdo lido. */
  interpretacao?: Interpretacao;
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

/** Componente do tipo interpretado, ou `null` para texto simples. */
function renderizarInterpretado(leitura: Leitura, numero: number) {
  switch (leitura.tipo) {
    case "texto":
      return null;
    case "link":
      return <ResultadoLink dados={leitura.dados} />;
    case "wifi":
      return <ResultadoWifi dados={leitura.dados} numero={numero} />;
    case "contato":
      return <ResultadoContato dados={leitura.dados} />;
    case "pix":
      return <ResultadoPix dados={leitura.dados} />;
    case "boleto":
      return <ResultadoBoleto dados={leitura.dados} numero={numero} />;
    default: {
      // Um tipo novo sem componente quebra a checagem de tipos aqui.
      const naoTratado: never = leitura;
      return naoTratado;
    }
  }
}

export function CartaoResultado({ codigo: { texto, formato }, numero, interpretacao }: Props) {
  const { partes, temOcultos } = marcarOcultos(texto);
  const interpretado =
    interpretacao?.estado === "concluida"
      ? renderizarInterpretado(interpretacao.leitura, numero)
      : null;

  // Sempre o texto lido, da câmera ou da imagem, e não a interpretação dele.
  const conteudoOriginal = (
    <>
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
    </>
  );

  return (
    <article className="resultado" aria-labelledby={`titulo-codigo-${numero}`}>
      <h3 id={`titulo-codigo-${numero}`}>
        Código {numero}: {NOMES_FORMATOS[formato]}
      </h3>

      {interpretado}
      {interpretado ? (
        // Recolhido para não repetir na tela o endereço ou os campos já mostrados acima.
        <details className="conteudo-original">
          <summary>Conteúdo original</summary>
          <div className="detalhes-resultado">{conteudoOriginal}</div>
        </details>
      ) : (
        conteudoOriginal
      )}

      {/* Sempre nesta posição: recriado quando a interpretação chega, perderia o foco e o aviso. */}
      <BotaoCopiar
        texto={texto}
        rotulo={interpretado ? "Copiar conteúdo original" : "Copiar"}
        nomeAcessivel={
          interpretado
            ? `Copiar conteúdo original do código ${numero}`
            : `Copiar código ${numero}`
        }
        avisoSucesso="Conteúdo copiado."
        avisoFalha={
          interpretado
            ? "Não foi possível copiar. Abra “Conteúdo original”, selecione o texto e copie."
            : undefined
        }
      />

      {/* Fora do `role="status"`: só a contagem de códigos é anunciada. */}
      {interpretacao?.estado === "interpretando" && <p>Interpretando o conteúdo…</p>}
      {interpretacao?.estado === "falha" && (
        <p className="aviso">Não foi possível interpretar o conteúdo. {interpretacao.mensagem}</p>
      )}
    </article>
  );
}
