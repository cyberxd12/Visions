"""Modelos de resultado do core: código decodificado e conteúdo interpretado.

As dataclasses usam `repr=False` de propósito: o conteúdo lido pode trazer senhas e
dados pessoais, que não devem aparecer em logs ou mensagens de erro.
"""

from dataclasses import dataclass
from decimal import Decimal
from enum import StrEnum
from typing import ClassVar

from src.config.constants import FormatoCodigo


class TipoConteudo(StrEnum):
    """Tipos de conteúdo reconhecidos na interpretação."""

    TEXTO = "texto"
    LINK = "link"
    WIFI = "wifi"
    CONTATO = "contato"
    PIX = "pix"
    BOLETO = "boleto"


class ErroImagemInvalida(Exception):
    """O arquivo não pode ser lido como imagem aceita.

    Imagem válida sem nenhum código não é erro: resulta em lista vazia.
    """


@dataclass(frozen=True, slots=True, repr=False)
class CodigoDecodificado:
    """Texto e formato de um código lido, ainda sem interpretação."""

    texto: str
    formato: FormatoCodigo


@dataclass(frozen=True, slots=True, repr=False)
class DadosLink:
    """Link lido, que nunca é acessado pelo core."""

    tipo: ClassVar[TipoConteudo] = TipoConteudo.LINK

    endereco: str
    dominio: str
    # Preenchido quando o domínio é internacional.
    dominio_punycode: str | None = None


@dataclass(frozen=True, slots=True, repr=False)
class DadosWifi:
    """Dados de acesso a uma rede Wi-Fi."""

    tipo: ClassVar[TipoConteudo] = TipoConteudo.WIFI

    rede: str
    seguranca: str | None = None
    senha: str | None = None


@dataclass(frozen=True, slots=True, repr=False)
class DadosContato:
    """Dados de um cartão de contato."""

    tipo: ClassVar[TipoConteudo] = TipoConteudo.CONTATO

    nome: str | None = None
    telefones: tuple[str, ...] = ()
    emails: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True, repr=False)
class DadosPix:
    """Dados de uma cobrança Pix."""

    tipo: ClassVar[TipoConteudo] = TipoConteudo.PIX

    recebedor: str
    cidade: str
    # None: valor não informado no código.
    valor: Decimal | None = None


@dataclass(frozen=True, slots=True, repr=False)
class DadosBoleto:
    """Dados de um boleto."""

    tipo: ClassVar[TipoConteudo] = TipoConteudo.BOLETO

    codigo: str
    # None: o código não passou na validação.
    linha_digitavel: str | None = None


type DadosConteudo = DadosLink | DadosWifi | DadosContato | DadosPix | DadosBoleto


@dataclass(frozen=True, slots=True, repr=False)
class ConteudoInterpretado:
    """Código lido com os dados extraídos; sem dados, é texto simples."""

    codigo: CodigoDecodificado
    dados: DadosConteudo | None = None

    @property
    def tipo(self) -> TipoConteudo:
        """Tipo dos dados extraídos, ou TEXTO quando não há dados."""
        return self.dados.tipo if self.dados is not None else TipoConteudo.TEXTO
