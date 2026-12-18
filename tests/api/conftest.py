"""Fixtures comuns aos testes da API.

As conferências procuram o `SEGREDO` definido no módulo de cada teste.
"""

import logging
from collections.abc import Callable

import pytest
from httpx2 import Response


@pytest.fixture(autouse=True)
def capturar_todos_os_niveis(caplog: pytest.LogCaptureFixture) -> None:
    """Faz um vazamento em nível baixo também aparecer no log capturado."""
    caplog.set_level(logging.DEBUG)


@pytest.fixture
def conferir_log_sem_segredo(
    request: pytest.FixtureRequest, caplog: pytest.LogCaptureFixture
) -> Callable[[], None]:
    """Confere que nenhum registro traz o segredo nem o traceback."""
    segredo = request.module.SEGREDO

    def conferir() -> None:
        assert segredo not in caplog.text
        assert all(registro.exc_info is None for registro in caplog.records)

    return conferir


@pytest.fixture
def conferir_erro(
    request: pytest.FixtureRequest, conferir_log_sem_segredo: Callable[[], None]
) -> Callable[[Response, int, str], None]:
    """Confere o formato padrão do erro e que nem ele nem o log trazem o segredo."""
    segredo = request.module.SEGREDO

    def conferir(resposta: Response, status: int, codigo: str) -> None:
        assert resposta.status_code == status
        assert resposta.headers["content-type"] == "application/json"
        corpo = resposta.json()
        assert set(corpo) == {"codigo", "mensagem"}
        assert corpo["codigo"] == codigo
        assert isinstance(corpo["mensagem"], str)
        assert corpo["mensagem"].strip()
        assert segredo not in resposta.text
        conferir_log_sem_segredo()

    return conferir


@pytest.fixture
def listar_falhas(caplog: pytest.LogCaptureFixture) -> Callable[[], list[str]]:
    """Devolve as mensagens de erro registradas."""
    return lambda: [
        registro.getMessage() for registro in caplog.records if registro.levelno >= logging.ERROR
    ]
