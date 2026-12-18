import type { ReactNode } from "react";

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
export function marcarOcultos(texto: string) {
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

/** Explica as marcas de `marcarOcultos`; mostrar quando houver `temOcultos`. */
export function ExplicacaoOcultos() {
  return <p>As marcas “U+” com borda indicam caracteres invisíveis, que também são copiados.</p>;
}
