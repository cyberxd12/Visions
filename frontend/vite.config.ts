import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

// Usa 127.0.0.1 porque `localhost` pode resolver para IPv6, onde a API local não escuta.
const ENDERECO_API_LOCAL = "http://127.0.0.1:8000";

// Igual a `--cor-fundo` do tema claro, em src/estilos.css, e ao `theme-color` do index.html.
const COR_FUNDO_CLARO = "#f4f6f8";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // A versão nova espera todas as janelas do app fecharem; a página nunca recarrega sozinha.
      registerType: "prompt",
      // Arquivo externo, porque a CSP `script-src 'self'` bloqueia script embutido.
      injectRegister: "script-defer",
      manifest: {
        id: "/",
        start_url: "/",
        scope: "/",
        name: "Leitor QrCode",
        short_name: "Leitor QR",
        description: "Leia QR Codes e códigos de barras pela câmera ou por imagem.",
        lang: "pt-BR",
        display: "standalone",
        theme_color: COR_FUNDO_CLARO,
        background_color: COR_FUNDO_CLARO,
        icons: [
          { src: "/icone-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          {
            src: "/icone-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      // Os ícones já entram por `globPatterns`.
      includeManifestIcons: false,
      workbox: {
        // Só arquivos do app, sem `runtimeCaching`: as respostas de /api nunca vão para o cache.
        globPatterns: ["**/*.{html,js,css,wasm,png,svg}"],
        navigateFallback: "index.html",
        navigateFallbackDenylist: [/^\/api(?:[/?]|$)/],
        cleanupOutdatedCaches: true,
        // Na primeira visita, o WebAssembly só é pedido ao ligar a câmera; assumir a página já
        // aberta permite entregá-lo do cache mesmo se a conexão cair antes disso.
        clientsClaim: true,
      },
    }),
  ],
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
