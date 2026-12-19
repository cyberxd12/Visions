"""Testes dos schemas de entrada e saída da API."""

import json
from dataclasses import fields
from decimal import Decimal
from typing import get_args

import pytest
from pydantic import BaseModel, ValidationError

from src.api.schemas import (
    CodigoErro,
    EntradaTexto,
    EntradaTextos,
    Leitura,
    RespostaErro,
    RespostaLeituras,
    SaidaBoleto,
    SaidaContato,
    SaidaLink,
    SaidaPix,
    SaidaWifi,
)
from src.config.constants import LIMITE_CODIGOS_ENVIO, FormatoCodigo
from src.core.modelos import (
    CodigoDecodificado,
    ConteudoInterpretado,
    DadosBoleto,
    DadosConteudo,
    DadosContato,
    DadosLink,
    DadosPix,
    DadosWifi,
)

# Escrito à mão, para que uma mudança no limite não passe despercebida.
LIMITE_CARACTERES = 7_089

SEGREDO = "segredo-fictício"

ITEM = {"texto": "a", "formato": "qr_code"}


def criar_conteudo(
    dados: DadosConteudo | None,
    texto: str = "conteúdo lido",
    formato: FormatoCodigo = FormatoCodigo.QR_CODE,
) -> ConteudoInterpretado:
    """Monta um resultado do core com os dados indicados."""
    return ConteudoInterpretado(CodigoDecodificado(texto, formato), dados)


def para_json(modelo: BaseModel) -> object:
    """Converte o modelo no JSON que o cliente recebe."""
    return json.loads(modelo.model_dump_json())


@pytest.mark.parametrize(
    ("dados", "tipo", "esperado"),
    [
        pytest.param(
            DadosLink("https://ação.test/a", "ação.test", "xn--ao-siap.test"),
            "link",
            {
                "endereco": "https://ação.test/a",
                "dominio": "ação.test",
                "dominio_punycode": "xn--ao-siap.test",
            },
            id="link",
        ),
        pytest.param(
            DadosLink("https://exemplo.test", "exemplo.test"),
            "link",
            {
                "endereco": "https://exemplo.test",
                "dominio": "exemplo.test",
                "dominio_punycode": None,
            },
            id="link_sem_opcionais",
        ),
        pytest.param(
            DadosWifi("Rede Fictícia", "WPA", "senha123"),
            "wifi",
            {"rede": "Rede Fictícia", "seguranca": "WPA", "senha": "senha123"},
            id="wifi",
        ),
        pytest.param(
            DadosWifi("Rede Fictícia"),
            "wifi",
            {"rede": "Rede Fictícia", "seguranca": None, "senha": None},
            id="wifi_sem_opcionais",
        ),
        pytest.param(
            DadosContato("José Conceição", ("1100000000", "1100000001"), ("jose@exemplo.test",)),
            "contato",
            {
                "nome": "José Conceição",
                "telefones": ["1100000000", "1100000001"],
                "emails": ["jose@exemplo.test"],
            },
            id="contato",
        ),
        pytest.param(
            DadosContato(),
            "contato",
            {"nome": None, "telefones": [], "emails": []},
            id="contato_sem_opcionais",
        ),
        pytest.param(
            DadosPix("Fulano de Tal", "BRASILIA", Decimal("10.50")),
            "pix",
            {"recebedor": "Fulano de Tal", "cidade": "BRASILIA", "valor": "10.50"},
            id="pix",
        ),
        pytest.param(
            DadosPix("Fulano de Tal", "BRASILIA"),
            "pix",
            {"recebedor": "Fulano de Tal", "cidade": "BRASILIA", "valor": None},
            id="pix_sem_opcionais",
        ),
        pytest.param(
            DadosBoleto("0019", "00190"),
            "boleto",
            {"codigo": "0019", "linha_digitavel": "00190"},
            id="boleto",
        ),
        pytest.param(
            DadosBoleto("0019"),
            "boleto",
            {"codigo": "0019", "linha_digitavel": None},
            id="boleto_sem_opcionais",
        ),
        pytest.param(None, "texto", None, id="texto"),
    ],
)
def test_json_da_leitura(
    dados: DadosConteudo | None, tipo: str, esperado: dict[str, object] | None
) -> None:
    leitura = Leitura.model_validate(criar_conteudo(dados))

    assert para_json(leitura) == {
        "texto": "conteúdo lido",
        "formato": "qr_code",
        "tipo": tipo,
        "dados": esperado,
    }


