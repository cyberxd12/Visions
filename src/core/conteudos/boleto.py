"""Interpretação do código de barras de boletos, que tem sempre 44 dígitos."""

import re
from itertools import cycle

from src.core.modelos import DadosBoleto

# `[0-9]` em vez de `\d`, que aceita dígitos Unicode.
_CODIGO = re.compile(r"[0-9]{44}")
_INICIO_CONTA_CONSUMO = "8"
_POSICAO_DIGITO_GERAL = 4


def interpretar_boleto(texto: str) -> DadosBoleto | None:
    """Valida o código e monta a linha digitável; devolve `None` se não houver 44 dígitos.

    Se o dígito geral não conferir, ou se for conta de consumo, devolve só o código.
    """
    codigo = texto.strip()
    if not _CODIGO.fullmatch(codigo):
        return None
    if codigo.startswith(_INICIO_CONTA_CONSUMO) or not _digito_geral_confere(codigo):
        return DadosBoleto(codigo)
    return DadosBoleto(codigo, _montar_linha_bancaria(codigo))


def _digito_geral_confere(codigo: str) -> bool:
    """Compara o dígito geral do boleto bancário com o calculado sobre os outros 43."""
    outros = codigo[:_POSICAO_DIGITO_GERAL] + codigo[_POSICAO_DIGITO_GERAL + 1 :]
    digito = 11 - _calcular_resto_modulo_11(outros)
    # No boleto bancário, 10 e 11 viram 1; o resultado nunca é 0, pois o resto vai até 10.
    return codigo[_POSICAO_DIGITO_GERAL] == str(digito if digito < 10 else 1)


def _montar_linha_bancaria(codigo: str) -> str:
    """Monta os 47 dígitos da linha digitável, sem pontos nem espaços."""
    campos = (codigo[:4] + codigo[19:24], codigo[24:34], codigo[34:])
    com_digito = "".join(campo + _calcular_modulo_10(campo) for campo in campos)
    return com_digito + codigo[_POSICAO_DIGITO_GERAL:19]


def _calcular_modulo_10(digitos: str) -> str:
    """Calcula o dígito verificador com pesos 2 e 1, da direita para a esquerda."""
    produtos = (int(digito) * peso for digito, peso in zip(reversed(digitos), cycle((2, 1))))
    soma = sum(sum(divmod(produto, 10)) for produto in produtos)
    return str(-soma % 10)


def _calcular_resto_modulo_11(digitos: str) -> int:
    """Calcula o resto da soma com pesos de 2 a 9, da direita para a esquerda.

    A conversão do resto em dígito varia conforme o tipo de boleto.
    """
    pesos = cycle(range(2, 10))
    return sum(int(digito) * peso for digito, peso in zip(reversed(digitos), pesos)) % 11
