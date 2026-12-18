import { useId } from "react";

/** Link interpretado pela API, com os nomes do JSON. */
export type DadosLink = {
  endereco: string;
  dominio: string;
  dominio_punycode: string | null;
};

type Props = {
  dados: DadosLink;
};

/** Devolve o endereço só se for seguro oferecer o link: http ou https, e no domínio mostrado. */
function obterUrlSegura({ endereco, dominio, dominio_punycode }: DadosLink): URL | null {
  let url: URL;
  try {
    url = new URL(endereco);
  } catch {
    return null;
  }
  const esquemaAceito = url.protocol === "http:" || url.protocol === "https:";
  // A comparação é exata de propósito: normalizar o domínio da API poderia esconder uma divergência.
  return esquemaAceito && url.hostname === (dominio_punycode ?? dominio) ? url : null;
}

export function ResultadoLink({ dados }: Props) {
  const idDestino = useId();
  const url = obterUrlSegura(dados);

  return (
    <div className="resultado">
      <p id={idDestino}>
        Site de destino:{" "}
        <strong className="dominio" dir="ltr">
          {dados.dominio}
        </strong>
      </p>
      {dados.dominio_punycode && (
        <p>
          Forma técnica (punycode): <bdi dir="ltr">{dados.dominio_punycode}</bdi>
        </p>
      )}

      {/* Recebe foco para que um endereço longo possa ser rolado pelo teclado. */}
      <div className="conteudo-lido" role="group" aria-label="Endereço completo" tabIndex={0}>
        <bdi dir="ltr">{dados.endereco}</bdi>
      </div>

      {url?.protocol === "http:" && (
        <p className="aviso">Conexão sem criptografia: não informe senhas nem dados pessoais.</p>
      )}
      {url ? (
        <div className="acoes">
          {/* `url.href` é o endereço conferido; o texto original poderia ser lido como relativo. */}
          <a
            className="botao"
            href={url.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby={idDestino}
          >
            Abrir link em nova aba
          </a>
        </div>
      ) : (
        <p className="aviso">Por segurança, este endereço não pode ser aberto por aqui.</p>
      )}
    </div>
  );
}
