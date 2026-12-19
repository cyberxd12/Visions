import { expect, test } from "vitest";

import { criarAcumulador } from "../../frontend/src/camera/acumulador";
import type { CodigoLido, CodigoLocalizado } from "../../frontend/src/camera/decodificador";
import {
  ESPERA_SEM_CODIGO_NOVO_MS,
  FORMATOS_CODIGO,
  FORMATOS_COM_CONFIRMACAO,
  LIMITE_CARACTERES_TEXTO,
  LIMITE_CODIGOS_ENVIO,
  MINIMO_QUADROS_SEM_CODIGO_NOVO,
  TETO_LEITURA_MS,
} from "../../frontend/src/config";

// Longe de zero, para que um instante inicial presumido pelo acumulador apareça como erro.
const INICIO = 100_000;

const QR: CodigoLido = { texto: "Olá, São João", formato: "qr_code" };
const EAN: CodigoLido = { texto: "7891234567895", formato: "ean_13" };
const ITF: CodigoLido = { texto: "17891234567892", formato: "itf" };
const CODE_39: CodigoLido = { texto: "PECA-01", formato: "code_39" };

function criarCodigos(quantidade: number): CodigoLido[] {
  return Array.from({ length: quantidade }, (_, indice) => ({
    texto: `código ${indice}`,
    formato: "qr_code",
  }));
}

function localizar(codigo: CodigoLido, x: number): CodigoLocalizado {
  return {
    ...codigo,
    cantos: [
      { x, y: 0 },
      { x: x + 10, y: 0 },
      { x: x + 10, y: 10 },
      { x, y: 10 },
    ],
  };
}

type Acumulador = ReturnType<typeof criarAcumulador>;

/** Passa do mínimo de quadros sem código novo, para que só o tempo possa segurar a leitura. */
function cumprirMinimoDeQuadros(acumulador: Acumulador, instante: number) {
  for (let quadro = 0; quadro < MINIMO_QUADROS_SEM_CODIGO_NOVO; quadro++) {
    expect(acumulador.adicionarQuadro([], instante).deveConcluir).toBe(false);
  }
}

/** Confere que a espera conta de `reinicio`: não conclui logo antes do fim e conclui no fim. */
function conferirEsperaDesde(acumulador: Acumulador, reinicio: number, codigos: CodigoLido[]) {
  const fim = reinicio + ESPERA_SEM_CODIGO_NOVO_MS;
  cumprirMinimoDeQuadros(acumulador, reinicio);
  expect(acumulador.adicionarQuadro(codigos, fim - 1).deveConcluir).toBe(false);
  expect(acumulador.adicionarQuadro(codigos, fim).deveConcluir).toBe(true);
}

// Confirmação

test("reúne códigos de quadros diferentes na ordem da confirmação, sem repetir", () => {
  const acumulador = criarAcumulador();
  const outro: CodigoLido = { texto: "outro", formato: "code_128" };

  expect(acumulador.adicionarQuadro([EAN], INICIO).confirmados).toStrictEqual([EAN]);
  expect(acumulador.adicionarQuadro([QR, EAN, QR], INICIO + 1).confirmados).toStrictEqual([
    EAN,
    QR,
  ]);
  expect(acumulador.adicionarQuadro([], INICIO + 2).confirmados).toStrictEqual([EAN, QR]);
  expect(acumulador.adicionarQuadro([outro, QR], INICIO + 3).confirmados).toStrictEqual([
    EAN,
    QR,
    outro,
  ]);
});

test("a ordem é a da confirmação, e não a da primeira leitura", () => {
  const acumulador = criarAcumulador();

  acumulador.adicionarQuadro([ITF], INICIO);
  acumulador.adicionarQuadro([QR], INICIO + 1);

  expect(acumulador.adicionarQuadro([ITF], INICIO + 2).confirmados).toStrictEqual([QR, ITF]);
});

test("mesmo texto em formatos diferentes são códigos diferentes", () => {
  const codigos: CodigoLido[] = [EAN, { ...EAN, formato: "qr_code" }];

  expect(criarAcumulador().adicionarQuadro(codigos, INICIO).confirmados).toStrictEqual(codigos);
});

test("só ITF e Code 39 exigem confirmação", () => {
  expect([...FORMATOS_COM_CONFIRMACAO].sort()).toEqual(["code_39", "itf"]);
});

