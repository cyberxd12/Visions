"""Testes da criação da aplicação e do tratamento de erros da API."""

import asyncio
import logging
from collections.abc import Callable, Iterator

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from httpx2 import Response

from src.api.main import criar_aplicacao
from src.api.schemas import EntradaTexto
from src.config.constants import Ambiente
from src.config.settings import Settings
from src.core.interpretador import interpretar_conteudo

SEGREDO = "segredo-ficticio"


def criar_app(ambiente: Ambiente = Ambiente.PRODUCAO) -> FastAPI:
    """Cria a aplicação sem depender do `.env` local."""
    return criar_aplicacao(Settings(_env_file=None, ambiente=ambiente))


def requisitar_falha(falhar: Callable[[], object]) -> Response:
    """Chama uma rota temporária que executa `falhar`; uma exceção relançada chega ao teste."""
    app = criar_app()
    app.get("/teste")(falhar)
    return TestClient(app, raise_server_exceptions=True).get("/teste")


def conferir_erro(resposta: Response, status: int, codigo: str) -> None:
    """Confere o formato padrão da resposta de erro."""
    assert resposta.status_code == status
    assert resposta.headers["content-type"] == "application/json"
    corpo = resposta.json()
    assert set(corpo) == {"codigo", "mensagem"}
    assert corpo["codigo"] == codigo
    assert isinstance(corpo["mensagem"], str)
    assert corpo["mensagem"].strip()


def conferir_log_sem_segredo(caplog: pytest.LogCaptureFixture) -> None:
    """Confere que nenhum registro traz o segredo nem o traceback."""
    assert SEGREDO not in caplog.text
    assert all(registro.exc_info is None for registro in caplog.records)


def listar_falhas(caplog: pytest.LogCaptureFixture) -> list[str]:
    """Devolve as mensagens de erro registradas."""
    return [
        registro.getMessage() for registro in caplog.records if registro.levelno >= logging.ERROR
    ]


@pytest.fixture(autouse=True)
def capturar_todos_os_niveis(caplog: pytest.LogCaptureFixture) -> None:
    """Faz um vazamento em nível baixo também aparecer no log capturado."""
    caplog.set_level(logging.DEBUG)


@pytest.mark.parametrize(
    ("ambiente", "caminho", "status"),
    [
        pytest.param(Ambiente.DESENVOLVIMENTO, "/api/docs", 200, id="dev_docs"),
        pytest.param(Ambiente.DESENVOLVIMENTO, "/api/openapi.json", 200, id="dev_openapi"),
        pytest.param(Ambiente.DESENVOLVIMENTO, "/redoc", 404, id="dev_redoc"),
        pytest.param(Ambiente.PRODUCAO, "/api/docs", 404, id="producao_docs"),
        pytest.param(Ambiente.PRODUCAO, "/api/openapi.json", 404, id="producao_openapi"),
        pytest.param(Ambiente.PRODUCAO, "/redoc", 404, id="producao_redoc"),
        pytest.param(Ambiente.PRODUCAO, "/docs", 404, id="producao_docs_padrao"),
        pytest.param(Ambiente.PRODUCAO, "/openapi.json", 404, id="producao_openapi_padrao"),
    ],
)
def test_documentacao_por_ambiente(ambiente: Ambiente, caminho: str, status: int) -> None:
    assert TestClient(criar_app(ambiente)).get(caminho).status_code == status


def test_endereco_inexistente() -> None:
    conferir_erro(TestClient(criar_app()).get("/inexistente"), 404, "nao_encontrado")


def test_metodo_nao_permitido_mantem_cabecalho_allow() -> None:
    app = criar_app()
    app.post("/teste")(lambda: None)

    resposta = TestClient(app).get("/teste")

    conferir_erro(resposta, 405, "metodo_nao_permitido")
    assert resposta.headers["allow"] == "POST"


@pytest.mark.parametrize(
    "corpo",
    [
        pytest.param(f'{{"texto": "{SEGREDO}', id="json_invalido"),
        pytest.param(f'{{"texto": "{SEGREDO}"}}', id="campo_ausente"),
        pytest.param(
            f'{{"texto": "a", "formato": "qr_code", "extra": "{SEGREDO}"}}',
            id="valor_de_campo_a_mais",
        ),
        pytest.param(
            f'{{"texto": "a", "formato": "qr_code", "{SEGREDO}": 1}}',
            id="nome_de_campo_a_mais",
        ),
        pytest.param(
            rf'{{"texto": "{SEGREDO}\ud800", "formato": "qr_code"}}',
            id="surrogate_isolado",
        ),
    ],
)
def test_entrada_invalida(corpo: str, caplog: pytest.LogCaptureFixture) -> None:
    app = criar_app()

    @app.post("/teste")
    def receber(entrada: EntradaTexto) -> None: ...

    resposta = TestClient(app).post(
        "/teste", content=corpo, headers={"content-type": "application/json"}
    )

    conferir_erro(resposta, 422, "entrada_invalida")
    assert SEGREDO not in resposta.text
    conferir_log_sem_segredo(caplog)


