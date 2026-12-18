import { useState, type KeyboardEvent } from "react";

const ABAS = [
  {
    id: "camera",
    nome: "Câmera",
    textoProvisorio: "A leitura pela câmera ainda não está disponível.",
  },
  {
    id: "imagem",
    nome: "Imagem",
    textoProvisorio: "A leitura de imagens ainda não está disponível.",
  },
] as const;

type IdAba = (typeof ABAS)[number]["id"];

export function App() {
  const [abaSelecionada, setAbaSelecionada] = useState<IdAba>("camera");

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
    const { id } = ABAS[destino];
    setAbaSelecionada(id);
    document.getElementById(`aba-${id}`)?.focus();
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

      {ABAS.map(({ id, textoProvisorio }) => (
        <div
          key={id}
          role="tabpanel"
          id={`painel-${id}`}
          className="cartao"
          aria-labelledby={`aba-${id}`}
          tabIndex={0}
          hidden={id !== abaSelecionada}
        >
          {/* O conteúdo inativo é desmontado, para que a câmera pare ao trocar de aba. */}
          {id === abaSelecionada && <p>{textoProvisorio}</p>}
        </div>
      ))}

      <section className="cartao" aria-labelledby="titulo-resultados">
        <h2 id="titulo-resultados">Resultados</h2>
        {/* Só esta mensagem curta é anunciada pelos leitores de tela. */}
        <p role="status">Nenhum código lido ainda.</p>
      </section>
    </main>
  );
}
