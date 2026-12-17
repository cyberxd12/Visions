"""Testes dos modelos de resultado do core."""

import subprocess
import sys
from dataclasses import FrozenInstanceError, fields
from decimal import Decimal
from pathlib import Path

import pytest

from src.config.constants import FormatoCodigo
from src.core.modelos import (
    CodigoDecodificado,
    ConteudoInterpretado,
    DadosBoleto,
    DadosContato,
    DadosLink,
    DadosPix,
    DadosWifi,
    TipoConteudo,
)

RAIZ_PROJETO = Path(__file__).resolve().parents[2]

CODIGO = CodigoDecodificado(texto="conteúdo fictício", formato=next(iter(FormatoCodigo)))
LINK = DadosLink(
    endereco="https://exemplo.test/pagina",
    dominio="exemplo.test",
    dominio_punycode="xn--exmplo-cva.test",
)
WIFI = DadosWifi(rede="Rede Fictícia", seguranca="WPA", senha="senha-ficticia")
CONTATO = DadosContato(
    nome="Pessoa Fictícia",
    telefones=("0000-0000",),
    emails=("pessoa@exemplo.test",),
)
PIX = DadosPix(recebedor="Loja Fictícia", cidade="Cidade Exemplo", valor=Decimal("12.34"))
BOLETO = DadosBoleto(codigo="codigo-ficticio", linha_digitavel="linha-ficticia")

MODELOS = [CODIGO, LINK, WIFI, CONTATO, PIX, BOLETO, ConteudoInterpretado(CODIGO, WIFI)]


def nome_da_classe(valor: object) -> str:
    """Identifica cada caso parametrizado sem expor o conteúdo."""
    return type(valor).__name__


def textos_do_modelo(modelo: object) -> list[str]:
    """Reúne os valores dos campos do modelo, inclusive os aninhados."""
    textos: list[str] = []
    for campo in fields(modelo):
        valor = getattr(modelo, campo.name)
        if hasattr(valor, "__dataclass_fields__"):
            textos += textos_do_modelo(valor)
        elif isinstance(valor, tuple):
            textos += valor
        else:
            textos.append(str(valor))
    return textos


@pytest.mark.parametrize(
    ("dados", "tipo_esperado"),
    [
        pytest.param(None, TipoConteudo.TEXTO, id="sem_dados"),
        pytest.param(LINK, TipoConteudo.LINK, id="link"),
        pytest.param(WIFI, TipoConteudo.WIFI, id="wifi"),
        pytest.param(CONTATO, TipoConteudo.CONTATO, id="contato"),
        pytest.param(PIX, TipoConteudo.PIX, id="pix"),
        pytest.param(BOLETO, TipoConteudo.BOLETO, id="boleto"),
    ],
)
def test_tipo_corresponde_aos_dados_e_codigo_original_acompanha(dados, tipo_esperado):
    conteudo = ConteudoInterpretado(codigo=CODIGO, dados=dados)

    assert conteudo.tipo is tipo_esperado
    assert conteudo.codigo is CODIGO
    assert conteudo.dados is dados


@pytest.mark.parametrize("modelo", MODELOS, ids=nome_da_classe)
def test_modelos_sao_imutaveis(modelo):
    for campo in fields(modelo):
        with pytest.raises(FrozenInstanceError):
            setattr(modelo, campo.name, None)


@pytest.mark.parametrize("modelo", MODELOS, ids=nome_da_classe)
def test_repr_e_str_nao_mostram_o_conteudo_lido(modelo):
    representacoes = repr(modelo) + str(modelo)

    for texto in textos_do_modelo(modelo):
        assert texto not in representacoes


@pytest.mark.parametrize(
    ("modelo", "padroes"),
    [
        (DadosLink(endereco="https://exemplo.test", dominio="exemplo.test"), {"dominio_punycode": None}),
        (DadosWifi(rede="Rede Fictícia"), {"seguranca": None, "senha": None}),
        (DadosContato(), {"nome": None, "telefones": (), "emails": ()}),
        (DadosPix(recebedor="Loja Fictícia", cidade="Cidade Exemplo"), {"valor": None}),
        (DadosBoleto(codigo="codigo-ficticio"), {"linha_digitavel": None}),
        (ConteudoInterpretado(codigo=CODIGO), {"dados": None}),
    ],
    ids=lambda valor: "padroes" if isinstance(valor, dict) else nome_da_classe(valor),
)
def test_valores_padrao_dos_campos_opcionais(modelo, padroes):
    assert {nome: getattr(modelo, nome) for nome in padroes} == padroes


def test_core_nao_importa_fastapi():
    # Processo separado: outros testes podem já ter carregado o FastAPI neste.
    resultado = subprocess.run(
        [
            sys.executable,
            "-c",
            "import sys, src.core.modelos; sys.exit('fastapi importado' if 'fastapi' in sys.modules else 0)",
        ],
        cwd=RAIZ_PROJETO,
        capture_output=True,
        text=True,
    )

    assert resultado.returncode == 0, resultado.stderr
