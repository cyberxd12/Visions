"""Leitura dos campos EMV do código Pix copia e cola.

Cada campo tem identificador de 2 dígitos, tamanho de 2 dígitos e valor, em sequência.
"""

import binascii
import re

_CAMPO_CRC = "63"
_TAMANHO_CRC = 4
_CRC_INICIAL = 0xFFFF

# `[0-9]` em vez de `\d`, que aceita dígitos Unicode.
_CABECALHO = re.compile(r"([0-9]{2})([0-9]{2})")


def ler_campos_emv(texto: str) -> dict[str, str] | None:
    """Devolve os valores por identificador, ou `None` se o código ou o CRC for inválido."""
    codigo = texto.strip()
    campos = _separar_campos(codigo)
    if not campos or next(reversed(campos)) != _CAMPO_CRC:
        return None

    crc = campos[_CAMPO_CRC]
    if len(crc) != _TAMANHO_CRC or crc.upper() != _calcular_crc(codigo[:-_TAMANHO_CRC]):
        return None
    return campos


def _separar_campos(texto: str) -> dict[str, str] | None:
    """Separa os campos de um nível, sem exigir CRC; texto vazio resulta em dicionário vazio.

    Devolve `None` se houver campo malformado, incompleto ou repetido.
    """
    campos: dict[str, str] = {}
    posicao = 0
    while posicao < len(texto):
        cabecalho = _CABECALHO.match(texto, posicao)
        if cabecalho is None or cabecalho[1] in campos:
            return None
        inicio = cabecalho.end()
        posicao = inicio + int(cabecalho[2])
        if posicao > len(texto):
            return None
        campos[cabecalho[1]] = texto[inicio:posicao]
    return campos


def _calcular_crc(texto: str) -> str | None:
    """Calcula o CRC16 em hexadecimal maiúsculo; `None` se o texto não couber em UTF-8."""
    try:
        dados = texto.encode("utf-8")
    except UnicodeEncodeError:  # surrogate isolado
        return None
    return f"{binascii.crc_hqx(dados, _CRC_INICIAL):04X}"
