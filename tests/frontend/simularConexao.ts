import { act } from "@testing-library/react";
import { vi } from "vitest";

/**
 * Muda só `navigator.onLine`, como quando o navegador ainda não disparou o evento.
 * Quem usa precisa chamar `vi.restoreAllMocks()` ao final do teste.
 */
export function definirConexao(conectado: boolean) {
  vi.spyOn(Navigator.prototype, "onLine", "get").mockReturnValue(conectado);
}

/** Derruba ou devolve a conexão, com o evento que o navegador dispara. */
export function mudarConexao(conectado: boolean) {
  definirConexao(conectado);
  act(() => void window.dispatchEvent(new Event(conectado ? "online" : "offline")));
}
