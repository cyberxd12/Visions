"""Schemas de entrada e saída da API."""

from decimal import Decimal
from enum import StrEnum

from pydantic import AliasPath, BaseModel, ConfigDict, Field

from src.config.constants import LIMITE_CARACTERES_TEXTO, LIMITE_CODIGOS_ENVIO, FormatoCodigo
from src.core.modelos import TipoConteudo


class _SchemaConteudo(BaseModel):
    """Base dos schemas com conteúdo lido, que pode trazer senhas e dados pessoais.

    O conteúdo não aparece em `repr`, `str` nem na mensagem de `ValidationError`.
    """

    model_config = ConfigDict(from_attributes=True, hide_input_in_errors=True)

    def __repr_args__(self) -> list[tuple[str | None, object]]:
        return []


class EntradaTexto(_SchemaConteudo):
    """Texto e formato de um código lido pela câmera."""

    model_config = ConfigDict(extra="forbid")

    texto: str = Field(min_length=1, max_length=LIMITE_CARACTERES_TEXTO)
    formato: FormatoCodigo


class EntradaTextos(_SchemaConteudo):
    """Códigos lidos pela câmera e enviados juntos."""

    model_config = ConfigDict(extra="forbid")

    codigos: list[EntradaTexto] = Field(min_length=1, max_length=LIMITE_CODIGOS_ENVIO)


# Nos schemas de dados, os opcionais não têm valor padrão: são sempre enviados, e a união
# em `Leitura` não confunde os tipos.


class SaidaLink(_SchemaConteudo):
    """Dados de um link."""

    endereco: str
    dominio: str
    dominio_punycode: str | None


class SaidaWifi(_SchemaConteudo):
    """Dados de acesso a uma rede Wi-Fi."""

    rede: str
    seguranca: str | None
    senha: str | None


class SaidaContato(_SchemaConteudo):
    """Dados de um cartão de contato."""

    nome: str | None
    telefones: list[str]
    emails: list[str]


class SaidaPix(_SchemaConteudo):
    """Dados de uma cobrança Pix; `valor` vira texto no JSON."""

    recebedor: str
    cidade: str
    valor: Decimal | None


class SaidaBoleto(_SchemaConteudo):
    """Dados de um boleto."""

    codigo: str
    linha_digitavel: str | None


class Leitura(_SchemaConteudo):
    """Código lido e interpretado, criado a partir de `ConteudoInterpretado`."""

    texto: str = Field(validation_alias=AliasPath("codigo", "texto"))
    formato: FormatoCodigo = Field(validation_alias=AliasPath("codigo", "formato"))
    tipo: TipoConteudo
    dados: SaidaLink | SaidaWifi | SaidaContato | SaidaPix | SaidaBoleto | None


class RespostaLeituras(_SchemaConteudo):
    """Códigos lidos, na resposta das rotas de leitura."""

    leituras: list[Leitura]


class CodigoErro(StrEnum):
    """Códigos de erro da API."""

    ENTRADA_INVALIDA = "entrada_invalida"
    IMAGEM_GRANDE = "imagem_grande"
    TIPO_NAO_ACEITO = "tipo_nao_aceito"
    IMAGEM_INVALIDA = "imagem_invalida"
    NAO_ENCONTRADO = "nao_encontrado"
    METODO_NAO_PERMITIDO = "metodo_nao_permitido"
    ERRO_INTERNO = "erro_interno"


class RespostaErro(BaseModel):
    """Corpo das respostas de erro."""

    codigo: CodigoErro
    mensagem: str
