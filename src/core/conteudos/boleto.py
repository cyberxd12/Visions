"""Interpretação do código de barras de boletos, que tem sempre 44 dígitos."""

import re
from itertools import cycle

from src.config.constants import TAMANHO_ITF_BOLETO
from src.core.modelos import DadosBoleto

# `[0-9]` em vez de `\d`, que aceita dígitos Unicode.
_CODIGO = re.compile(rf"[0-9]{{{TAMANHO_ITF_BOLETO}}}")
_INICIO_CONTA_CONSUMO = "8"
_POSICAO_DIGITO_GERAL_BANCARIO = 4
_POSICAO_DIGITO_GERAL_CONSUMO = 3


def interpretar_boleto(texto: str) -> DadosBoleto | None:
    """Valida o código e monta a linha digitável; devolve `None` se não houver 44 dígitos.

    A linha tem 47 dígitos no boleto bancário e 48 na conta de consumo. Se o dígito geral não
    conferir, ou se a conta de consumo não indicar um módulo conhecido, devolve só o código.
    """
    codigo = texto.strip()
    if not _CODIGO.fullmatch(codigo):
        return None
    if codigo.startswith(_INICIO_CONTA_CONSUMO):
        return DadosBoleto(codigo, _montar_linha_consumo(codigo))
    return DadosBoleto(codigo, _montar_linha_bancaria(codigo))


def _montar_linha_consumo(codigo: str) -> str | None:
    """Monta os 48 dígitos da linha da conta de consumo, sem separadores.

    Devolve `None` se o módulo for desconhecido ou se o dígito geral não conferir.
    """
    # O terceiro dígito indica o módulo usado em todos os verificadores.
    match codigo[2]:
        case "6" | "7":
            calcular_digito = _calcular_modulo_10
        case "8" | "9":
            calcular_digito = _calcular_modulo_11_consumo
        case _:
            return None
    digito_geral, outros = _separar_digito_geral(codigo, _POSICAO_DIGITO_GERAL_CONSUMO)
    if digito_geral != calcular_digito(outros):
        return None
    blocos = (codigo[inicio : inicio + 11] for inicio in range(0, TAMANHO_ITF_BOLETO, 11))
    return "".join(bloco + calcular_digito(bloco) for bloco in blocos)


def _montar_linha_bancaria(codigo: str) -> str | None:
    """Monta os 47 dígitos da linha do boleto bancário, sem pontos nem espaços.

    Devolve `None` se o dígito geral não conferir.
    """
    digito_geral, outros = _separar_digito_geral(codigo, _POSICAO_DIGITO_GERAL_BANCARIO)
    if digito_geral != _calcular_modulo_11_bancario(outros):
        return None
    campos = (codigo[:4] + codigo[19:24], codigo[24:34], codigo[34:])
    com_digito = "".join(campo + _calcular_modulo_10(campo) for campo in campos)
    return com_digito + codigo[_POSICAO_DIGITO_GERAL_BANCARIO:19]


def _separar_digito_geral(codigo: str, posicao: int) -> tuple[str, str]:
    """Separa o dígito geral dos outros 43."""
    return codigo[posicao], codigo[:posicao] + codigo[posicao + 1 :]


def _calcular_modulo_11_bancario(digitos: str) -> str:
    """Calcula o dígito geral do boleto bancário, em que 10 e 11 viram 1."""
    digito = 11 - _calcular_resto_modulo_11(digitos)
    return str(digito if digito < 10 else 1)


def _calcular_modulo_11_consumo(digitos: str) -> str:
    """Calcula o dígito verificador da conta de consumo, em que 10 e 11 viram 0."""
    digito = 11 - _calcular_resto_modulo_11(digitos)
    return str(digito if digito < 10 else 0)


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
