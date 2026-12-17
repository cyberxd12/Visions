"""Identificação do tipo de conteúdo de um código lido."""

from src.config.constants import FormatoCodigo
from src.core.conteudos.boleto import interpretar_boleto
from src.core.conteudos.contato import interpretar_contato
from src.core.conteudos.link import interpretar_link
from src.core.conteudos.pix import interpretar_pix
from src.core.conteudos.wifi import interpretar_wifi
from src.core.modelos import CodigoDecodificado, ConteudoInterpretado

# Testados nesta ordem; vale o primeiro que reconhecer o conteúdo.
_INTERPRETADORES_GERAIS = (
    interpretar_link,
    interpretar_wifi,
    interpretar_contato,
    interpretar_pix,
)


def interpretar_conteudo(codigo: CodigoDecodificado) -> ConteudoInterpretado:
    """Extrai os dados do código lido; conteúdo não reconhecido fica como texto puro."""
    # Só o ITF indica boleto: a chave de nota fiscal, em Code 128, também tem 44 dígitos.
    if codigo.formato is FormatoCodigo.ITF:
        return ConteudoInterpretado(codigo, interpretar_boleto(codigo.texto))

    for interpretar in _INTERPRETADORES_GERAIS:
        dados = interpretar(codigo.texto)
        if dados is not None:
            return ConteudoInterpretado(codigo, dados)
    return ConteudoInterpretado(codigo)
