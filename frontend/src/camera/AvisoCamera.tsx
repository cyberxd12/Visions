import type { ErroCamera } from "./useCamera";

type Props = {
  erro: ErroCamera;
  /** Leva ao envio de imagem, a alternativa à câmera. */
  aoEnviarImagem: () => void;
};

// O `Record` obriga todo erro novo do hook a ter mensagem.
const MENSAGENS: Record<ErroCamera, string> = {
  permissao_negada:
    "O uso da câmera não foi permitido. Libere a câmera nas configurações do navegador e do aparelho e tente de novo.",
  camera_ausente:
    "Nenhuma câmera foi encontrada. Confira se ela está conectada e permitida nas configurações do aparelho.",
  camera_em_uso:
    "A câmera parece estar em uso. Feche outros programas que usam a câmera e tente de novo.",
  navegador_sem_suporte:
    "O navegador não permite usar a câmera nesta página. Abra o endereço com https:// ou use um navegador atualizado.",
  desconhecido: "Não foi possível usar a câmera. Tente de novo.",
};

export function AvisoCamera({ erro, aoEnviarImagem }: Props) {
  return (
    <>
      <p className="aviso" role="alert">
        {MENSAGENS[erro]}
      </p>
      <button type="button" className="botao" onClick={aoEnviarImagem}>
        Enviar uma imagem
      </button>
    </>
  );
}
