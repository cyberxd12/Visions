import { expect, test } from "vitest";

import { removerRepetidos } from "../../frontend/src/codigos";

const QR = { texto: "7891234567895", formato: "qr_code", origem: "primeiro" } as const;
const EAN = { texto: "7891234567895", formato: "ean_13", origem: "outro formato" } as const;
const OUTRO = { texto: "outro texto", formato: "qr_code", origem: "outro texto" } as const;

test("mantém o primeiro de cada texto e formato, na ordem, sem alterar a lista recebida", () => {
  const codigos = [QR, OUTRO, { ...QR, origem: "repetido" }, EAN, { ...OUTRO }, { ...EAN }];
  const copia = [...codigos];

  const unicos = removerRepetidos(codigos);

  expect(unicos).toEqual([QR, OUTRO, EAN]);
  expect(codigos).toEqual(copia);
});

test("textos que só parecem iguais não são repetidos", () => {
  const codigos = ["abc", "ABC", "abc ", "a\u00E7", "ac\u0327"].map(
    (texto) => ({ texto, formato: "qr_code" }) as const,
  );

  expect(removerRepetidos(codigos)).toEqual(codigos);
});

test("lista vazia continua vazia", () => {
  expect(removerRepetidos([])).toEqual([]);
});
