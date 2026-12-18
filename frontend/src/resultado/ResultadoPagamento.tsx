import { ListaCampos } from "./ListaCampos";

/** Dados de Pix interpretados pela API, com os nomes do JSON. */
export type DadosPix = {
  recebedor: string;
  cidade: string;
  /** Decimal em texto, com ponto e até 2 casas. */
  valor: string | null;
};

/** Dados de boleto interpretados pela API, com os nomes do JSON. */
export type DadosBoleto = {
  codigo: string;
  linha_digitavel: string | null;
};

/** Formata em reais sem passar por `number`, que arredondaria valores grandes. */
function formatarReais(valor: string): string {
  const partes = /^(\d+)(?:\.(\d{1,2}))?$/.exec(valor);
  // Um texto inesperado aparece como veio.
  if (!partes) return valor;
  const [, reais, centavos = ""] = partes;
  return `R$\u00A0${BigInt(reais).toLocaleString("pt-BR")},${centavos.padEnd(2, "0")}`;
}

export function ResultadoPix({ dados: { recebedor, cidade, valor } }: { dados: DadosPix }) {
  return (
    <div className="resultado">
      <ListaCampos
        campos={[
          { rotulo: "Recebedor", valores: [recebedor] },
          {
            rotulo: "Valor",
            valores: [valor === null ? "Não informado no código" : formatarReais(valor)],
          },
          { rotulo: "Cidade", valores: [cidade] },
        ]}
      />
      <p className="aviso">
        Antes de pagar, confira o recebedor e o valor no aplicativo do seu banco. Os dados acima
        foram escritos por quem gerou o código.
      </p>
    </div>
  );
}

export function ResultadoBoleto({ dados: { codigo, linha_digitavel } }: { dados: DadosBoleto }) {
  return (
    <div className="resultado">
      <ListaCampos
        campos={[
          { rotulo: "Código", valores: [codigo] },
          {
            rotulo: "Linha digitável",
            valores: [linha_digitavel],
            copia: {
              rotulo: "Copiar linha digitável",
              // Com menos dígitos, parcelas de mesmo valor teriam botões com o mesmo nome.
              nomeAcessivel: `Copiar linha digitável com final ${linha_digitavel?.slice(-14)}`,
              avisoSucesso: "Linha digitável copiada.",
            },
          },
        ]}
      />
      {linha_digitavel === null && (
        <p className="aviso">
          A linha digitável não é mostrada porque o código não passou na validação. Tente ler de
          novo ou confira o número impresso no boleto.
        </p>
      )}
    </div>
  );
}
