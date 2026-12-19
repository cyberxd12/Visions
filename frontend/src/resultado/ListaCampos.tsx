import { BotaoCopiar } from "./BotaoCopiar";
import { ExplicacaoOcultos, marcarOcultos } from "./TextoLido";

/** Dados de Wi-Fi interpretados pela API, com os nomes do JSON. */
export type DadosWifi = {
  rede: string;
  seguranca: string | null;
  senha: string | null;
};

/** Dados de contato interpretados pela API, com os nomes do JSON. */
export type DadosContato = {
  nome: string | null;
  telefones: string[];
  emails: string[];
};

export type Campo = {
  rotulo: string;
  /** Um campo sem valores não é mostrado. */
  valores: (string | null)[];
  /** Textos do botão de copiar; sem eles, o campo não é copiável. */
  copia?: { rotulo: string; nomeAcessivel: string; avisoSucesso: string };
};

/** Mostra os valores só como texto, um embaixo do outro. */
export function ListaCampos({ campos }: { campos: Campo[] }) {
  const preenchidos = campos
    .map(({ valores, ...campo }) => ({
      ...campo,
      valores: valores
        .filter((valor) => valor !== null)
        .map((valor) => ({ valor, ...marcarOcultos(valor) })),
    }))
    .filter(({ valores }) => valores.length > 0);

  return (
    // Sem moldura própria: aparece dentro do cartão do código.
    <div className="detalhes-resultado">
      <dl className="lista-campos">
        {preenchidos.map(({ rotulo, valores, copia }) => (
          <div key={rotulo}>
            <dt>{rotulo}</dt>
            {valores.map(({ valor, partes }, indice) => (
              <dd key={indice}>
                <bdi>{partes}</bdi>
                {copia && <BotaoCopiar texto={valor} {...copia} />}
              </dd>
            ))}
          </div>
        ))}
      </dl>
      {preenchidos.some(({ valores }) => valores.some(({ temOcultos }) => temOcultos)) && (
        <ExplicacaoOcultos />
      )}
    </div>
  );
}

export function ResultadoWifi({
  dados: { rede, seguranca, senha },
  numero,
}: {
  dados: DadosWifi;
  /** Número do cartão; distingue os botões de dois códigos da mesma rede. */
  numero: number;
}) {
  return (
    <ListaCampos
      campos={[
        { rotulo: "Rede", valores: [rede] },
        { rotulo: "Segurança", valores: [seguranca] },
        {
          rotulo: "Senha",
          valores: [senha],
          copia: {
            rotulo: "Copiar senha",
            // A rede e o número distinguem os botões, mesmo com dois códigos da mesma rede.
            nomeAcessivel: `Copiar senha da rede ${rede} (código ${numero})`,
            avisoSucesso: "Senha copiada.",
          },
        },
      ]}
    />
  );
}

export function ResultadoContato({ dados: { nome, telefones, emails } }: { dados: DadosContato }) {
  return (
    <ListaCampos
      campos={[
        { rotulo: "Nome", valores: [nome] },
        { rotulo: "Telefones", valores: telefones },
        { rotulo: "E-mails", valores: emails },
      ]}
    />
  );
}