SCHEMAS_POR_MODELO = {
    DadosLink: SaidaLink,
    DadosWifi: SaidaWifi,
    DadosContato: SaidaContato,
    DadosPix: SaidaPix,
    DadosBoleto: SaidaBoleto,
}


@pytest.mark.parametrize(
    ("modelo", "schema"),
    [pytest.param(*par, id=par[0].__name__) for par in SCHEMAS_POR_MODELO.items()],
)
def test_schema_tem_os_mesmos_campos_do_core(modelo: type, schema: type[BaseModel]) -> None:
    assert set(schema.model_fields) == {campo.name for campo in fields(modelo)}


def test_todo_modelo_de_dados_do_core_tem_schema() -> None:
    assert set(get_args(DadosConteudo.__value__)) == set(SCHEMAS_POR_MODELO)


def test_resposta_com_varias_leituras_mantem_a_ordem() -> None:
    conteudos = [
        criar_conteudo(DadosBoleto("0019"), "0019", FormatoCodigo.ITF),
        criar_conteudo(None, "Olá, coração!"),
    ]

    resposta = RespostaLeituras.model_validate({"leituras": conteudos})

    assert para_json(resposta) == {
        "leituras": [
            {
                "texto": "0019",
                "formato": "itf",
                "tipo": "boleto",
                "dados": {"codigo": "0019", "linha_digitavel": None},
            },
            {"texto": "Olá, coração!", "formato": "qr_code", "tipo": "texto", "dados": None},
        ]
    }


def test_resposta_sem_leituras() -> None:
    assert para_json(RespostaLeituras(leituras=[])) == {"leituras": []}


@pytest.mark.parametrize(
    "texto",
    [
        pytest.param("a", id="um_caractere"),
        pytest.param("ç" * LIMITE_CARACTERES, id="tamanho_maximo"),
        pytest.param("   ", id="so_espacos"),
        pytest.param("  Olá, coração! \r\n", id="espacos_nas_pontas"),
    ],
)
def test_entrada_aceita_texto_sem_alterar(texto: str) -> None:
    entrada = EntradaTexto.model_validate({"texto": texto, "formato": "qr_code"})

    assert entrada.texto == texto


@pytest.mark.parametrize(
    "formato",
    ["qr_code", "ean_13", "ean_8", "upc_a", "upc_e", "itf", "code_128", "code_39"],
)
def test_entrada_aceita_formato(formato: str) -> None:
    entrada = EntradaTexto.model_validate({"texto": "123", "formato": formato})

    assert entrada.formato is FormatoCodigo(formato)


@pytest.mark.parametrize(
    ("corpo", "campo", "erro"),
    [
        pytest.param(
            {"texto": "", "formato": "qr_code"}, "texto", "string_too_short", id="texto_vazio"
        ),
        pytest.param(
            {"texto": "a" * (LIMITE_CARACTERES + 1), "formato": "qr_code"},
            "texto",
            "string_too_long",
            id="um_caractere_alem_do_limite",
        ),
        pytest.param(
            {"texto": "a", "formato": "aztec"}, "formato", "enum", id="formato_desconhecido"
        ),
        pytest.param({"formato": "qr_code"}, "texto", "missing", id="sem_texto"),
        pytest.param({"texto": "a"}, "formato", "missing", id="sem_formato"),
        pytest.param(
            {"texto": "a", "formato": "qr_code", "extra": 1},
            "extra",
            "extra_forbidden",
            id="campo_a_mais",
        ),
        # Como no FastAPI, que lê o JSON antes de validar.
        pytest.param(
            json.loads(r'{"texto": "a\ud800", "formato": "qr_code"}'),
            "texto",
            "string_unicode",
            id="surrogate_isolado",
        ),
    ],
)
def test_entrada_recusada(corpo: dict[str, object], campo: str, erro: str) -> None:
    with pytest.raises(ValidationError) as excecao:
        EntradaTexto.model_validate(corpo)

    assert [(item["loc"], item["type"]) for item in excecao.value.errors()] == [((campo,), erro)]


@pytest.mark.parametrize("quantidade", [1, LIMITE_CODIGOS_ENVIO])
def test_lote_aceita_quantidade(quantidade: int) -> None:
    entrada = EntradaTextos.model_validate({"codigos": [ITEM] * quantidade})

    assert para_json(entrada) == {"codigos": [ITEM] * quantidade}


