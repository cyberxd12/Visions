"""Interpretação de cobranças no formato EMV do código Pix copia e cola.

Cada campo tem identificador de 2 dígitos, tamanho de 2 dígitos e valor, em sequência.
Alguns valores, como os que identificam o Pix, trazem outros campos no mesmo formato.
"""

import binascii
import re
from decimal import Decimal

from src.core.modelos import DadosPix

_CAMPOS_DE_CONTA = range(26, 52)
_SUBCAMPO_IDENTIFICADOR = "00"
_IDENTIFICADOR_PIX = "br.gov.bcb.pix"

_CAMPO_MOEDA = "53"
_CAMPO_VALOR = "54"
_CAMPO_RECEBEDOR = "59"
_CAMPO_CIDADE = "60"
_CODIGO_REAL = "986"

_CAMPO_CRC = "63"
_TAMANHO_CRC = 4
_CRC_INICIAL = 0xFFFF

# `[0-9]` em vez de `\d`, que aceita dígitos Unicode.
_CABECALHO = re.compile(r"([0-9]{2})([0-9]{2})")
_VALOR = re.compile(r"[0-9]+(?:\.[0-9]{1,2})?")


def interpretar_pix(texto: str) -> DadosPix | None:
    """Extrai recebedor, cidade e valor; devolve `None` se não for um Pix válido."""
    campos = ler_campos_emv(texto)
    if campos is None or not _identifica_pix(campos):
        return None
    if campos.get(_CAMPO_MOEDA, _CODIGO_REAL) != _CODIGO_REAL:
        return None

    recebedor = campos.get(_CAMPO_RECEBEDOR, "").strip()
    cidade = campos.get(_CAMPO_CIDADE, "").strip()
    valor = _ler_valor(campos.get(_CAMPO_VALOR, "0"))
    if not recebedor or not cidade or valor is None:
        return None
    # Zero indica que o valor não foi informado.
    return DadosPix(recebedor, cidade, valor or None)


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


def _identifica_pix(campos: dict[str, str]) -> bool:
    """Indica se algum campo de conta traz o identificador do Pix."""
    for numero in _CAMPOS_DE_CONTA:
        subcampos = _separar_campos(campos.get(str(numero), ""))
        if subcampos and subcampos.get(_SUBCAMPO_IDENTIFICADOR, "").lower() == _IDENTIFICADOR_PIX:
            return True
    return False


def _ler_valor(texto: str) -> Decimal | None:
    """Converte o valor em decimal, ou devolve `None` se o formato for inválido."""
    return Decimal(texto) if _VALOR.fullmatch(texto) else None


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
