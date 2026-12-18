import { useRef, useState, type ReactNode } from "react";

import type { CodigoLido } from "../camera/decodificador";
import type { FormatoCodigo } from "../config";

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

// Nestas sequências, os caracteres invisíveis são legítimos: emojis com variação ou unidos por
// U+200D, teclas como "1️⃣" e bandeiras regionais, como a da Escócia.
const EMOJI =
  /\p{Extended_Pictographic}(?:[\uFE0E\uFE0F]|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:[\uFE0E\uFE0F]|\p{Emoji_Modifier})?)*(?:(?<=\u{1F3F4})\u{E0067}\u{E0062}[\u{E0061}-\u{E007A}]{3}\u{E007F})?|[0-9#*]\uFE0F\u20E3/u;

// Podem esconder ou reordenar partes do conteúdo: caracteres de controle, invisíveis, de direção e
// separadores especiais de linha. Tabulação e quebras de linha comuns ficam de fora.
const CARACTERE_OCULTO =
  /(?![\t\n]|\r\n)[\p{Cc}\p{Default_Ignorable_Code_Point}\u2028\u2029\uFFF9-\uFFFB]/u;

const EMOJI_OU_OCULTO = new RegExp(`${EMOJI.source}|(?<oculto>${CARACTERE_OCULTO.source})`, "gu");

/** Mantém o texto original no documento e põe cada caractere oculto em um elemento marcado pelo CSS. */
function marcarOcultos(texto: string) {
  const partes: ReactNode[] = [];
  let inicio = 0;
  for (const { index, groups } of texto.matchAll(EMOJI_OU_OCULTO)) {
    const oculto = groups?.oculto;
    if (!oculto) continue;

    const codigo = oculto.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
    partes.push(
      texto.slice(inicio, index),
      <bdi key={index} className="caractere-oculto" data-codigo={`U+${codigo}`}>
        {oculto}
      </bdi>,
    );
    inicio = index + oculto.length;
  }
  partes.push(texto.slice(inicio));
  return { partes, temOcultos: inicio > 0 };
}

export function CartaoResultado({ codigo: { texto, formato }, numero }: Props) {
  const [copia, setCopia] = useState<{ tentativa: number; copiou: boolean } | null>(null);
  const refTentativa = useRef(0);
  const { partes, temOcultos } = marcarOcultos(texto);

  async function copiar() {
    const tentativa = ++refTentativa.current;
    setCopia(null);
    let copiou = true;
    try {
      // Fora de HTTPS, `clipboard` não existe, e o acesso também cai no `catch`.
      await navigator.clipboard.writeText(texto);
    } catch {
      copiou = false;
    }
    // Só vale o resultado do último clique.
    if (tentativa === refTentativa.current) setCopia({ tentativa, copiou });
  }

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
      {temOcultos && (
        <p>As marcas “U+” com borda indicam caracteres invisíveis, que também são copiados.</p>
      )}

      <div className="acoes">
        <button
          type="button"
          className="botao"
          aria-label={`Copiar código ${numero}`}
          onClick={() => void copiar()}
        >
          Copiar
        </button>
      </div>

      {/* Sem `role="status"`, reservado à contagem. A chave faz um aviso repetido ser anunciado. */}
      <div aria-live="polite">
        {copia && (
          <p key={copia.tentativa} className="aviso">
            {copia.copiou
              ? "Conteúdo copiado."
              : "Não foi possível copiar. Selecione o texto acima e copie."}
          </p>
        )}
      </div>
    </article>
  );
}
