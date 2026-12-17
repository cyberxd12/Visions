r"""Interpretação de contatos vCard (2.1, 3.0 e 4.0).

Cada linha segue `grupo.CAMPO;PARÂMETRO=x:valor` e pode continuar nas linhas seguintes.
"""

import re
from collections.abc import Iterator

from src.core.modelos import DadosContato

_CARTAO = "vcard"
_QUOTED_PRINTABLE = ("quoted-printable", "encoding=quoted-printable")
_PREFIXO_CHARSET = "charset="
_CHARSET_PADRAO = "utf-8"

# Lista fechada: o Python também aceita codecs que não são de texto (zip) ou que geram
# caracteres inválidos (utf-7, unicode_escape), e guarda em cache cada nome desconhecido.
_CHARSET_ACEITO = re.compile(
    r"utf-?8|utf-?16(?:-?[lb]e)?|(?:us-)?ascii|latin-?1|iso-?8859-[0-9]{1,2}"
    r"|(?:windows-|cp)125[0-8]|koi8-[ru]|shift-?jis|euc-(?:jp|kr)|iso-2022-jp"
    r"|gb2312|gbk|gb18030|big5"
)

_QUEBRA = re.compile(r"\r\n?")
_FIM_DE_LINHA = re.compile(r"\n(?![ \t])")
_DOBRA = re.compile(r"\n[ \t]")
# Depois de "=", o espaço no início da linha seguinte faz parte do valor.
_DOBRA_QUOTED_PRINTABLE = re.compile(r"=(?:\n|\Z)|\n[ \t]")

# As alternativas de cada grupo não se sobrepõem, o que mantém a busca linear.
_CABECALHO = re.compile(r'((?:[^":]|"[^"]*")*):')
_PARAMETRO = re.compile(r'(?:[^";]|"[^"]*")+')
_PARTE_DO_NOME = re.compile(r"((?:[^\\;]|\\.|\\\Z)*)(?:;|\Z)", re.DOTALL)
_ITEM_DA_PARTE = re.compile(r"(?:[^\\,]|\\.|\\\Z)+", re.DOTALL)

_TRECHO_ASCII = re.compile(r"[\x00-\x7f]+")
_BYTE_CODIFICADO = re.compile(rb"=([0-9A-Fa-f]{2})")
_ESCAPE = re.compile(r"\\([,;:\\nN])")
_QUEBRAS_NO_NOME = re.compile(r"[\r\n]+")


def interpretar_contato(texto: str) -> DadosContato | None:
    """Extrai nome, telefones e e-mails; devolve `None` se não for um vCard aproveitável."""
    campos = _ler_campos(texto)
    primeiro = next(campos, None)
    if primeiro is None or not _delimita_cartao(*primeiro, "begin"):
        return None

    nome = nome_montado = ""
    telefones: list[str] = []
    emails: list[str] = []
    for campo, valor in campos:
        # Um novo BEGIN também encerra, pois o END do primeiro contato pode faltar.
        if _delimita_cartao(campo, valor, "begin", "end"):
            break
        if campo == "fn":
            nome = nome or _limpar_nome(valor)
        elif campo == "n":
            nome_montado = nome_montado or _montar_nome(valor)
        elif campo == "tel":
            telefones.append(_ler_endereco(valor, "tel:"))
        elif campo == "email":
            emails.append(_ler_endereco(valor, "mailto:"))

    contato = DadosContato(nome or nome_montado or None, _filtrar(telefones), _filtrar(emails))
    if not (contato.nome or contato.telefones or contato.emails):
        return None
    return contato


def _delimita_cartao(campo: str, valor: str, *delimitadores: str) -> bool:
    """Indica se o campo é um dos delimitadores (`BEGIN` ou `END`) de um vCard."""
    return campo in delimitadores and valor.strip().lower() == _CARTAO


