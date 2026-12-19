import { useEffect, useEffectEvent, useRef, useState, type ComponentProps } from "react";

import { INTERVALO_LEITURA_CAMERA_MS } from "../config";
import { criarAcumulador } from "./acumulador";
import { AvisoCamera } from "./AvisoCamera";
import { ContornoCodigos } from "./ContornoCodigos";
import { decodificarQuadro, type CodigoLido } from "./decodificador";
import { useCamera } from "./useCamera";

type Props = {
  /** Recebe todos os códigos ao fim da leitura, ou uma lista vazia quando uma nova começa. */
  aoLer: (codigos: CodigoLido[]) => void;
  aoEnviarImagem: () => void;
};

/** Situação das leituras enquanto a câmera está ligada. */
type Leitura = "lendo" | "concluida" | "falha";

function capturarQuadro(video: HTMLVideoElement, canvas: HTMLCanvasElement): ImageData | null {
  const { videoWidth: largura, videoHeight: altura } = video;
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !largura || !altura) return null;

  // Mudar o tamanho realoca o canvas; a resolução só muda, por exemplo, ao girar o aparelho.
  if (canvas.width !== largura) canvas.width = largura;
  if (canvas.height !== altura) canvas.height = altura;

  const contexto = canvas.getContext("2d", { willReadFrequently: true });
  if (!contexto) throw new Error("O navegador não permitiu capturar o quadro.");
  contexto.drawImage(video, 0, 0);
  return contexto.getImageData(0, 0, largura, altura);
}

function descreverAndamento(quantidade: number) {
  if (quantidade === 0) return "Aponte a câmera para o código.";
  return quantidade === 1 ? "1 código encontrado." : `${quantidade} códigos encontrados.`;
}

const esperarIntervalo = () =>
  new Promise((resolver) => setTimeout(resolver, INTERVALO_LEITURA_CAMERA_MS));

export function TelaCamera({ aoLer, aoEnviarImagem }: Props) {
  const { estado, iniciar, parar } = useCamera();
  const [leitura, setLeitura] = useState<Leitura>("lendo");
  const [quantidade, setQuantidade] = useState(0);
  const [contorno, setContorno] = useState<ComponentProps<typeof ContornoCodigos> | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const refVideo = useRef<HTMLVideoElement>(null);
  const refBotaoCamera = useRef<HTMLButtonElement>(null);
  /** Confirmados da leitura em andamento, ainda não entregues a `aoLer`. */
  const refConfirmados = useRef<CodigoLido[]>([]);

  const stream = estado.situacao === "ligada" ? estado.stream : null;
  const lendo = stream !== null && leitura === "lendo";

  const avisarLeitura = useEffectEvent(aoLer);

  useEffect(() => {
    // Ponto único de entrega: vale ao concluir, falhar ou desligar. Ao desmontar a tela, o efeito
    // não roda de novo, e os códigos são descartados.
    if (!lendo) {
      const confirmados = refConfirmados.current;
      refConfirmados.current = [];
      if (confirmados.length > 0) avisarLeitura(confirmados);
      return;
    }

    const video = refVideo.current;
    if (!video) return;

    let ativo = true;
    let temContorno = false;
    const canvas = document.createElement("canvas");
    const acumulador = criarAcumulador();

    async function lerQuadros(video: HTMLVideoElement) {
      try {
        await video.play();
        while (ativo) {
          // Espera também antes do primeiro quadro: ao retomar, o vídeo ainda mostra o já lido.
          await esperarIntervalo();
          if (!ativo) return;

          const quadro = capturarQuadro(video, canvas);
          // Sem imagem não houve análise, e o acumulador contaria uma lista vazia como quadro.
          if (!quadro) continue;

          const codigos = await decodificarQuadro(quadro);
          if (!ativo) return;

          const { confirmados, visiveis, deveConcluir } = acumulador.adicionarQuadro(
            codigos,
            performance.now(),
          );
          const mudouQuantidade = confirmados.length !== refConfirmados.current.length;
          refConfirmados.current = confirmados;
          if (deveConcluir) {
            setLeitura("concluida");
            return;
          }
          if (mudouQuantidade) setQuantidade(confirmados.length);

          // Quadros seguidos sem códigos não renderizam a tela de novo.
          if (visiveis.length > 0) {
            const posicoes = visiveis.map(({ cantos }) => cantos);
            setContorno({ largura: quadro.width, altura: quadro.height, posicoes });
          } else if (temContorno) {
            setContorno(null);
          }
          temContorno = visiveis.length > 0;
        }
      } catch {
        // Pausar o vídeo antes de ele começar também rejeita `play()`; nesse caso, não há falha.
        if (!ativo) return;
        // Com códigos já confirmados, vale mais entregá-los do que mostrar a falha.
        setLeitura(refConfirmados.current.length > 0 ? "concluida" : "falha");
      }
    }

    // Atribuir de novo o mesmo stream reiniciaria o vídeo.
    if (video.srcObject !== stream) video.srcObject = stream;
    refConfirmados.current = [];
    avisarLeitura([]);
    void lerQuadros(video);

    return () => {
      ativo = false;
      video.pause();
      // O Safari limita a memória total dos canvas e demora a liberá-la.
      canvas.width = 0;
    };
  }, [lendo, stream]);

  function recomecarLeitura() {
    setLeitura("lendo");
    setQuantidade(0);
    setContorno(null);
  }

  function ligarCamera() {
    setTentativa((anterior) => anterior + 1);
    recomecarLeitura();
    void iniciar();
  }

  function lerDeNovo() {
    // Este botão some ao retomar a leitura, e o foco se perderia.
    refBotaoCamera.current?.focus();
    recomecarLeitura();
  }

  return (
    <div className="tela-camera">
      {stream && (
        <div className="visor">
          <video ref={refVideo} aria-label="Imagem da câmera" playsInline muted />
          {lendo && <div className="guia" aria-hidden="true" />}
          {lendo && contorno && <ContornoCodigos {...contorno} />}
        </div>
      )}

      {estado.situacao === "parada" && (
        <p>Inicie a câmera para ler um QR Code ou código de barras.</p>
      )}
      {estado.situacao === "iniciando" && <p>Permita o uso da câmera, se o navegador pedir.</p>}
      {/* O mesmo elemento recebe a instrução e o contador, para que a mudança seja anunciada. */}
      {lendo && <p aria-live="polite">{descreverAndamento(quantidade)}</p>}
      {stream && leitura === "concluida" && <p>Leitura pausada.</p>}
      {stream && leitura === "falha" && (
        <p className="aviso" role="alert">
          Não foi possível ler os códigos. Tente de novo.
        </p>
      )}

      <div className="acoes">
        {stream && !lendo && (
          <button type="button" className="botao botao-principal" onClick={lerDeNovo}>
            Ler de novo
          </button>
        )}
        {/* Um só elemento para ligar e desligar, para que o foco permaneça nele. */}
        <button
          ref={refBotaoCamera}
          type="button"
          className={stream ? "botao" : "botao botao-principal"}
          aria-disabled={estado.situacao === "iniciando"}
          onClick={stream ? parar : ligarCamera}
        >
          {stream ? "Desligar câmera" : "Iniciar câmera"}
        </button>
      </div>

      {/* Fica depois de "Iniciar câmera", a ação principal, que mantém o foco. */}
      {estado.situacao === "erro" && (
        // Sem a chave, o mesmo erro repetido manteria o alerta na tela e não seria anunciado de novo.
        <AvisoCamera key={tentativa} erro={estado.erro} aoEnviarImagem={aoEnviarImagem} />
      )}
    </div>
  );
}
