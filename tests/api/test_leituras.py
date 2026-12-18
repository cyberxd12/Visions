"""Testes das rotas de leitura de códigos."""

import json
import logging

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response

from src.api.main import criar_aplicacao
from src.config.constants import LIMITE_CARACTERES_TEXTO, Ambiente
from src.config.settings import Settings
from src.core.modelos import CodigoDecodificado

ROTA_TEXTO = "/api/leituras/texto"
SEGREDO = "segredo-ficticio"

PIX = "00020126180014br.gov.bcb.pix530398654071234.565903Ana6004Vila6304DC38"
BOLETO = "00193373700000001000500940144816060680935031"
LINHA_BOLETO = "00190500954014481606906809350314337370000000100"


@pytest.fixture
def cliente() -> TestClient:
    """Cliente da aplicação real, sem depender do `.env` local."""
    configuracoes = Settings(_env_file=None, ambiente=Ambiente.PRODUCAO)
    return TestClient(criar_aplicacao(configuracoes))


@pytest.fixture(autouse=True)
def capturar_todos_os_niveis(caplog: pytest.LogCaptureFixture) -> None:
    """Faz um vazamento em nível baixo também aparecer no log capturado."""
    caplog.set_level(logging.DEBUG)


def conferir_erro_sem_segredo(
    resposta: Response, status: int, codigo: str, caplog: pytest.LogCaptureFixture
) -> None:
    """Confere o formato padrão do erro e que nem ele nem o log trazem o conteúdo enviado."""
    assert resposta.status_code == status
    assert resposta.headers["content-type"] == "application/json"
    corpo = resposta.json()
    assert set(corpo) == {"codigo", "mensagem"}
    assert corpo["codigo"] == codigo
    assert isinstance(corpo["mensagem"], str)
    assert corpo["mensagem"].strip()
    assert SEGREDO not in resposta.text
    assert SEGREDO not in caplog.text
    assert all(registro.exc_info is None for registro in caplog.records)


@pytest.mark.parametrize(
    ("texto", "formato", "tipo", "dados"),
    [
        pytest.param("Olá, São João! 🎉", "qr_code", "texto", None, id="texto_acento_e_emoji"),
        # O acento mostra que o limite conta caracteres, e não bytes.
        pytest.param("ã" * LIMITE_CARACTERES_TEXTO, "qr_code", "texto", None, id="texto_no_limite"),
        pytest.param(
            "https://exemplo.test/pagina?a=1",
            "qr_code",
            "link",
            {
                "endereco": "https://exemplo.test/pagina?a=1",
                "dominio": "exemplo.test",
                "dominio_punycode": None,
            },
            id="link",
        ),
        pytest.param(
            "WIFI:T:WPA;S:Rede Fictícia;P:senha-ficticia;;",
            "qr_code",
            "wifi",
            {"rede": "Rede Fictícia", "seguranca": "WPA", "senha": "senha-ficticia"},
            id="wifi",
        ),
        pytest.param(
            "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:José Fictício\r\nTEL:+5500000000000\r\n"
            "EMAIL:jose@exemplo.test\r\nEND:VCARD",
            "qr_code",
            "contato",
            {
                "nome": "José Fictício",
                "telefones": ["+5500000000000"],
                "emails": ["jose@exemplo.test"],
            },
            id="contato",
        ),
        pytest.param(
            PIX,
            "qr_code",
            "pix",
            {"recebedor": "Ana", "cidade": "Vila", "valor": "1234.56"},
            id="pix_com_valor_em_texto",
        ),
        pytest.param(
            BOLETO,
            "itf",
            "boleto",
            {"codigo": BOLETO, "linha_digitavel": LINHA_BOLETO},
            id="boleto",
        ),
    ],
)
def test_texto_interpretado(
    cliente: TestClient, texto: str, formato: str, tipo: str, dados: dict[str, object] | None
) -> None:
    resposta = cliente.post(ROTA_TEXTO, json={"texto": texto, "formato": formato})

    assert resposta.status_code == 200
    assert resposta.headers["content-type"] == "application/json"
    assert resposta.json() == {
        "leituras": [{"texto": texto, "formato": formato, "tipo": tipo, "dados": dados}]
    }


@pytest.mark.parametrize(
    "corpo",
    [
        pytest.param(json.dumps({"texto": "", "formato": "qr_code"}), id="texto_vazio"),
        pytest.param(
            json.dumps(
                {"texto": SEGREDO.ljust(LIMITE_CARACTERES_TEXTO + 1, "a"), "formato": "qr_code"}
            ),
            id="texto_acima_do_limite",
        ),
        pytest.param(
            json.dumps({"texto": SEGREDO, "formato": f"formato-{SEGREDO}"}),
            id="formato_desconhecido",
        ),
        pytest.param(
            json.dumps({"texto": SEGREDO, "formato": "qr_code", f"extra-{SEGREDO}": SEGREDO}),
            id="campo_a_mais",
        ),
        # O `\ud800` segue escapado no corpo, pois não pode ser codificado em UTF-8.
        pytest.param(
            rf'{{"texto": "{SEGREDO}\ud800", "formato": "qr_code"}}', id="surrogate_isolado"
        ),
        pytest.param(f'{{"texto": "{SEGREDO}", "formato": ', id="json_malformado"),
        pytest.param("", id="corpo_ausente"),
    ],
)
def test_entrada_recusada(
    cliente: TestClient, corpo: str, caplog: pytest.LogCaptureFixture
) -> None:
    resposta = cliente.post(
        ROTA_TEXTO, content=corpo.encode(), headers={"content-type": "application/json"}
    )

    conferir_erro_sem_segredo(resposta, 422, "entrada_invalida", caplog)


def test_falha_inesperada_do_core(
    cliente: TestClient, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def falhar(codigo: CodigoDecodificado) -> None:
        raise RuntimeError(codigo.texto)

    monkeypatch.setattr("src.api.rotas.leituras.interpretar_conteudo", falhar)

    resposta = cliente.post(ROTA_TEXTO, json={"texto": SEGREDO, "formato": "qr_code"})

    conferir_erro_sem_segredo(resposta, 500, "erro_interno", caplog)
    [falha] = [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR]
    assert "RuntimeError" in falha
    assert "src/api/rotas/leituras.py:" in falha
    assert "(ler_texto)" in falha