test.each(FORMATOS_CODIGO.filter((formato) => formato !== "itf" && formato !== "code_39"))(
  "%s é confirmado na primeira leitura",
  (formato) => {
    const codigo: CodigoLido = { texto: "12345670", formato };

    const { confirmados, visiveis } = criarAcumulador().adicionarQuadro([codigo], INICIO);

    expect(confirmados).toStrictEqual([codigo]);
    expect(visiveis).toStrictEqual([codigo]);
  },
);

test.each([
  { codigo: ITF, intervalo: "consecutivos", vazios: 0 },
  { codigo: ITF, intervalo: "não consecutivos", vazios: 3 },
  { codigo: CODE_39, intervalo: "consecutivos", vazios: 0 },
  { codigo: CODE_39, intervalo: "não consecutivos", vazios: 3 },
])("$codigo.formato exige dois quadros $intervalo", ({ codigo, vazios }) => {
  const acumulador = criarAcumulador();
  const nada = { confirmados: [], visiveis: [], deveConcluir: false };

  // Repetido no mesmo quadro, conta uma vez só.
  expect(acumulador.adicionarQuadro([codigo, { ...codigo }], INICIO)).toStrictEqual(nada);
  for (let quadro = 1; quadro <= vazios; quadro++) {
    expect(acumulador.adicionarQuadro([], INICIO + quadro)).toStrictEqual(nada);
  }

  expect(acumulador.adicionarQuadro([codigo], INICIO + vazios + 1)).toStrictEqual({
    confirmados: [codigo],
    visiveis: [codigo],
    deveConcluir: false,
  });
});

test("um código pendente não confirma outro de texto ou formato diferente", () => {
  const acumulador = criarAcumulador();

  acumulador.adicionarQuadro([ITF], INICIO);
  acumulador.adicionarQuadro([{ ...ITF, formato: "code_39" }], INICIO + 1);

  expect(
    acumulador.adicionarQuadro([{ ...ITF, texto: "27891234567899" }], INICIO + 2).confirmados,
  ).toStrictEqual([]);
});

test("cada acumulador começa vazio", () => {
  const anterior = criarAcumulador();
  anterior.adicionarQuadro([QR, ITF], INICIO);

  expect(criarAcumulador().adicionarQuadro([ITF], INICIO + 1).confirmados).toStrictEqual([]);
});

// Descartes

test("ignora códigos vazios e longos demais, sem perder os outros do quadro", () => {
  const vazio: CodigoLido = { texto: "", formato: "qr_code" };
  const longo: CodigoLido = {
    texto: "a".repeat(LIMITE_CARACTERES_TEXTO + 1),
    formato: "qr_code",
  };

  const { confirmados, visiveis } = criarAcumulador().adicionarQuadro(
    [vazio, longo, QR],
    INICIO,
  );

  expect(confirmados).toStrictEqual([QR]);
  expect(visiveis).toStrictEqual([QR]);
});

test.each([
  { tipo: "uma unidade UTF-16", caractere: "ç" },
  { tipo: "duas unidades UTF-16", caractere: "\u{1F600}" },
])("o limite de texto conta caracteres Unicode: $tipo", ({ caractere }) => {
  const acumulador = criarAcumulador();
  const noLimite: CodigoLido = {
    texto: caractere.repeat(LIMITE_CARACTERES_TEXTO),
    formato: "qr_code",
  };
  const acima: CodigoLido = { ...noLimite, texto: noLimite.texto + caractere };

  // Compara tamanhos, para que uma falha não imprima o texto inteiro.
  expect(acumulador.adicionarQuadro([acima], INICIO).confirmados).toHaveLength(0);
  expect(acumulador.adicionarQuadro([noLimite], INICIO + 1).confirmados).toHaveLength(1);
});

test("código ignorado não prolonga a espera", () => {
  const acumulador = criarAcumulador();
  acumulador.adicionarQuadro([QR], INICIO);

  conferirEsperaDesde(acumulador, INICIO, [{ texto: "", formato: "qr_code" }]);
});

// Limite de códigos

test("conclui ao atingir o limite de códigos, e não logo antes", () => {
  const acumulador = criarAcumulador();
  const codigos = criarCodigos(LIMITE_CODIGOS_ENVIO);

  const antes = acumulador.adicionarQuadro(codigos.slice(0, -1), INICIO);
  expect(antes.confirmados).toHaveLength(LIMITE_CODIGOS_ENVIO - 1);
  expect(antes.deveConcluir).toBe(false);

  const noLimite = acumulador.adicionarQuadro(codigos.slice(-1), INICIO + 1);
  expect(noLimite.confirmados).toStrictEqual(codigos);
  expect(noLimite.deveConcluir).toBe(true);
});

