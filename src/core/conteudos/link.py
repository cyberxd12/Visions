"""Interpretação de links, sem nunca acessar o endereço.

O domínio mostrado precisa ser o mesmo que o navegador abriria; na dúvida, o link é recusado.
"""

import re
from ipaddress import IPv4Address, IPv6Address
from unicodedata import category
from urllib.parse import urlsplit

import idna

from src.core.modelos import DadosLink

_ESQUEMAS = ("http", "https")
_PREFIXO_PUNYCODE = "xn--"

# O sublinhado não é padrão em domínios, mas os navegadores o aceitam.
_DOMINIO_ASCII = re.compile(r"(?=.{1,253}\.?\Z)[a-z0-9_-]{1,63}(?:\.[a-z0-9_-]{1,63})*\.?")
_ROTULO_NUMERICO = re.compile(r"[0-9]+|0x[0-9a-f]*")


def interpretar_link(texto: str) -> DadosLink | None:
    """Extrai os dados de um link http ou https; devolve `None` se não for um link válido."""
    endereco = texto.strip()
    # O urlsplit remove quebras de linha e tabulações em silêncio, e caracteres de formatação
    # (Cf) são invisíveis e podem embaralhar o endereço na tela.
    if any(caractere.isspace() or category(caractere) in ("Cc", "Cf") for caractere in endereco):
        return None

    try:
        partes = urlsplit(endereco)
        # O navegador trata "\" como "/", e o domínio aberto seria outro.
        if partes.scheme not in _ESQUEMAS or "\\" in partes.netloc:
            return None
        # A leitura da porta gera ValueError se ela for inválida.
        _ = partes.port
        dominio, dominio_punycode = _converter_dominio(_extrair_dominio(partes.netloc))
    except ValueError:
        return None
    return DadosLink(endereco, dominio, dominio_punycode)


def _extrair_dominio(autoridade: str) -> str:
    """Separa o domínio de usuário, senha e porta, mantendo os colchetes do IPv6.

    Não usa `.hostname`, que passa o domínio por `lower()`: "Σ" no fim de uma palavra vira
    "ς", enquanto os navegadores usam "σ", e o domínio seria outro.
    """
    servidor = autoridade.rpartition("@")[2]
    if servidor.startswith("["):
        return servidor.partition("]")[0] + "]"
    return servidor.partition(":")[0]


def _converter_dominio(dominio: str) -> tuple[str, str | None]:
    """Valida o domínio e devolve as formas legível e punycode, esta só se for internacional.

    Gera `ValueError` (do qual `IDNAError` deriva) se o domínio for inválido.
    """
    if dominio.startswith("["):
        if "%" in dominio:
            raise ValueError("IPv6 com zona não é aceito.")
        return f"[{IPv6Address(dominio[1:-1])}]", None

    if not dominio.isascii() or _tem_punycode(dominio.lower()):
        # O codec nativo "idna" segue a norma antiga, que troca "ß" por "ss".
        dominio = idna.encode(dominio, uts46=True).decode("ascii")
    dominio = dominio.lower()

    if not _DOMINIO_ASCII.fullmatch(dominio):
        raise ValueError("Domínio inválido.")

    # Navegadores convertem em IP qualquer domínio terminado em número, como "0x7f.1".
    sem_ponto_final = dominio.removesuffix(".")
    if _ROTULO_NUMERICO.fullmatch(sem_ponto_final.rpartition(".")[2]):
        return str(IPv4Address(sem_ponto_final)), None

    if _tem_punycode(dominio):
        return idna.decode(dominio), dominio
    return dominio, None


def _tem_punycode(dominio: str) -> bool:
    """Indica se algum rótulo do domínio, já em minúsculas, está em punycode."""
    return any(rotulo.startswith(_PREFIXO_PUNYCODE) for rotulo in dominio.split("."))
