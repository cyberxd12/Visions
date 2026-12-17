"""Tratamento de erros da API: respostas padronizadas e log sem conteúdo lido."""

import logging
from collections.abc import Iterator, Mapping
from pathlib import Path
from traceback import walk_tb

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from src.api.schemas import CodigoErro, RespostaErro
from src.config.settings import RAIZ_PROJETO

_registro = logging.getLogger(__name__)

_PASTA_CODIGO = RAIZ_PROJETO / "src"

_ENTRADA_INVALIDA = (
    CodigoErro.ENTRADA_INVALIDA,
    "Os dados enviados não são válidos. Confira e tente novamente.",
)
_ERRO_INTERNO = (
    CodigoErro.ERRO_INTERNO,
    "Ocorreu um erro inesperado. Tente novamente em instantes.",
)
_ERROS_POR_STATUS = {
    404: (CodigoErro.NAO_ENCONTRADO, "O endereço solicitado não existe."),
    405: (CodigoErro.METODO_NAO_PERMITIDO, "Esta operação não é permitida neste endereço."),
}


def registrar_tratamento_erros(app: FastAPI) -> None:
    """Faz toda resposta de erro da aplicação usar `RespostaErro`."""
    app.add_exception_handler(HTTPException, _tratar_erro_http)
    app.add_exception_handler(RequestValidationError, _tratar_entrada_invalida)
    app.add_middleware(_MiddlewareFalhas)


def criar_resposta_erro(
    status: int,
    codigo: CodigoErro,
    mensagem: str,
    cabecalhos: Mapping[str, str] | None = None,
) -> JSONResponse:
    """Monta a resposta de erro; `mensagem` vai ao usuário e não pode ter conteúdo lido."""
    corpo = RespostaErro(codigo=codigo, mensagem=mensagem)
    return JSONResponse(corpo.model_dump(mode="json"), status, cabecalhos)


async def _tratar_erro_http(_: Request, erro: HTTPException) -> Response:
    status = erro.status_code
    if status < 400:
        return Response(status_code=status, headers=erro.headers)
    padrao = _ERRO_INTERNO if status >= 500 else _ENTRADA_INVALIDA
    codigo, mensagem = _ERROS_POR_STATUS.get(status, padrao)
    return criar_resposta_erro(status, codigo, mensagem, erro.headers)


async def _tratar_entrada_invalida(_: Request, __: RequestValidationError) -> Response:
    return criar_resposta_erro(422, *_ENTRADA_INVALIDA)


class _MiddlewareFalhas:
    """Responde 500 a falhas inesperadas, sem deixar a exceção chegar ao servidor.

    Um tratador de `Exception` não serve: o Starlette relança a exceção, e o servidor
    registra a mensagem dela, que pode conter o texto lido.
    """

    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        resposta_iniciada = False

        async def enviar(mensagem: Message) -> None:
            nonlocal resposta_iniciada
            if mensagem["type"] == "http.response.start":
                resposta_iniciada = True
            await send(mensagem)

        try:
            await self._app(scope, receive, enviar)
            return
        except Exception as erro:
            _registrar_falha(erro)

        # Fora do `except`, uma falha no envio não carrega a exceção original no contexto.
        # Com a resposta já iniciada, basta retornar: o servidor encerra a conexão.
        if not resposta_iniciada:
            await criar_resposta_erro(500, *_ERRO_INTERNO)(scope, receive, send)


def _registrar_falha(erro: Exception) -> None:
    """Registra só tipo e local: a mensagem e o traceback podem conter o texto lido."""
    for falha in _separar_falhas(erro):
        _registro.error("Falha inesperada: %s em %s", type(falha).__name__, _localizar(falha))


def _separar_falhas(erro: Exception) -> Iterator[Exception]:
    """Percorre os grupos de exceções, que por si só não indicam a origem da falha."""
    if isinstance(erro, ExceptionGroup):
        for interna in erro.exceptions:
            yield from _separar_falhas(interna)
    else:
        yield erro


def _localizar(erro: Exception) -> str:
    """Devolve o último ponto do código do projeto ou, se não houver, o último de todos."""
    local = "local desconhecido"
    local_projeto = None
    for quadro, linha in walk_tb(erro.__traceback__):
        codigo = quadro.f_code
        arquivo = Path(codigo.co_filename)
        do_projeto = arquivo.is_relative_to(_PASTA_CODIGO)
        if do_projeto:
            arquivo = arquivo.relative_to(RAIZ_PROJETO)
        local = f"{arquivo.as_posix()}:{linha} ({codigo.co_name})"
        # O middleware está em todo traceback e não é a origem da falha.
        if do_projeto and codigo.co_filename != __file__:
            local_projeto = local
    return local_projeto or local