test("nunca passa do limite, no mesmo quadro ou em um seguinte", () => {
  const acumulador = criarAcumulador();
  const codigos = criarCodigos(LIMITE_CODIGOS_ENVIO + 2);
  const aceitos = codigos.slice(0, LIMITE_CODIGOS_ENVIO);

  for (const instante of [INICIO, INICIO + 1]) {
    expect(acumulador.adicionarQuadro(codigos, instante)).toStrictEqual({
      confirmados: aceitos,
      visiveis: aceitos,
      deveConcluir: true,
    });
  }
  expect(acumulador.adicionarQuadro([QR], INICIO + 2)).toStrictEqual({
    confirmados: aceitos,
    visiveis: [],
    deveConcluir: true,
  });
});

test("código pendente não conta para o limite", () => {
  const acumulador = criarAcumulador();
  const codigos = criarCodigos(LIMITE_CODIGOS_ENVIO - 1);

  expect(acumulador.adicionarQuadro([...codigos, ITF], INICIO).deveConcluir).toBe(false);

  const { confirmados, deveConcluir } = acumulador.adicionarQuadro([ITF], INICIO + 1);
  expect(confirmados).toStrictEqual([...codigos, ITF]);
  expect(deveConcluir).toBe(true);
});

// Confirmados e visíveis

test("confirmados ficam sem posição, e visíveis trazem só os confirmados do quadro atual", () => {
  const acumulador = criarAcumulador();
  const qrAntes = localizar(QR, 0);
  const qrDepois = localizar(QR, 50);
  const itf = localizar(ITF, 100);

  const primeiro = acumulador.adicionarQuadro([qrAntes, localizar(EAN, 200), itf], INICIO);
  expect(primeiro.confirmados).toStrictEqual([QR, EAN]);
  expect(primeiro.visiveis).toStrictEqual([qrAntes, localizar(EAN, 200)]);

  // A posição é a do quadro atual, e o ITF passa a aparecer ao ser confirmado.
  const segundo = acumulador.adicionarQuadro([itf, qrDepois], INICIO + 1);
  expect(segundo.confirmados).toStrictEqual([QR, EAN, ITF]);
  expect(segundo.visiveis).toStrictEqual([itf, qrDepois]);

  const vazio = acumulador.adicionarQuadro([], INICIO + 2);
  expect(vazio.confirmados).toStrictEqual([QR, EAN, ITF]);
  expect(vazio.visiveis).toStrictEqual([]);
});

test("a lista de confirmados só é trocada quando muda", () => {
  const acumulador = criarAcumulador();

  const { confirmados } = acumulador.adicionarQuadro([QR], INICIO);
  expect(acumulador.adicionarQuadro([QR, ITF], INICIO + 1).confirmados).toBe(confirmados);

  expect(acumulador.adicionarQuadro([ITF], INICIO + 2).confirmados).not.toBe(confirmados);
  expect(confirmados).toStrictEqual([QR]);
});

// Término

test("sem código confirmado, nunca conclui", () => {
  const acumulador = criarAcumulador();

  expect(acumulador.adicionarQuadro([ITF, CODE_39], INICIO).deveConcluir).toBe(false);
  for (let quadro = 1; quadro <= MINIMO_QUADROS_SEM_CODIGO_NOVO + 1; quadro++) {
    const instante = INICIO + quadro * TETO_LEITURA_MS;
    expect(acumulador.adicionarQuadro([], instante).deveConcluir).toBe(false);
  }
});

test.each([
  { situacao: "sem nenhum código", codigos: [] },
  { situacao: "com o mesmo código ainda visível", codigos: [QR] },
])("conclui no fim exato da espera, $situacao", ({ codigos }) => {
  const acumulador = criarAcumulador();
  acumulador.adicionarQuadro([QR], INICIO);

  conferirEsperaDesde(acumulador, INICIO, codigos);
});

test("com a espera cumprida, só conclui no mínimo de quadros", () => {
  const acumulador = criarAcumulador();
  acumulador.adicionarQuadro([QR], INICIO);
  const instante = INICIO + ESPERA_SEM_CODIGO_NOVO_MS;

  for (let quadro = 1; quadro < MINIMO_QUADROS_SEM_CODIGO_NOVO; quadro++) {
    expect(acumulador.adicionarQuadro([], instante).deveConcluir).toBe(false);
  }
  expect(acumulador.adicionarQuadro([], instante).deveConcluir).toBe(true);
});

