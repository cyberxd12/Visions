import { useCallback, useEffect, useRef, useState } from "react";

import { RESOLUCAO_DESEJADA_CAMERA } from "../config";

export type ErroCamera =
  | "permissao_negada"
  | "camera_ausente"
  | "camera_em_uso"
  | "navegador_sem_suporte"
  | "desconhecido";

export type EstadoCamera =
  | { situacao: "parada" }
  | { situacao: "iniciando" }
  | { situacao: "ligada"; stream: MediaStream }
  | { situacao: "erro"; erro: ErroCamera };

// Só preferências (`ideal`): sem câmera traseira ou resolução alta, o navegador usa a que houver.
const RESTRICOES: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: { ideal: "environment" },
    width: { ideal: RESOLUCAO_DESEJADA_CAMERA.largura },
    height: { ideal: RESOLUCAO_DESEJADA_CAMERA.altura },
  },
};

function identificarErro(falha: unknown): ErroCamera {
  switch ((falha as Partial<Error> | undefined)?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "permissao_negada";
    case "NotFoundError":
      return "camera_ausente";
    case "NotReadableError":
    // O Firefox pode usar AbortError quando outro programa ocupa a câmera.
    case "AbortError":
      return "camera_em_uso";
    default:
      return "desconhecido";
  }
}

function encerrarStream(stream: MediaStream) {
  stream.getTracks().forEach((track) => track.stop());
}

/** Liga a câmera só quando `iniciar` é chamada e a encerra em `parar` ou ao desmontar. */
export function useCamera() {
  const [estado, setEstado] = useState<EstadoCamera>({ situacao: "parada" });

  // Existe do pedido até a parada ou o erro. Um pedido que não é mais o atual foi cancelado.
  const sessaoAtual = useRef<{ stream?: MediaStream } | null>(null);

  const parar = useCallback(() => {
    const stream = sessaoAtual.current?.stream;
    sessaoAtual.current = null;
    if (stream) encerrarStream(stream);
    setEstado({ situacao: "parada" });
  }, []);

  const iniciar = useCallback(async () => {
    if (sessaoAtual.current) return;

    // Também não existe fora de contexto seguro (HTTPS ou localhost).
    if (!navigator.mediaDevices?.getUserMedia) {
      setEstado({ situacao: "erro", erro: "navegador_sem_suporte" });
      return;
    }

    const sessao: { stream?: MediaStream } = {};
    sessaoAtual.current = sessao;
    setEstado({ situacao: "iniciando" });

    try {
      const stream = await navigator.mediaDevices.getUserMedia(RESTRICOES);
      if (sessaoAtual.current !== sessao) {
        encerrarStream(stream);
        return;
      }

      sessao.stream = stream;
      // `ended` só ocorre em interrupções externas; `track.stop()` não dispara o evento.
      stream.getVideoTracks()[0].addEventListener("ended", () => {
        if (sessaoAtual.current === sessao) parar();
      });
      setEstado({ situacao: "ligada", stream });
    } catch (falha) {
      if (sessaoAtual.current !== sessao) return;
      sessaoAtual.current = null;
      setEstado({ situacao: "erro", erro: identificarErro(falha) });
    }
  }, [parar]);

  useEffect(() => parar, [parar]);

  return { estado, iniciar, parar };
}
