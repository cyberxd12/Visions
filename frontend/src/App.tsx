import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { enviarTextos, ErroApi, type Leitura } from "./api/cliente";
import type { CodigoLido } from "./camera/decodificador";
import { TelaCamera } from "./camera/TelaCamera";
import { TelaImagem } from "./imagem/TelaImagem";
import { CartaoResultado, type Interpretacao } from "./resultado/CartaoResultado";
import { estaConectado, useConexao } from "./useConexao";

const ABAS = [
  { id: "camera", nome: "Câmera" },
  { id: "imagem", nome: "Imagem" },
] as const;

type IdAba = (typeof ABAS)[number]["id"];

type Resultado = { codigo: CodigoLido; interpretacao: Interpretacao };

const MENSAGEM_FALHA_GENERICA = "Tente ler o código de novo.";
const MENSAGEM_LIDO_SEM_CONEXAO =
  "O código foi lido sem conexão. Leia de novo quando a conexão voltar.";

function descreverQuantidade(quantidade: number) {
  if (quantidade === 0) return "Nenhum código lido ainda.";
  return quantidade === 1 ? "1 código lido." : `${quantidade} códigos lidos.`;
}

/**
 * Devolve uma interpretação por código, na mesma ordem.
 *
 * Nunca rejeita: uma falha vira a mesma mensagem para todos os cartões.
 */
async function interpretar(codigos: CodigoLido[], sinal: AbortSignal): Promise<Interpretacao[]> {
  try {
    const leituras = await enviarTextos(codigos, sinal);
    return leituras.map((leitura) => ({ estado: "concluida", leitura }));
  } catch (erro) {
    // Outros erros são descartados porque poderiam citar o conteúdo lido, que é privado.
    const mensagem = erro instanceof ErroApi ? erro.message : MENSAGEM_FALHA_GENERICA;
    return codigos.map(() => ({ estado: "falha", mensagem }));
  }
}

/** Ícone geométrico do Visions em SVG embutido, sem `<img>` nem pedidos externos. */
function IconeVisions({ comFeixe = false, classe = "icone-marca" }: { comFeixe?: boolean; classe?: string }) {
  return (
    <svg
      className={classe}
      viewBox="0 0 512 512"
      aria-hidden="true"
      focusable="false"
    >
      <rect className="icone-fundo" x="32" y="32" width="448" height="448" rx="98" fill="#1d4ed8" />
      <g className="icone-mira" fill="none" stroke="#ffffff" strokeWidth="22" strokeLinecap="round">
        <path d="M130 198V147a17 17 0 0 1 17-17h51M314 130h51a17 17 0 0 1 17 17v51M382 314v51a17 17 0 0 1-17 17h-51M198 382h-51a17 17 0 0 1-17-17v-51" />
      </g>
      <g className="icone-qr">
        <g fill="none" stroke="#ffffff" strokeWidth="16">
          <rect x="185.5" y="185.5" width="48.5" height="48.5" rx="2" />
          <rect x="278" y="185.5" width="48.5" height="48.5" rx="2" />
          <rect x="185.5" y="278" width="48.5" height="48.5" rx="2" />
        </g>
        <rect x="277.5" y="277.5" width="49.5" height="49.5" rx="9" fill="#ffffff" />
      </g>
      {comFeixe && (
        <rect className="icone-feixe" x="108" y="138" width="296" height="12" rx="6" fill="#ffffff" />
      )}
    </svg>
  );
}

/** Emenda visual contínua com a tela de abertura nativa do PWA, sem bloquear interação nem leitores de tela. */
function AberturaVisions() {
  return (
    <div className="abertura" aria-hidden="true">
      <div className="abertura-icone">
        <IconeVisions comFeixe classe="icone-marca icone-abertura" />
      </div>
    </div>
  );
}

