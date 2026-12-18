import { useEffect, useRef, useState, type ChangeEvent } from "react";

import { TIPOS_IMAGEM_ACEITOS } from "../config";
import { reduzirImagem } from "./reduzirImagem";

type Estado =
  | { situacao: "inicial" }
  | { situacao: "preparando"; arquivo: File }
  | { situacao: "pronta"; imagem: Blob }
  | { situacao: "falha"; mensagem: string };

// O `Record` obriga todo tipo novo da configuração a ter nome.
const NOMES_TIPOS: Record<(typeof TIPOS_IMAGEM_ACEITOS)[number], string> = {
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WebP",
};

const FORMATOS_ACEITOS = new Intl.ListFormat("pt-BR", { type: "disjunction" }).format(
  TIPOS_IMAGEM_ACEITOS.map((tipo) => NOMES_TIPOS[tipo]),
);

const MENSAGENS_ANDAMENTO: Record<Estado["situacao"], string> = {
  inicial: `Escolha uma imagem com QR Code ou código de barras, em ${FORMATOS_ACEITOS}.`,
  preparando: "Preparando a imagem…",
  pronta: "Imagem pronta. A leitura de imagens ainda não está disponível.",
  falha: "",
};

/** O `setTimeout` dentro do quadro só roda depois que o navegador atualiza a tela. */
const esperarPintura = () =>
  new Promise((resolver) => requestAnimationFrame(() => setTimeout(resolver)));

export function TelaImagem() {
  const [estado, setEstado] = useState<Estado>({ situacao: "inicial" });
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    if (estado.situacao !== "preparando") return;

    let ativo = true;

    async function preparar(arquivo: File) {
      try {
        // A redução ocupa a thread principal e impediria o andamento de aparecer.
        await esperarPintura();
        if (!ativo) return;
        const imagem = await reduzirImagem(arquivo);
        if (ativo) setEstado({ situacao: "pronta", imagem });
      } catch {
        if (!ativo) return;
        setEstado({
          situacao: "falha",
          mensagem: "Não foi possível preparar a imagem. Escolha outra ou tire uma nova foto.",
        });
      }
    }

    void preparar(estado.arquivo);

    // Outro arquivo ou a saída da tela descartam o resultado atrasado.
    return () => {
      ativo = false;
    };
  }, [estado]);

  function escolherArquivo(evento: ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.currentTarget.files?.[0];
    if (!arquivo) return;

    setTentativa((anterior) => anterior + 1);
    // O `accept` é só uma sugestão: o seletor permite escolher outros tipos.
    if (TIPOS_IMAGEM_ACEITOS.some((tipo) => tipo === arquivo.type)) {
      setEstado({ situacao: "preparando", arquivo });
    } else {
      setEstado({
        situacao: "falha",
        mensagem: `Este arquivo não é aceito. Escolha uma imagem ${FORMATOS_ACEITOS}.`,
      });
    }
  }

  return (
    <div className="tela-imagem">
      <div>
        {/* Sempre na tela, mesmo vazio, para que os leitores de tela anunciem as mudanças. */}
        <p role="status">{MENSAGENS_ANDAMENTO[estado.situacao]}</p>
        {estado.situacao === "falha" && (
          // Sem a chave, a mesma falha repetida não seria anunciada de novo.
          <p key={tentativa} className="aviso" role="alert">
            {estado.mensagem}
          </p>
        )}
      </div>

      <label className="botao botao-principal seletor-arquivo">
        {estado.situacao === "inicial" ? "Escolher imagem" : "Escolher outra imagem"}
        <input
          type="file"
          accept={TIPOS_IMAGEM_ACEITOS.join(",")}
          // Sem limpar, escolher o mesmo arquivo de novo não geraria `change`.
          onClick={(evento) => {
            evento.currentTarget.value = "";
          }}
          onChange={escolherArquivo}
        />
      </label>

      {estado.situacao === "pronta" && <Previa imagem={estado.imagem} />}
    </div>
  );
}

function Previa({ imagem }: { imagem: Blob }) {
  const refImagem = useRef<HTMLImageElement>(null);

  // A URL nasce e morre no efeito, para não sobrar nenhuma quando ele é refeito, como no `StrictMode`.
  useEffect(() => {
    const elemento = refImagem.current;
    if (!elemento) return;

    const url = URL.createObjectURL(imagem);
    elemento.src = url;
    return () => URL.revokeObjectURL(url);
  }, [imagem]);

  return <img ref={refImagem} className="previa" alt="Imagem escolhida" />;
}
