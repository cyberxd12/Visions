import { render } from "@testing-library/react";
import { expect, test } from "vitest";

import { ContornoCodigos } from "../../frontend/src/camera/ContornoCodigos";
import type { CodigoLocalizado } from "../../frontend/src/camera/decodificador";

type Cantos = CodigoLocalizado["cantos"];

const RETO: Cantos = [
  { x: 10, y: 20 },
  { x: 110, y: 20 },
  { x: 110, y: 120 },
  { x: 10, y: 120 },
];
/** Inclinado, para que uma troca de cantos ou de eixos apareça. */
const INCLINADO: Cantos = [
  { x: 300.5, y: 40 },
  { x: 420, y: 95 },
  { x: 380, y: 210 },
  { x: 255, y: 160.25 },
];

function montar(posicoes: Cantos[], largura = 1920, altura = 1080) {
  const { container } = render(
    <ContornoCodigos largura={largura} altura={altura} posicoes={posicoes} />,
  );
  return { container, svg: container.querySelector("svg")! };
}

test("desenha um contorno por código, nas coordenadas do quadro", () => {
  const { svg } = montar([RETO, INCLINADO]);

  const grupos = [...svg.querySelectorAll("g")].map((grupo) =>
    [...grupo.children].map((traco) => [
      traco.tagName,
      traco.getAttribute("class"),
      traco.getAttribute("points"),
    ]),
  );
  // Em cada grupo, a borda escura vem antes, para ficar por baixo do traço claro.
  const contornar = (pontos: string) => [
    ["polygon", "contorno-borda", pontos],
    ["polygon", "contorno-traco", pontos],
  ];
  expect(grupos).toEqual([
    contornar("10,20 110,20 110,120 10,120"),
    contornar("300.5,40 420,95 380,210 255,160.25"),
  ]);
  expect(svg.querySelectorAll("polygon")).toHaveLength(4);
});

test.each([
  [1920, 1080],
  [480, 640],
])("a área do desenho é a do quadro de %i por %i", (largura, altura) => {
  const { svg } = montar([RETO], largura, altura);

  expect(svg).toHaveAttribute("viewBox", `0 0 ${largura} ${altura}`);
});

test("sem códigos, não desenha nada", () => {
  const { svg } = montar([]);

  expect(svg).toBeEmptyDOMElement();
});

test("fica fora da árvore de acessibilidade e da ordem de foco", () => {
  const { container, svg } = montar([RETO]);

  expect(container.children).toHaveLength(1);
  expect(container.firstElementChild).toBe(svg);
  expect(svg).toHaveAttribute("aria-hidden", "true");
  expect(svg).toHaveAttribute("focusable", "false");
  expect(svg.querySelector("[tabindex], a, title, text")).toBeNull();
});
