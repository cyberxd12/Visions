import { useEffect, useRef, useState, type ChangeEvent } from "react";

import { enviarImagem, ErroApi, type Leitura } from "../api/cliente";
import { removerRepetidos } from "../codigos";
import { TIPOS_IMAGEM_ACEITOS } from "../config";
import { estaConectado, useConexao } from "../useConexao";
import { reduzirImagem } from "./reduzirImagem";

type Estado =
  | { situacao: "inicial" }
  | { situacao: "preparando" }
  | { situacao: "enviando" | "concluida" | "sem_codigo"; imagem: Blob }
  /** Sem `imagem`, a falha veio antes do envio. */
  | { situacao: "falha"; mensagem: string; imagem?: Blob };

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
  enviando: "Enviando a imagem e procurando códigos…",
  concluida: "Leitura concluída. Veja os resultados abaixo.",
  sem_codigo: "Nenhum código foi encontrado na imagem. Tente uma nova foto com estas dicas:",
  falha: "",
};

const DICAS_FOTO = [
  "Use boa luz.",
  "Espere a câmera focar.",
  "Mostre o código inteiro e sem reflexos.",
  "Chegue mais perto do código.",
];

const MENSAGEM_FALHA_GENERICA =
  "Não foi possível ler a imagem. Tente novamente ou escolha outra imagem.";

const FALHA_SEM_CONEXAO: Estado = {
  situacao: "falha",
  mensagem:
    "A imagem não foi enviada porque a conexão caiu. Quando ela voltar, escolha a imagem de novo.",
};

/** O `setTimeout` dentro do quadro só roda depois que o navegador atualiza a tela. */
const esperarPintura = () =>
  new Promise((resolver) => requestAnimationFrame(() => setTimeout(resolver)));

type Props = {
  /** Recebe as leituras sem repetidas, ou lista vazia quando outro arquivo é escolhido. */
  aoLer: (leituras: Leitura[]) => void;
};

export function TelaImagem({ aoLer }: Props) {
  const [estado, setEstado] = useState<Estado>({ situacao: "inicial" });
  const conectado = useConexao();
  const [tentativa, setTentativa] = useState(0);
  const refLeitura = useRef<AbortController | null>(null);

  useEffect(() => () => refLeitura.current?.abort(), []);

  function escolherArquivo(evento: ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.currentTarget.files?.[0];
    if (!arquivo) return;

    refLeitura.current?.abort();
    const controle = new AbortController();
    refLeitura.current = controle;

    aoLer([]);
    setTentativa((anterior) => anterior + 1);
    // O `accept` é só uma sugestão: o seletor permite escolher outros tipos.
    if (!TIPOS_IMAGEM_ACEITOS.some((tipo) => tipo === arquivo.type)) {
      setEstado({
        situacao: "falha",
        mensagem: `Este arquivo não é aceito. Escolha uma imagem ${FORMATOS_ACEITOS}.`,
      });
    } else if (!estaConectado()) {
      // A conexão caiu com a janela de escolha aberta, ou o arquivo foi arrastado até o botão.
      setEstado(FALHA_SEM_CONEXAO);
    } else {
      // Fora de um efeito, que o `StrictMode` poderia repetir, duplicando o envio.
      void lerArquivo(arquivo, controle.signal);
    }
  }

  /** Nunca rejeita. Depois de cancelada, não altera a tela nem entrega leituras. */
  async function lerArquivo(arquivo: File, sinal: AbortSignal) {
    setEstado({ situacao: "preparando" });

    let imagem: Blob;
    try {
      // A redução ocupa a thread principal e impediria o andamento de aparecer.
      await esperarPintura();
      if (sinal.aborted) return;
      imagem = await reduzirImagem(arquivo);
    } catch {
      if (sinal.aborted) return;
      setEstado({
        situacao: "falha",
        mensagem: "Não foi possível preparar a imagem. Escolha outra ou tire uma nova foto.",
      });
      return;
    }
    if (sinal.aborted) return;
    if (!estaConectado()) {
      setEstado(FALHA_SEM_CONEXAO);
      return;
    }
    setEstado({ situacao: "enviando", imagem });

    let leituras: Leitura[];
    try {
      leituras = await enviarImagem(imagem, sinal);
    } catch (erro) {
      if (sinal.aborted) return;
      setEstado({
        situacao: "falha",
        // Outros erros são descartados porque poderiam citar o conteúdo lido, que é privado.
        mensagem: erro instanceof ErroApi ? erro.message : MENSAGEM_FALHA_GENERICA,
        imagem,
      });
      return;
    }
    if (sinal.aborted) return;

    if (leituras.length === 0) {
      setEstado({ situacao: "sem_codigo", imagem });
      return;
    }
    setEstado({ situacao: "concluida", imagem });
    aoLer(removerRepetidos(leituras));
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
        {estado.situacao === "sem_codigo" && (
          <ul className="dicas">
            {DICAS_FOTO.map((dica) => (
              <li key={dica}>{dica}</li>
            ))}
          </ul>
        )}
      </div>

      <label className="botao botao-principal seletor-arquivo">
        {estado.situacao === "inicial" ? "Escolher imagem" : "Escolher outra imagem"}
        <input
          type="file"
          accept={TIPOS_IMAGEM_ACEITOS.join(",")}
          // Com `disabled`, o foco se perderia quando a conexão caísse.
          aria-disabled={!conectado}
          aria-describedby={conectado ? undefined : "motivo-envio-desativado"}
          onClick={(evento) => {
            // Vale também para o teclado, que abre a janela por um clique.
            if (!estaConectado()) {
              evento.preventDefault();
              return;
            }
            // Sem limpar, escolher o mesmo arquivo de novo não geraria `change`.
            evento.currentTarget.value = "";
          }}
          onChange={escolherArquivo}
        />
      </label>
      {!conectado && (
        <p id="motivo-envio-desativado">
          O envio de imagem está desativado até a conexão voltar.
        </p>
      )}

      {"imagem" in estado && estado.imagem && <Previa imagem={estado.imagem} />}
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
