import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

import { App } from "../../frontend/src/App";

type NomeAba = "Câmera" | "Imagem";

const obterAba = (nome: NomeAba) => screen.getByRole("tab", { name: nome });

/** Localiza o painel pela aba, porque um painel oculto não tem nome acessível. */
function obterPainel(nome: NomeAba): HTMLElement {
  const painel = document.getElementById(obterAba(nome).getAttribute("aria-controls") ?? "");
  if (!painel) throw new Error(`A aba ${nome} não aponta para um painel existente`);
  return painel;
}

function esperarAbaAtiva(ativa: NomeAba) {
  const inativa = ativa === "Câmera" ? "Imagem" : "Câmera";

  expect(obterAba(ativa)).toHaveAttribute("aria-selected", "true");
  expect(obterAba(ativa)).toHaveAttribute("tabindex", "0");
  // Sem `hidden`, a busca por papel só encontra o painel visível.
  expect(screen.getAllByRole("tabpanel")).toEqual([obterPainel(ativa)]);
  expect(obterPainel(ativa)).not.toBeEmptyDOMElement();

  expect(obterAba(inativa)).toHaveAttribute("aria-selected", "false");
  expect(obterAba(inativa)).toHaveAttribute("tabindex", "-1");
  // O conteúdo precisa ser desmontado, e não só oculto, para que a câmera pare.
  expect(obterPainel(inativa)).toBeEmptyDOMElement();
}

test("exibe o nome do aplicativo", () => {
  render(<App />);

  expect(screen.getByRole("heading", { name: "Leitor QrCode" })).toBeInTheDocument();
});

test("começa com a aba Câmera selecionada", () => {
  render(<App />);

  const listaAbas = screen.getByRole("tablist", { name: "Forma de leitura" });
  expect(within(listaAbas).getAllByRole("tab")).toEqual([obterAba("Câmera"), obterAba("Imagem")]);
  esperarAbaAtiva("Câmera");
});

test.each(["Câmera", "Imagem"] as const)("a aba %s controla o painel nomeado por ela", async (nome) => {
  const usuario = userEvent.setup();
  render(<App />);
  await usuario.click(obterAba(nome));

  expect(screen.getByRole("tabpanel", { name: nome })).toBe(obterPainel(nome));
});

test("o clique troca a aba e desmonta o painel anterior", async () => {
  const usuario = userEvent.setup();
  render(<App />);

  await usuario.click(obterAba("Imagem"));
  esperarAbaAtiva("Imagem");

  await usuario.click(obterAba("Câmera"));
  esperarAbaAtiva("Câmera");
});

test.each([
  ["ArrowRight", "Câmera", "Imagem"],
  ["ArrowRight", "Imagem", "Câmera"],
  ["ArrowLeft", "Imagem", "Câmera"],
  ["ArrowLeft", "Câmera", "Imagem"],
  ["Home", "Imagem", "Câmera"],
  ["Home", "Câmera", "Câmera"],
  ["End", "Câmera", "Imagem"],
  ["End", "Imagem", "Imagem"],
] as const)("%s na aba %s leva foco e seleção para %s", async (tecla, origem, destino) => {
  const usuario = userEvent.setup();
  render(<App />);
  await usuario.click(obterAba(origem));

  await usuario.keyboard(`{${tecla}}`);

  expect(obterAba(destino)).toHaveFocus();
  esperarAbaAtiva(destino);
});

test.each(["Câmera", "Imagem"] as const)("Tab sai da aba %s para o painel dela", async (nome) => {
  const usuario = userEvent.setup();
  render(<App />);
  await usuario.click(obterAba(nome));

  await usuario.tab();

  // Aceita o foco no painel ou em um controle dentro dele.
  expect(obterPainel(nome)).toContainElement(document.activeElement as HTMLElement);
});

test.each(["altKey", "ctrlKey", "metaKey", "shiftKey"])(
  "seta com %s não troca a aba nem bloqueia o atalho do navegador",
  (modificador) => {
    render(<App />);
    const aba = obterAba("Câmera");
    aba.focus();

    // `fireEvent` devolve `false` quando o evento é cancelado com `preventDefault`.
    const naoCancelado = fireEvent.keyDown(aba, { key: "ArrowRight", [modificador]: true });

    expect(naoCancelado).toBe(true);
    expect(aba).toHaveFocus();
    esperarAbaAtiva("Câmera");
  },
);

test("informa na região de resultados que nada foi lido", () => {
  render(<App />);

  const resultados = screen.getByRole("region", { name: "Resultados" });
  expect(within(resultados).getByRole("status")).toHaveTextContent(/^Nenhum código lido ainda\.$/);
});