@pytest.mark.parametrize(
    ("corpo", "local", "erro"),
    [
        pytest.param({}, ("codigos",), "missing", id="sem_campo"),
        pytest.param({"codigos": []}, ("codigos",), "too_short", id="lista_vazia"),
        pytest.param(
            {"codigos": [ITEM] * (LIMITE_CODIGOS_ENVIO + 1)},
            ("codigos",),
            "too_long",
            id="um_codigo_alem_do_limite",
        ),
        pytest.param(
            {"codigos": [ITEM], "extra": 1}, ("extra",), "extra_forbidden", id="campo_a_mais"
        ),
        pytest.param(
            {"codigos": [ITEM, {**ITEM, "extra": 1}]},
            ("codigos", 1, "extra"),
            "extra_forbidden",
            id="campo_a_mais_no_item",
        ),
        pytest.param(
            {"codigos": [ITEM, {**ITEM, "texto": ""}, ITEM]},
            ("codigos", 1, "texto"),
            "string_too_short",
            id="um_item_invalido",
        ),
    ],
)
def test_lote_recusado(corpo: dict[str, object], local: tuple[str | int, ...], erro: str) -> None:
    with pytest.raises(ValidationError) as excecao:
        EntradaTextos.model_validate(corpo)

    assert [(item["loc"], item["type"]) for item in excecao.value.errors()] == [(local, erro)]


def test_conteudo_nao_aparece_na_representacao() -> None:
    conteudo = criar_conteudo(DadosWifi(SEGREDO, SEGREDO, SEGREDO), SEGREDO)
    leitura = Leitura.model_validate(conteudo)
    entrada = EntradaTexto(texto=SEGREDO, formato=FormatoCodigo.QR_CODE)
    modelos = [
        entrada,
        EntradaTextos(codigos=[entrada]),
        leitura,
        leitura.dados,
        RespostaLeituras(leituras=[leitura]),
    ]

    for modelo in modelos:
        assert SEGREDO in modelo.model_dump_json()
        assert SEGREDO not in repr(modelo)
        assert SEGREDO not in str(modelo)


@pytest.mark.parametrize(
    ("schema", "entrada"),
    [
        pytest.param(
            EntradaTexto,
            {"texto": SEGREDO * LIMITE_CARACTERES, "formato": "qr_code"},
            id="texto_longo",
        ),
        pytest.param(EntradaTexto, {"texto": "a", "formato": SEGREDO}, id="formato_desconhecido"),
        pytest.param(EntradaTexto, {"texto": SEGREDO}, id="sem_formato"),
        pytest.param(
            EntradaTexto,
            {"texto": "a", "formato": "qr_code", "extra": SEGREDO},
            id="campo_a_mais",
        ),
        pytest.param(EntradaTextos, {"codigos": SEGREDO}, id="lote_em_texto"),
        pytest.param(
            EntradaTextos,
            {"codigos": [{**ITEM, "texto": SEGREDO}] * (LIMITE_CODIGOS_ENVIO + 1)},
            id="lote_acima_do_limite",
        ),
        pytest.param(
            EntradaTextos, {"codigos": [ITEM], "extra": SEGREDO}, id="campo_a_mais_no_lote"
        ),
        pytest.param(
            EntradaTextos, {"codigos": [{**ITEM, "formato": SEGREDO}]}, id="item_invalido_no_lote"
        ),
        pytest.param(Leitura, {"codigo": {"texto": SEGREDO}}, id="leitura"),
        pytest.param(
            RespostaLeituras, {"leituras": [{"codigo": {"texto": SEGREDO}}]}, id="resposta"
        ),
    ],
)
def test_conteudo_nao_aparece_no_erro_de_validacao(
    schema: type[BaseModel], entrada: dict[str, object]
) -> None:
    with pytest.raises(ValidationError) as excecao:
        schema.model_validate(entrada)

    assert SEGREDO not in str(excecao.value)


def test_codigos_de_erro_do_contrato() -> None:
    assert {codigo.value for codigo in CodigoErro} == {
        "entrada_invalida",
        "imagem_grande",
        "tipo_nao_aceito",
        "imagem_invalida",
        "nao_encontrado",
        "metodo_nao_permitido",
        "erro_interno",
    }


def test_json_da_resposta_de_erro() -> None:
    resposta = RespostaErro(codigo=CodigoErro.IMAGEM_INVALIDA, mensagem="Imagem inválida.")

    assert para_json(resposta) == {"codigo": "imagem_invalida", "mensagem": "Imagem inválida."}