def _ler_campos(texto: str) -> Iterator[tuple[str, str]]:
    """Gera o nome em minúsculas e o valor ainda escapado de cada campo.

    Reúne as linhas dobradas e ignora as malformadas.
    """
    linhas = iter(_FIM_DE_LINHA.split(_QUEBRA.sub("\n", texto.lstrip())))
    for linha in linhas:
        cabecalho = _CABECALHO.match(linha)
        if cabecalho is None:
            continue
        nome, parametros = _separar_cabecalho(_DOBRA.sub("", cabecalho[1]))
        valor = linha[cabecalho.end() :]

        if any(parametro in _QUOTED_PRINTABLE for parametro in parametros):
            partes = [valor]
            while partes[-1].endswith("=") and (seguinte := next(linhas, None)) is not None:
                partes.append(seguinte)
            valor = _DOBRA_QUOTED_PRINTABLE.sub("", "\n".join(partes))
            valor = _decodificar_quoted_printable(valor, _obter_charset(parametros))
        else:
            valor = _DOBRA.sub("", valor)
        yield nome, valor


def _separar_cabecalho(cabecalho: str) -> tuple[str, list[str]]:
    """Separa o nome do campo, sem o grupo, e os parâmetros, tudo em minúsculas."""
    nome, _, parametros = cabecalho.lower().partition(";")
    return (
        nome.rpartition(".")[2].strip(),
        [re.sub(r'[\s"]', "", parametro) for parametro in _PARAMETRO.findall(parametros)],
    )


def _obter_charset(parametros: list[str]) -> str:
    """Devolve o charset informado, ou UTF-8 se ele faltar ou não for aceito."""
    for parametro in parametros:
        if parametro.startswith(_PREFIXO_CHARSET):
            charset = parametro.removeprefix(_PREFIXO_CHARSET).replace("_", "-")
            if _CHARSET_ACEITO.fullmatch(charset):
                return charset
    return _CHARSET_PADRAO


def _decodificar_quoted_printable(valor: str, charset: str) -> str:
    """Converte os bytes `=XX` em texto, mantendo os caracteres que já não são ASCII."""

    def decodificar(trecho: re.Match[str]) -> str:
        conteudo = _BYTE_CODIFICADO.sub(
            lambda byte: bytes.fromhex(byte[1].decode("ascii")), trecho[0].encode("ascii")
        )
        try:
            return conteudo.decode(charset, "replace")
        except LookupError:
            # O padrão aceita números que não existem, como iso-8859-99.
            return conteudo.decode(_CHARSET_PADRAO, "replace")

    return _TRECHO_ASCII.sub(decodificar, valor)


def _montar_nome(valor: str) -> str:
    """Monta o nome na ordem de leitura a partir do campo `N`."""
    # A separação vem antes da remoção dos escapes, para distinguir os que fazem parte do valor.
    partes = [
        " ".join(filter(None, map(_limpar_nome, _ITEM_DA_PARTE.findall(parte))))
        for parte in _PARTE_DO_NOME.findall(valor)
    ]
    sobrenome, nome, meio, prefixo, sufixo = (partes + [""] * 5)[:5]
    return " ".join(filter(None, (prefixo, nome, meio, sobrenome, sufixo)))


def _limpar_nome(valor: str) -> str:
    """Remove os escapes e troca quebras de linha por espaço."""
    return _QUEBRAS_NO_NOME.sub(" ", _remover_escapes(valor)).strip()


def _ler_endereco(valor: str, prefixo: str) -> str:
    """Remove os escapes e o prefixo de URI, se houver."""
    endereco = _remover_escapes(valor).strip()
    if endereco[: len(prefixo)].lower() == prefixo:
        endereco = endereco[len(prefixo) :].strip()
    return endereco


def _filtrar(valores: list[str]) -> tuple[str, ...]:
    """Remove valores vazios e repetidos, mantendo a ordem."""
    return tuple(dict.fromkeys(filter(None, valores)))


def _remover_escapes(valor: str) -> str:
    """Remove os escapes do vCard; `\\` seguida de outro caractere fica como está."""
    return _ESCAPE.sub(lambda escape: "\n" if escape[1] in "nN" else escape[1], valor)
