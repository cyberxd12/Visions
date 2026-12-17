r"""Interpretação de redes Wi-Fi no formato `WIFI:T:WPA;S:MinhaRede;P:senha;;`.

Uma `\` antes de qualquer caractere o torna parte do valor, e não um separador.
"""

import re

from src.core.modelos import DadosWifi

_PREFIXO = "wifi:"
_REDE_ABERTA = "nopass"

# As alternativas de cada grupo não se sobrepõem, o que mantém a busca linear.
_ESCAPES_COMPLETOS = re.compile(r"(?:[^\\]|\\.)*", re.DOTALL)
_TRECHO = re.compile(r"(?:[^\\;]|\\.)+", re.DOTALL)
_CAMPO = re.compile(r"((?:[^\\:]|\\.)*):(.*)", re.DOTALL)
_ENTRE_ASPAS = re.compile(r'"((?:[^\\]|\\.)*)"', re.DOTALL)
_ESCAPE = re.compile(r"\\(.)", re.DOTALL)


def interpretar_wifi(texto: str) -> DadosWifi | None:
    """Extrai rede, segurança e senha; devolve `None` se não for um Wi-Fi válido."""
    # Espaços no fim ficam, pois podem pertencer ao último valor.
    conteudo = texto.lstrip().rstrip("\r\n")
    if conteudo[: len(_PREFIXO)].lower() != _PREFIXO:
        return None

    campos = _separar_campos(conteudo[len(_PREFIXO) :])
    if campos is None:
        return None

    rede = _ler_valor(campos.get("s", ""))
    if not rede:
        return None
    seguranca = _remover_escapes(campos.get("t", ""))
    if seguranca.lower() == _REDE_ABERTA:
        seguranca = ""
    senha = _ler_valor(campos.get("p", ""))
    return DadosWifi(rede, seguranca or None, senha or None)


def _separar_campos(corpo: str) -> dict[str, str] | None:
    """Separa os campos por nome em minúsculas, com os valores ainda escapados.

    Espaços em volta do nome e trechos só com espaços são ignorados.
    Devolve `None` se houver campo repetido, trecho sem `:` ou escape incompleto.
    """
    if not _ESCAPES_COMPLETOS.fullmatch(corpo):
        return None

    campos: dict[str, str] = {}
    for trecho in _TRECHO.findall(corpo):
        if trecho.isspace():
            continue
        campo = _CAMPO.fullmatch(trecho)
        if campo is None:
            return None
        nome = _remover_escapes(campo[1]).strip().lower()
        if nome in campos:
            return None
        campos[nome] = campo[2]
    return campos


def _ler_valor(valor: str) -> str:
    """Remove o par de aspas externo, se houver, e os escapes."""
    # As aspas são conferidas antes dos escapes, para distinguir as que fazem parte do valor.
    entre_aspas = _ENTRE_ASPAS.fullmatch(valor)
    return _remover_escapes(entre_aspas[1] if entre_aspas else valor)


def _remover_escapes(valor: str) -> str:
    """Troca cada `\\` seguida de um caractere pelo próprio caractere."""
    return _ESCAPE.sub(r"\1", valor)
