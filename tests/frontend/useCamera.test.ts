import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { useCamera } from "../../frontend/src/camera/useCamera";
import { RESOLUCAO_DESEJADA_CAMERA } from "../../frontend/src/config";

/** Como no navegador, `stop` encerra a track sem disparar `ended`. */
class TrackFalsa extends EventTarget {
  readyState: MediaStreamTrackState = "live";

  stop() {
    this.readyState = "ended";
  }

  interromper() {
    this.readyState = "ended";
    this.dispatchEvent(new Event("ended"));
  }
}

function criarStream() {
  const video = new TrackFalsa();
  // O hook não pede áudio; a segunda track só confirma que todas são encerradas.
  const extra = new TrackFalsa();
  const stream = {
    getTracks: () => [video, extra],
    getVideoTracks: () => [video],
  } as unknown as MediaStream;
  return { stream, video, situacoes: () => [video.readyState, extra.readyState] };
}

const ATIVAS = ["live", "live"];
const ENCERRADAS = ["ended", "ended"];

const getUserMedia = vi.fn<MediaDevices["getUserMedia"]>();
const descritorOriginal = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

function definirMediaDevices(valor: unknown) {
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: valor });
}

beforeEach(() => {
  getUserMedia.mockReset();
  definirMediaDevices({ getUserMedia });
  // Sem `globals` no Vitest, a Testing Library não ativa os avisos de `act`.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error");
});

afterEach(() => {
  const avisos = vi.mocked(console.error).mock.calls;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (descritorOriginal) Object.defineProperty(navigator, "mediaDevices", descritorOriginal);
  else Reflect.deleteProperty(navigator, "mediaDevices");
  // O React informa por `console.error` atualizações feitas fora de `act`.
  expect(avisos).toEqual([]);
});

/** Prepara o próximo pedido para ser respondido quando o teste quiser. */
function prepararPedido() {
  let resolve!: (stream: MediaStream) => void;
  let reject!: (falha: unknown) => void;
  getUserMedia.mockReturnValueOnce(
    new Promise((resolver, rejeitar) => {
      resolve = resolver;
      reject = rejeitar;
    }),
  );
  return {
    conceder: (stream: MediaStream) => act(async () => resolve(stream)),
    recusar: (falha: unknown) => act(async () => reject(falha)),
  };
}

function montar(wrapper?: typeof StrictMode) {
  const { result, rerender, unmount } = renderHook(() => useCamera(), { wrapper });
  return {
    result,
    rerender,
    unmount,
    estado: () => result.current.estado,
    parar: () => act(() => result.current.parar()),
    /** Chama `iniciar` sem esperar a resposta; uma rejeição faria o Vitest falhar. */
    iniciar: () =>
      act(async () => {
        void result.current.iniciar();
      }),
  };
}

type Camera = ReturnType<typeof montar>;

async function ligar(camera: Camera) {
  const pedido = prepararPedido();
  const falso = criarStream();
  await camera.iniciar();
  await pedido.conceder(falso.stream);
  expect(camera.estado()).toEqual({ situacao: "ligada", stream: falso.stream });
  expect(falso.situacoes()).toEqual(ATIVAS);
  return falso;
}

const falhaCom = (nome: string) => new DOMException("falha simulada", nome);

test.each([
  ["sem StrictMode", undefined],
  ["com StrictMode", StrictMode],
])("%s, só pede a câmera ao iniciar e a encerra ao desmontar", async (_modo, wrapper) => {
  const camera = montar(wrapper);
  expect(camera.estado()).toEqual({ situacao: "parada" });
  expect(getUserMedia).not.toHaveBeenCalled();

  const { situacoes } = await ligar(camera);
  expect(getUserMedia).toHaveBeenCalledTimes(1);

  camera.unmount();
  expect(situacoes()).toEqual(ENCERRADAS);
});

test("passa por iniciando até receber o stream", async () => {
  const camera = montar();
  const pedido = prepararPedido();
  const { stream } = criarStream();

  await camera.iniciar();
  expect(camera.estado()).toEqual({ situacao: "iniciando" });

  await pedido.conceder(stream);
  expect(camera.estado()).toEqual({ situacao: "ligada", stream });
});

test("pede câmera traseira e resolução só como preferência, sem áudio", async () => {
  await ligar(montar());

  // A igualdade exata também recusa `exact`, `min` e `max`.
  expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({
    audio: false,
    video: {
      facingMode: { ideal: "environment" },
      width: { ideal: RESOLUCAO_DESEJADA_CAMERA.largura },
      height: { ideal: RESOLUCAO_DESEJADA_CAMERA.altura },
    },
  });
});

test.each([
  ["NotAllowedError", falhaCom("NotAllowedError"), "permissao_negada"],
  ["SecurityError", falhaCom("SecurityError"), "permissao_negada"],
  ["NotFoundError", falhaCom("NotFoundError"), "camera_ausente"],
  ["NotReadableError", falhaCom("NotReadableError"), "camera_em_uso"],
  ["AbortError", falhaCom("AbortError"), "camera_em_uso"],
  ["exceção não prevista", new TypeError("falha simulada"), "desconhecido"],
  ["rejeição sem valor", undefined, "desconhecido"],
])("%s vira erro sem rejeitar, e permite reiniciar", async (_nome, falha, erro) => {
  const camera = montar();
  getUserMedia.mockRejectedValueOnce(falha);

  await act(() => expect(camera.result.current.iniciar()).resolves.toBeUndefined());
  expect(camera.estado()).toEqual({ situacao: "erro", erro });

  await ligar(camera);
});