@pytest.mark.parametrize(
    ("status", "codigo"),
    [
        pytest.param(400, "entrada_invalida", id="400"),
        pytest.param(503, "erro_interno", id="503"),
    ],
)
def test_detalhe_do_erro_http_nao_e_exposto(
    status: int, codigo: str, caplog: pytest.LogCaptureFixture
) -> None:
    def falhar() -> None:
        raise HTTPException(status, detail=SEGREDO)

    resposta = requisitar_falha(falhar)

    conferir_erro(resposta, status, codigo)
    assert SEGREDO not in resposta.text
    conferir_log_sem_segredo(caplog)


def falhar_simples() -> None:
    raise RuntimeError(SEGREDO)


def falhar_encadeada() -> None:
    try:
        raise KeyError(SEGREDO)
    except KeyError as erro:
        raise RuntimeError(SEGREDO) from erro


def falhar_em_grupo() -> None:
    falhas: list[Exception] = []
    for falhar in (falhar_simples, falhar_encadeada):
        try:
            falhar()
        except RuntimeError as erro:
            falhas.append(erro)
    # O grupo interno confere que a separação também alcança grupos aninhados.
    raise ExceptionGroup(SEGREDO, [falhas[0], ExceptionGroup(SEGREDO, [falhas[1]])])


@pytest.mark.parametrize(
    ("falhar", "origens"),
    [
        pytest.param(falhar_simples, ["falhar_simples"], id="simples"),
        pytest.param(falhar_encadeada, ["falhar_encadeada"], id="encadeada"),
        pytest.param(falhar_em_grupo, ["falhar_simples", "falhar_encadeada"], id="grupo"),
    ],
)
def test_falha_inesperada(
    falhar: Callable[[], None], origens: list[str], caplog: pytest.LogCaptureFixture
) -> None:
    resposta = requisitar_falha(falhar)

    conferir_erro(resposta, 500, "erro_interno")
    assert SEGREDO not in resposta.text
    conferir_log_sem_segredo(caplog)
    falhas = listar_falhas(caplog)
    assert len(falhas) == len(origens)
    for falha, origem in zip(falhas, origens):
        assert "RuntimeError" in falha
        assert "test_main.py:" in falha
        assert f"({origem})" in falha


def test_log_aponta_o_codigo_do_projeto(caplog: pytest.LogCaptureFixture) -> None:
    class CodigoDefeituoso:
        @property
        def formato(self) -> None:
            raise RuntimeError(SEGREDO)

    # A exceção nasce fora de `src`, mas o local útil é a função do projeto que a provocou.
    def falhar() -> None:
        interpretar_conteudo(CodigoDefeituoso())

    conferir_erro(requisitar_falha(falhar), 500, "erro_interno")

    conferir_log_sem_segredo(caplog)
    [falha] = listar_falhas(caplog)
    assert "RuntimeError" in falha
    assert "src/core/interpretador.py:" in falha
    assert "(interpretar_conteudo)" in falha


@pytest.mark.parametrize(
    "versao_asgi",
    [
        # Antes da 2.4, o Starlette transmite a resposta dentro de um grupo de tarefas.
        pytest.param("2.3", id="asgi_2_3"),
        pytest.param("2.4", id="asgi_2_4"),
    ],
)
def test_falha_com_a_resposta_iniciada(
    versao_asgi: str, caplog: pytest.LogCaptureFixture
) -> None:
    """Chama a aplicação direto, para ver o que o servidor receberia."""
    app = criar_app()

    def gerar() -> Iterator[str]:
        yield "início"
        raise RuntimeError(SEGREDO)

    @app.get("/teste")
    def transmitir() -> StreamingResponse:
        return StreamingResponse(gerar())

    enviadas: list[dict[str, object]] = []

    async def chamar() -> None:
        corpo_entregue = False

        async def receber() -> dict[str, object]:
            nonlocal corpo_entregue
            if corpo_entregue:
                # O cliente continua conectado.
                await asyncio.Event().wait()
            corpo_entregue = True
            return {"type": "http.request", "body": b"", "more_body": False}

        async def enviar(mensagem: dict[str, object]) -> None:
            enviadas.append(mensagem)

        escopo = {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": versao_asgi},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": "/teste",
            "raw_path": b"/teste",
            "root_path": "",
            "query_string": b"",
            "headers": [],
            "client": ("teste", 1),
            "server": ("teste", 80),
        }
        await asyncio.wait_for(app(escopo, receber, enviar), timeout=5)

    asyncio.run(chamar())

    # Sem segundo início nem mensagem final: o servidor percebe a resposta incompleta.
    assert [mensagem["type"] for mensagem in enviadas] == [
        "http.response.start",
        "http.response.body",
    ]
    assert enviadas[0]["status"] == 200
    assert enviadas[1]["body"] == "início".encode()
    assert enviadas[1]["more_body"] is True
    conferir_log_sem_segredo(caplog)
    [falha] = listar_falhas(caplog)
    assert "RuntimeError" in falha
    assert "(gerar)" in falha
