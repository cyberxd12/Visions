import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { estaConectado, useConexao } from "../../frontend/src/useConexao";
import { definirConexao, mudarConexao } from "./simularConexao";

beforeEach(() => {
  // Sem `globals` no Vitest, a Testing Library não ativa os avisos de `act`.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test.each([true, false])("começa com a conexão do momento (%s)", (conectado) => {
  definirConexao(conectado);

  expect(renderHook(useConexao).result.current).toBe(conectado);
});

test("acompanha cada queda e cada volta", () => {
  const { result } = renderHook(useConexao);

  for (const conectado of [false, true, false, true]) {
    mudarConexao(conectado);
    expect(result.current).toBe(conectado);
  }
});

test("`estaConectado` vale no momento da chamada, sem esperar o evento", () => {
  for (const conectado of [false, true]) {
    definirConexao(conectado);
    expect(estaConectado()).toBe(conectado);
  }
});

test("ouve os dois eventos e remove os mesmos ouvintes ao desmontar", () => {
  const ouvintes = new Set<string>();
  const funcoes = new Map<unknown, number>();
  const identificar = (tipo: string, funcao: unknown) => {
    if (!funcoes.has(funcao)) funcoes.set(funcao, funcoes.size);
    return `${tipo}-${funcoes.get(funcao)}`;
  };
  const daConexao = (tipo: string) => tipo === "online" || tipo === "offline";
  const adicionar = window.addEventListener.bind(window);
  const remover = window.removeEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation(
    (tipo: string, funcao: EventListenerOrEventListenerObject, opcoes?: unknown) => {
      if (daConexao(tipo)) ouvintes.add(identificar(tipo, funcao));
      adicionar(tipo, funcao, opcoes as AddEventListenerOptions);
    },
  );
  vi.spyOn(window, "removeEventListener").mockImplementation(
    (tipo: string, funcao: EventListenerOrEventListenerObject, opcoes?: unknown) => {
      if (daConexao(tipo)) ouvintes.delete(identificar(tipo, funcao));
      remover(tipo, funcao, opcoes as EventListenerOptions);
    },
  );

  const { rerender, unmount } = renderHook(useConexao);
  rerender();
  expect([...ouvintes].map((ouvinte) => ouvinte.split("-")[0]).sort()).toEqual(["offline", "online"]);

  unmount();
  expect([...ouvintes]).toEqual([]);
});
