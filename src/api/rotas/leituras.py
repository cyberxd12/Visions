"""Rotas de leitura de códigos."""

from fastapi import APIRouter, Request, Response
from fastapi.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from src.api.erros import criar_resposta_erro
from src.api.schemas import CodigoErro, EntradaTexto, RespostaErro, RespostaLeituras
from src.config.constants import LIMITE_BYTES_IMAGEM, TipoImagem
from src.core.decodificador import decodificar_imagem
from src.core.interpretador import interpretar_conteudo
from src.core.modelos import CodigoDecodificado, ErroImagemInvalida

roteador = APIRouter(prefix="/api/leituras", tags=["leituras"])

_MENSAGEM_TIPO_NAO_ACEITO = (
    f"Tipo de arquivo não aceito. Formatos aceitos: {', '.join(tipo.name for tipo in TipoImagem)}."
)
_MENSAGEM_IMAGEM_GRANDE = (
    f"A imagem passa do limite de {LIMITE_BYTES_IMAGEM / 1024**2:g} MB. Envie uma imagem menor."
)
_MENSAGEM_ENVIO_INTERROMPIDO = "O envio da imagem foi interrompido. Tente novamente."

# O corpo é lido direto da requisição, e por isso o FastAPI não o documenta sozinho.
_CORPO_IMAGEM = {
    "requestBody": {
        "required": True,
        "content": {
            tipo.value: {"schema": {"type": "string", "format": "binary"}} for tipo in TipoImagem
        },
    }
}


# Função síncrona: o FastAPI a executa fora do loop assíncrono.
@roteador.post("/texto")
def ler_texto(entrada: EntradaTexto) -> RespostaLeituras:
    """Interpreta o texto de um código lido pela câmera."""
    codigo = CodigoDecodificado(texto=entrada.texto, formato=entrada.formato)
    return RespostaLeituras.model_validate({"leituras": [interpretar_conteudo(codigo)]})


# Sem formulário: no envio multipart, a imagem poderia ser gravada em disco.
@roteador.post(
    "/imagem",
    response_model=RespostaLeituras,
    responses={status: {"model": RespostaErro} for status in (413, 415, 422)},
    openapi_extra=_CORPO_IMAGEM,
)
async def ler_imagem(request: Request) -> RespostaLeituras | Response:
    """Lê e interpreta todos os códigos da imagem enviada no corpo da requisição."""
    tipo = request.headers.get("content-type", "").partition(";")[0].strip().lower()
    if tipo not in TipoImagem:
        return criar_resposta_erro(415, CodigoErro.TIPO_NAO_ACEITO, _MENSAGEM_TIPO_NAO_ACEITO)

    try:
        conteudo = await _receber_imagem(request)
    except ClientDisconnect:
        # Ninguém recebe esta resposta; ela evita o registro de uma falha inesperada.
        return criar_resposta_erro(400, CodigoErro.ENTRADA_INVALIDA, _MENSAGEM_ENVIO_INTERROMPIDO)
    if conteudo is None:
        return criar_resposta_erro(413, CodigoErro.IMAGEM_GRANDE, _MENSAGEM_IMAGEM_GRANDE)

    try:
        return await run_in_threadpool(_ler_codigos, conteudo)
    except ErroImagemInvalida as erro:
        # As mensagens do core são fixas e não trazem conteúdo da imagem.
        return criar_resposta_erro(422, CodigoErro.IMAGEM_INVALIDA, str(erro))


async def _receber_imagem(request: Request) -> bytes | None:
    """Recebe o corpo em memória; devolve None se ele passar do limite."""
    try:
        tamanho_informado = int(request.headers.get("content-length", 0))
    except ValueError:
        tamanho_informado = 0
    if tamanho_informado > LIMITE_BYTES_IMAGEM:
        return None

    # O cabeçalho pode faltar ou mentir: só a contagem garante o limite.
    conteudo = bytearray()
    async for parte in request.stream():
        if len(conteudo) + len(parte) > LIMITE_BYTES_IMAGEM:
            return None
        conteudo += parte
    return bytes(conteudo)


def _ler_codigos(conteudo: bytes) -> RespostaLeituras:
    """Decodifica e interpreta a imagem; é pesada e deve rodar fora do loop assíncrono."""
    codigos = decodificar_imagem(conteudo)
    return RespostaLeituras.model_validate(
        {"leituras": [interpretar_conteudo(codigo) for codigo in codigos]}
    )