test.each([
  ["mediaDevices", undefined],
  ["getUserMedia", {}],
])("navegador sem %s vira erro sem rejeitar, e permite reiniciar", async (_nome, mediaDevices) => {
  const camera = montar();
  definirMediaDevices(mediaDevices);

  await act(() => expect(camera.result.current.iniciar()).resolves.toBeUndefined());
  expect(camera.estado()).toEqual({ situacao: "erro", erro: "navegador_sem_suporte" });

  definirMediaDevices({ getUserMedia });
  await ligar(camera);
});

test("parar encerra todas as tracks e permite reiniciar", async () => {
  const camera = montar();
  const primeira = await ligar(camera);

  camera.parar();
  expect(camera.estado()).toEqual({ situacao: "parada" });
  expect(primeira.situacoes()).toEqual(ENCERRADAS);

  await ligar(camera);
  expect(getUserMedia).toHaveBeenCalledTimes(2);
});

test.each(["parar", "unmount"] as const)(
  "permissão concedida depois de %s encerra o stream e não muda o estado",
  async (cancelar) => {
    const camera = montar();
    const pedido = prepararPedido();
    const { stream, situacoes } = criarStream();
    await camera.iniciar();
    camera[cancelar]();
    const estadoAnterior = camera.estado();

    await pedido.conceder(stream);

    expect(situacoes()).toEqual(ENCERRADAS);
    expect(camera.estado()).toBe(estadoAnterior);
  },
);

test.each(["parar", "unmount"] as const)("erro depois de %s é ignorado", async (cancelar) => {
  const camera = montar();
  const pedido = prepararPedido();
  await camera.iniciar();
  camera[cancelar]();
  const estadoAnterior = camera.estado();

  await pedido.recusar(falhaCom("NotAllowedError"));

  expect(camera.estado()).toBe(estadoAnterior);
});

test("iniciar repetido não faz novo pedido", async () => {
  const camera = montar();
  const pedido = prepararPedido();
  const { stream, situacoes } = criarStream();

  // Na mesma tarefa, antes de o React renderizar `iniciando`.
  await act(async () => {
    void camera.result.current.iniciar();
    void camera.result.current.iniciar();
  });
  await camera.iniciar();
  expect(camera.estado()).toEqual({ situacao: "iniciando" });

  await pedido.conceder(stream);
  await camera.iniciar();

  expect(getUserMedia).toHaveBeenCalledTimes(1);
  expect(camera.estado()).toEqual({ situacao: "ligada", stream });
  expect(situacoes()).toEqual(ATIVAS);
});

test.each([
  ["concedido", "antes"],
  ["concedido", "depois"],
  ["recusado", "antes"],
  ["recusado", "depois"],
] as const)("pedido cancelado e %s %s da resposta do novo não o afeta", async (resposta, ordem) => {
  const camera = montar();
  const antigo = criarStream();
  const novo = criarStream();
  const pedidoAntigo = prepararPedido();
  const pedidoNovo = prepararPedido();
  const responderAntigo = () =>
    resposta === "concedido"
      ? pedidoAntigo.conceder(antigo.stream)
      : pedidoAntigo.recusar(falhaCom("NotAllowedError"));

  await camera.iniciar();
  camera.parar();
  await camera.iniciar();
  expect(getUserMedia).toHaveBeenCalledTimes(2);

  if (ordem === "antes") {
    await responderAntigo();
    expect(camera.estado()).toEqual({ situacao: "iniciando" });
  }
  await pedidoNovo.conceder(novo.stream);
  if (ordem === "depois") await responderAntigo();

  expect(camera.estado()).toEqual({ situacao: "ligada", stream: novo.stream });
  expect(novo.situacoes()).toEqual(ATIVAS);
  if (resposta === "concedido") expect(antigo.situacoes()).toEqual(ENCERRADAS);

  // A sessão nova continua sendo a controlada pelo hook.
  camera.parar();
  expect(novo.situacoes()).toEqual(ENCERRADAS);
});

test("interrupção externa volta a parada, encerra tudo e permite reiniciar", async () => {
  const camera = montar();
  const { video, situacoes } = await ligar(camera);

  act(() => video.interromper());

  expect(camera.estado()).toEqual({ situacao: "parada" });
  expect(situacoes()).toEqual(ENCERRADAS);
  await ligar(camera);
});

test("ended de uma sessão antiga não derruba a nova", async () => {
  const camera = montar();
  const antiga = await ligar(camera);
  camera.parar();
  const nova = await ligar(camera);

  act(() => antiga.video.interromper());

  expect(camera.estado()).toEqual({ situacao: "ligada", stream: nova.stream });
  expect(nova.situacoes()).toEqual(ATIVAS);
});

test("iniciar e parar mantêm a identidade entre renderizações", async () => {
  const camera = montar();
  const { iniciar, parar } = camera.result.current;

  camera.rerender();
  await ligar(camera);

  expect(camera.result.current.iniciar).toBe(iniciar);
  expect(camera.result.current.parar).toBe(parar);
});
