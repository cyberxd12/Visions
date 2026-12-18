import { useState, type KeyboardEvent } from "react";

import type { CodigoLido } from "./camera/decodificador";
import { TelaCamera } from "./camera/TelaCamera";

const ABAS = [
  { id: "camera", nome: "Câmera" },
  { id: "imagem", nome: "Imagem" },
] as const;

type IdAba = (typeof ABAS)[number]["id"];

function descreverQuantidade(quantidade: number) {
  if (quantidade === 0) return "Nenhum código lido ainda.";
  return quantidade === 1 ? "1 código lido." : `${quantidade} códigos lidos.`;
}

export function App() {
  const [abaSelecionada, setAbaSelecionada] = useState<IdAba>("camera");
  // Fica aqui, e não na tela da câmera, para sobreviver à troca de aba.
  const [codigos, setCodigos] = useState<CodigoLido[]>([]);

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
    <main className="pagina">
      <h1>Leitor QrCode</h1>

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
          // Só recebe foco o painel que não tem controles focáveis.
          tabIndex={id === "camera" ? undefined : 0}
          hidden={id !== abaSelecionada}
        >
          {/* O conteúdo inativo é desmontado, para que a câmera pare ao trocar de aba. */}
          {id === abaSelecionada &&
            (id === "camera" ? (
              <TelaCamera aoLer={setCodigos} aoEnviarImagem={() => irParaAba("imagem")} />
            ) : (
              <p>A leitura de imagens ainda não está disponível.</p>
            ))}
        </div>
      ))}

      <section className="cartao" aria-labelledby="titulo-resultados">
        <h2 id="titulo-resultados">Resultados</h2>
        {/* Só esta mensagem curta é anunciada pelos leitores de tela. */}
        <p role="status">{descreverQuantidade(codigos.length)}</p>
      </section>
    </main>
  );
}