test("código novo reinicia a espera e a contagem de quadros", () => {
  const acumulador = criarAcumulador();
  acumulador.adicionarQuadro([QR], INICIO);
  cumprirMinimoDeQuadros(acumulador, INICIO);

  const instanteNovo = INICIO + ESPERA_SEM_CODIGO_NOVO_MS;
  expect(acumulador.adicionarQuadro([EAN], instanteNovo).deveConcluir).toBe(false);

  const fim = instanteNovo + ESPERA_SEM_CODIGO_NOVO_MS;
  for (let quadro = 1; quadro < MINIMO_QUADROS_SEM_CODIGO_NOVO; quadro++) {
    expect(acumulador.adicionarQuadro([], fim).deveConcluir).toBe(false);
  }
  expect(acumulador.adicionarQuadro([], fim).deveConcluir).toBe(true);
});

test("código novo reinicia o tempo da espera", () => {
  const acumulador = criarAcumulador();
  acumulador.adicionarQuadro([QR], INICIO);
  const instanteNovo = INICIO + ESPERA_SEM_CODIGO_NOVO_MS - 1;
  acumulador.adicionarQuadro([EAN], instanteNovo);

  conferirEsperaDesde(acumulador, instanteNovo, [EAN, QR]);
});

test("conclui no teto mesmo com códigos novos em todos os quadros", () => {
  const acumulador = criarAcumulador();
  const [primeiro, segundo, terceiro] = criarCodigos(3);
  acumulador.adicionarQuadro([primeiro], INICIO);

  const antes = acumulador.adicionarQuadro([segundo], INICIO + TETO_LEITURA_MS - 1);
  expect(antes.deveConcluir).toBe(false);

  const noTeto = acumulador.adicionarQuadro([terceiro], INICIO + TETO_LEITURA_MS);
  expect(noTeto.deveConcluir).toBe(true);
  expect(noTeto.confirmados).toStrictEqual([primeiro, segundo, terceiro]);
});

test("o teto conta do primeiro confirmado, e não do pendente ou do início da leitura", () => {
  const acumulador = criarAcumulador();
  const confirmacao = INICIO + 2 * TETO_LEITURA_MS;
  acumulador.adicionarQuadro([], INICIO);
  acumulador.adicionarQuadro([ITF], INICIO + 1);
  expect(acumulador.adicionarQuadro([ITF], confirmacao).deveConcluir).toBe(false);

  const teto = confirmacao + TETO_LEITURA_MS;
  expect(acumulador.adicionarQuadro([QR], teto - 1).deveConcluir).toBe(false);
  expect(acumulador.adicionarQuadro([EAN], teto).deveConcluir).toBe(true);
});

test("código pendente prolonga a espera uma única vez", () => {
  const acumulador = criarAcumulador();
  acumulador.adicionarQuadro([QR], INICIO);
  cumprirMinimoDeQuadros(acumulador, INICIO);

  const instantePendente = INICIO + ESPERA_SEM_CODIGO_NOVO_MS;
  expect(acumulador.adicionarQuadro([ITF, QR], instantePendente).deveConcluir).toBe(false);

  conferirEsperaDesde(acumulador, instantePendente, [QR]);
  expect(
    acumulador.adicionarQuadro([QR], instantePendente + ESPERA_SEM_CODIGO_NOVO_MS).confirmados,
  ).toStrictEqual([QR]);
});

test("a confirmação do pendente reinicia a espera, e as leituras seguintes não", () => {
  const acumulador = criarAcumulador();
  acumulador.adicionarQuadro([QR], INICIO);
  const instantePendente = INICIO + ESPERA_SEM_CODIGO_NOVO_MS - 1;
  acumulador.adicionarQuadro([ITF], instantePendente);
  cumprirMinimoDeQuadros(acumulador, instantePendente);

  // Neste instante, a espera aberta pelo pendente já teria terminado.
  const instanteConfirmacao = instantePendente + ESPERA_SEM_CODIGO_NOVO_MS;
  const confirmacao = acumulador.adicionarQuadro([ITF], instanteConfirmacao);
  expect(confirmacao.confirmados).toStrictEqual([QR, ITF]);
  expect(confirmacao.deveConcluir).toBe(false);

  conferirEsperaDesde(acumulador, instanteConfirmacao, [ITF]);
});
