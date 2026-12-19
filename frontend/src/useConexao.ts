import { useSyncExternalStore } from "react";

function assinar(aoMudar: () => void) {
  window.addEventListener("online", aoMudar);
  window.addEventListener("offline", aoMudar);
  return () => {
    window.removeEventListener("online", aoMudar);
    window.removeEventListener("offline", aoMudar);
  };
}

/** Consulta no momento da chamada. `true` não garante internet: pode haver só a rede local. */
export const estaConectado = () => navigator.onLine;

/** Acompanha a conexão e renderiza de novo quando ela cai ou volta. */
export function useConexao(): boolean {
  return useSyncExternalStore(assinar, estaConectado);
}
