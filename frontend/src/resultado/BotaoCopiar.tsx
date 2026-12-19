import { useRef, useState } from "react";

type Props = {
  /** Copiado exatamente como está. */
  texto: string;
  rotulo: string;
  /** Deve conter o rótulo e distinguir o botão de outros iguais na tela. */
  nomeAcessivel: string;
  avisoSucesso: string;
  /** Deve dizer onde selecionar o texto; o padrão supõe que ele está visível acima do botão. */
  avisoFalha?: string;
};

/** Botão de copiar e seu aviso. O texto precisa estar na tela, para a cópia manual. */
export function BotaoCopiar({
  texto,
  rotulo,
  nomeAcessivel,
  avisoSucesso,
  avisoFalha = "Não foi possível copiar. Selecione o texto acima e copie.",
}: Props) {
  const [copia, setCopia] = useState<{ tentativa: number; copiou: boolean } | null>(null);
  const refTentativa = useRef(0);

  async function copiar() {
    const tentativa = ++refTentativa.current;
    setCopia(null);
    let copiou = true;
    try {
      // Fora de HTTPS, `clipboard` não existe, e o acesso também cai no `catch`.
      await navigator.clipboard.writeText(texto);
    } catch {
      copiou = false;
    }
    // Só vale o resultado do último clique.
    if (tentativa === refTentativa.current) setCopia({ tentativa, copiou });
  }

  return (
    <>
      <div className="acoes">
        <button
          type="button"
          className="botao"
          aria-label={nomeAcessivel}
          onClick={() => void copiar()}
        >
          {rotulo}
        </button>
      </div>

      {/* Sem `role="status"`, reservado à contagem. A chave faz um aviso repetido ser anunciado. */}
      <div aria-live="polite">
        {copia && (
          <p key={copia.tentativa} className="aviso">
            {copia.copiou ? avisoSucesso : avisoFalha}
          </p>
        )}
      </div>
    </>
  );
}
