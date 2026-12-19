import { expect, test } from "vitest";

import * as config from "../../frontend/src/config";

// Tipos mínimos do Node, porque `@types/node` não está instalado.
declare const process: {
  getBuiltinModule(nome: "node:fs"): {
    readFileSync(caminho: string, codificacao: "utf-8"): string;
  };
  getBuiltinModule(nome: "node:url"): { fileURLToPath(url: string): string };
};

// Não use `?raw`: com o cache do Vitest, o Vite recusa o arquivo Python depois que ele muda.
function lerArquivo(caminho: string): string {
  const { readFileSync } = process.getBuiltinModule("node:fs");
  const { fileURLToPath } = process.getBuiltinModule("node:url");
  return readFileSync(fileURLToPath(new URL(caminho, import.meta.url).href), "utf-8");
}

const constantesPython = lerArquivo("../../src/config/constants.py");
const rotasPython = lerArquivo("../../src/api/rotas/leituras.py");

/** Devolve o trecho capturado ou falha, para que uma extração vazia nunca passe. */
function extrair(codigo: string, padrao: RegExp, descricao: string): string {
  const trecho = codigo.match(padrao)?.[1];
  if (!trecho) throw new Error(`Não encontrado no código Python: ${descricao}`);
  return trecho;
}

function extrairEnum(nome: string): string[] {
  // O corpo da classe vai até a primeira linha sem recuo.
  const corpo = extrair(
    constantesPython,
    new RegExp(`^class ${nome}\\(StrEnum\\):((?:\\r?\\n(?: {4}.*)?)+)`, "m"),
    `enum ${nome}`,
  );
  const membros = [...corpo.matchAll(/^ {4}([A-Z]\w*) *= *(.+)$/gm)];
  if (membros.length === 0) throw new Error(`Enum ${nome} sem valores`);
  return membros.map(([, membro, valor]) =>
    extrair(valor, /^"([^"]+)"/, `texto de ${nome}.${membro}`),
  );
}

/** Aceita um número inteiro ou uma multiplicação de inteiros, como `4 * 1024 * 1024`. */
function extrairNumero(nome: string): number {
  const expressao = extrair(
    constantesPython,
    new RegExp(`^${nome} *= *(\\d[\\d_]*(?: *\\* *\\d[\\d_]*)*) *(?:#.*)?$`, "m"),
    `constante numérica ${nome}`,
  );
  return expressao
    .split("*")
    .reduce((produto, fator) => produto * Number(fator.replaceAll("_", "")), 1);
}

function extrairRota(funcao: string): string {
  const prefixo = extrair(
    rotasPython,
    /^roteador = APIRouter\([^)]*?prefix="([^"]+)"/m,
    "prefixo das rotas",
  );
  // `[^@]*` impede que o caminho de outra rota seja associado à função.
  const caminho = extrair(
    rotasPython,
    new RegExp(`^@roteador\\.post\\(\\s*"([^"]+)"[^@]*^(?:async )?def ${funcao}\\(`, "m"),
    `rota da função ${funcao}`,
  );
  return prefixo + caminho;
}

test.each([
  ["FORMATOS_CODIGO", config.FORMATOS_CODIGO, "FormatoCodigo"],
  ["TIPOS_IMAGEM_ACEITOS", config.TIPOS_IMAGEM_ACEITOS, "TipoImagem"],
])("%s tem os mesmos valores da API", (_nome, valores, nomeEnum) => {
  expect([...valores].sort()).toEqual(extrairEnum(nomeEnum).sort());
});

test.each([
  "LIMITE_BYTES_IMAGEM",
  "LIMITE_PIXELS_IMAGEM",
  "LIMITE_CARACTERES_TEXTO",
  "LIMITE_CODIGOS_ENVIO",
  "TAMANHO_ITF_CAIXA",
  "TAMANHO_ITF_BOLETO",
] as const)("%s é igual ao da API", (nome) => {
  expect(config[nome]).toBe(extrairNumero(nome));
});

test.each([
  ["ROTA_LEITURA_TEXTOS", config.ROTA_LEITURA_TEXTOS, "ler_textos"],
  ["ROTA_LEITURA_IMAGEM", config.ROTA_LEITURA_IMAGEM, "ler_imagem"],
])("%s é igual à rota da API", (_nome, rota, funcao) => {
  expect(rota).toBe(extrairRota(funcao));
});

test("o tempo limite da imagem comporta o maior envio em conexão lenta", () => {
  const BITS_POR_SEGUNDO = 500_000;
  const envioMs = ((config.LIMITE_BYTES_IMAGEM * 8) / BITS_POR_SEGUNDO) * 1000;
  expect(config.TEMPO_LIMITE_IMAGEM_MS).toBeGreaterThan(envioMs);
});
