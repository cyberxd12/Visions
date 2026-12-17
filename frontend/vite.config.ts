import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Usa 127.0.0.1 porque `localhost` pode resolver para IPv6, onde a API local não escuta.
const ENDERECO_API_LOCAL = "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Sem isto, os imports de dependências feitos em tests/frontend não são encontrados.
    dedupe: [
      "react",
      "react-dom",
      "vitest",
      "@testing-library/react",
      "@testing-library/user-event",
    ],
  },
  server: {
    proxy: {
      "/api": ENDERECO_API_LOCAL,
    },
    fs: {
      // Sem isto, o Vite recusa carregar os testes, que ficam fora de `frontend/`.
      allow: [".", "../tests/frontend"],
    },
  },
  test: {
    environment: "jsdom",
    dir: "../tests/frontend",
    setupFiles: "./preparacaoTestes.ts",
  },
});