export function App() {
  const [abaSelecionada, setAbaSelecionada] = useState<IdAba>("camera");
  // Fica aqui, e não na tela da câmera, para sobreviver à troca de aba.
  const [{ leitura, resultados }, setLeituraAtual] = useState({
    leitura: 0,
    resultados: [] as Resultado[],
  });

  const conectado = useConexao();
  // Guarda a queda para avisar da volta, até a próxima leitura.
  const [conexaoCaiu, setConexaoCaiu] = useState(false);
  if (!conectado && !conexaoCaiu) setConexaoCaiu(true);

  const refEnvio = useRef<AbortController | null>(null);

  useEffect(() => () => refEnvio.current?.abort(), []);

  /** Troca os resultados e cancela o envio da leitura anterior; devolve o sinal da nova. */
  function iniciarLeitura(novos: Resultado[]): AbortSignal {
    refEnvio.current?.abort();
    const envio = new AbortController();
    refEnvio.current = envio;

    setLeituraAtual((anterior) => ({ leitura: anterior.leitura + 1, resultados: novos }));
    setConexaoCaiu(false);
    return envio.signal;
  }

  /** Uma lista vazia indica que uma nova leitura começou. */
  function receberCodigos(codigos: CodigoLido[]) {
    const podeEnviar = estaConectado();
    const interpretacao: Interpretacao = podeEnviar
      ? { estado: "interpretando" }
      : { estado: "falha", mensagem: MENSAGEM_LIDO_SEM_CONEXAO };
    const sinal = iniciarLeitura(codigos.map((codigo) => ({ codigo, interpretacao })));
    // Não é enviado depois, quando a conexão volta: nada sai do aparelho sem ação da pessoa.
    if (!podeEnviar || codigos.length === 0) return;

    void atualizarCartoes(codigos, sinal);
  }

  /** As leituras da imagem já chegam interpretadas; a lista vazia vale como em `receberCodigos`. */
  function receberLeituras(leituras: Leitura[]) {
    iniciarLeitura(
      leituras.map((leitura) => ({
        codigo: leitura,
        interpretacao: { estado: "concluida", leitura },
      })),
    );
  }

  async function atualizarCartoes(codigos: CodigoLido[], sinal: AbortSignal) {
    const interpretacoes = await interpretar(codigos, sinal);
    // Uma resposta antiga não pode alterar a leitura atual.
    if (sinal.aborted) return;

    // Mantém `leitura`, para não recriar os cartões.
    setLeituraAtual((atual) => ({
      ...atual,
      resultados: atual.resultados.map((resultado, posicao) => ({
        ...resultado,
        interpretacao: interpretacoes[posicao],
      })),
    }));
  }

  function irParaAba(id: IdAba) {
    setAbaSelecionada(id);
    document.getElementById(`aba-${id}`)?.focus();
  }

  function navegarPeloTeclado(evento: KeyboardEvent, indice: number) {
    // Preserva atalhos do navegador, como Alt+seta para voltar a página.
    if (evento.altKey || evento.ctrlKey || evento.metaKey || evento.shiftKey) return;

    const ultimo = ABAS.length - 1;
    let destino: number;
    switch (evento.key) {
      case "ArrowLeft":
        destino = indice === 0 ? ultimo : indice - 1;
        break;
      case "ArrowRight":
        destino = indice === ultimo ? 0 : indice + 1;
        break;
      case "Home":
        destino = 0;
        break;
      case "End":
        destino = ultimo;
        break;
      default:
        return;
    }

    evento.preventDefault();
    irParaAba(ABAS[destino].id);
  }

  return (
    <>
      <AberturaVisions />
      <main className="pagina">
      <header className="cabecalho">
        <div className="marca">
          <IconeVisions />
          <div className="marca-texto">
            <h1>Visions</h1>
            <p className="subtitulo">Leitor de código de barras e QR Code</p>
          </div>
        </div>
        {/* Sempre na tela, mesmo vazia, para que os leitores de tela anunciem as mudanças. */}
        <div aria-live="polite">
          {conexaoCaiu && (
            <p className="aviso-conexao">
              {conectado
                ? "A conexão voltou."
                : "Sem conexão com a internet. A câmera continua lendo, mas mostra só o texto dos códigos."}
            </p>
          )}
        </div>
      </header>

      <div className="abas" role="tablist" aria-label="Forma de leitura">
        {ABAS.map(({ id, nome }, indice) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`aba-${id}`}
            className="aba"
            aria-selected={id === abaSelecionada}
            aria-controls={`painel-${id}`}
            tabIndex={id === abaSelecionada ? 0 : -1}
            onClick={() => setAbaSelecionada(id)}
            onKeyDown={(evento) => navegarPeloTeclado(evento, indice)}
          >
            {nome}
          </button>
        ))}
      </div>

      {ABAS.map(({ id }) => (
        <div
          key={id}
          role="tabpanel"
          id={`painel-${id}`}
          className="cartao"
          aria-labelledby={`aba-${id}`}
          hidden={id !== abaSelecionada}
        >
          {/* O conteúdo inativo é desmontado, para que a câmera pare ao trocar de aba. */}
          {id === abaSelecionada &&
            (id === "camera" ? (
              <TelaCamera aoLer={receberCodigos} aoEnviarImagem={() => irParaAba("imagem")} />
            ) : (
              <TelaImagem aoLer={receberLeituras} />
            ))}
        </div>
      ))}

      <section className="cartao" aria-labelledby="titulo-resultados">
        <h2 id="titulo-resultados">Resultados</h2>
        {/* Só esta mensagem curta é anunciada pelos leitores de tela. */}
        <p role="status">{descreverQuantidade(resultados.length)}</p>
        {resultados.length > 0 && (
          // A chave recria os cartões a cada leitura, para não herdarem o aviso de cópia anterior.
          // O Safari ignora listas sem marcadores; `role` mantém a semântica.
          <ul key={leitura} role="list" className="lista-resultados">
            {resultados.map(({ codigo, interpretacao }, indice) => (
              <li key={indice}>
                <CartaoResultado
                  codigo={codigo}
                  numero={indice + 1}
                  interpretacao={interpretacao}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
    </>
  );
}
