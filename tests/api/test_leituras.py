"""Testes das rotas de leitura de códigos."""

import json
import threading
from collections.abc import Callable
from io import BytesIO

import pytest
import zxingcpp
from fastapi.testclient import TestClient
from httpx2 import Response
from PIL import Image, ImageOps
from starlette.types import Message, Receive, Scope, Send

from src.api.main import criar_aplicacao
from src.config.constants import (
    LIMITE_BYTES_IMAGEM,
    LIMITE_CARACTERES_TEXTO,
    LIMITE_CODIGOS_ENVIO,
    Ambiente,
)
from src.config.settings import Settings
from src.core.modelos import CodigoDecodificado

ROTA_TEXTO = "/api/leituras/texto"
ROTA_TEXTOS = "/api/leituras/textos"
ROTA_IMAGEM = "/api/leituras/imagem"
SEGREDO = "segredo-ficticio"

PIX = "00020126180014br.gov.bcb.pix530398654071234.565903Ana6004Vila6304DC38"
BOLETO = "00193373700000001000500940144816060680935031"
LINHA_BOLETO = "00190500954014481606906809350314337370000000100"


@pytest.fixture
def cliente() -> TestClient:
    """Cliente da aplicação real, sem depender do `.env` local."""
    configuracoes = Settings(_env_file=None, ambiente=Ambiente.PRODUCAO)
    return TestClient(criar_aplicacao(configuracoes))


def criar_lote(textos: list[str]) -> dict[str, object]:
    """Monta o corpo da rota de vários códigos, todos QR Codes."""
    return {"codigos": [{"texto": texto, "formato": "qr_code"} for texto in textos]}


CASOS_INTERPRETADOS = [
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
]


@pytest.mark.parametrize(("texto", "formato", "tipo", "dados"), CASOS_INTERPRETADOS)
def test_texto_interpretado(
    cliente: TestClient, texto: str, formato: str, tipo: str, dados: dict[str, object] | None
) -> None:
    resposta = cliente.post(ROTA_TEXTO, json={"texto": texto, "formato": formato})

    assert resposta.status_code == 200
    assert resposta.headers["content-type"] == "application/json"
    assert resposta.json() == {
        "leituras": [{"texto": texto, "formato": formato, "tipo": tipo, "dados": dados}]
    }


CORPOS_RECUSADOS = [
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
    pytest.param(rf'{{"texto": "{SEGREDO}\ud800", "formato": "qr_code"}}', id="surrogate_isolado"),
    pytest.param(f'{{"texto": "{SEGREDO}", "formato": ', id="json_malformado"),
    pytest.param("", id="corpo_ausente"),
]


@pytest.mark.parametrize("corpo", CORPOS_RECUSADOS)
def test_entrada_recusada(
    cliente: TestClient, corpo: str, conferir_erro: Callable[..., None]
) -> None:
    resposta = cliente.post(
        ROTA_TEXTO, content=corpo.encode(), headers={"content-type": "application/json"}
    )

    conferir_erro(resposta, 422, "entrada_invalida")


def test_textos_interpretados_na_ordem_com_repetidos(cliente: TestClient) -> None:
    leituras = [
        dict(zip(("texto", "formato", "tipo", "dados"), caso.values, strict=True))
        for caso in CASOS_INTERPRETADOS
    ]
    # Repetidos vizinhos e distantes: nenhum pode ser descartado.
    leituras = [leituras[-1], *leituras, leituras[-1]]
    codigos = [{campo: leitura[campo] for campo in ("texto", "formato")} for leitura in leituras]

    resposta = cliente.post(ROTA_TEXTOS, json={"codigos": codigos})

    assert resposta.status_code == 200
    assert resposta.headers["content-type"] == "application/json"
    assert resposta.json() == {"leituras": leituras}


@pytest.mark.parametrize("quantidade", [1, LIMITE_CODIGOS_ENVIO])
def test_quantidade_de_textos_aceita(cliente: TestClient, quantidade: int) -> None:
    textos = [f"código {numero}" for numero in range(quantidade)]

    resposta = cliente.post(ROTA_TEXTOS, json=criar_lote(textos))

    assert resposta.status_code == 200
    assert [leitura["texto"] for leitura in resposta.json()["leituras"]] == textos


@pytest.mark.parametrize(
    "corpo",
    [
        pytest.param({"codigos": []}, id="sem_codigos"),
        pytest.param(criar_lote([SEGREDO] * (LIMITE_CODIGOS_ENVIO + 1)), id="acima_do_limite"),
        pytest.param({**criar_lote([SEGREDO]), f"extra-{SEGREDO}": SEGREDO}, id="campo_a_mais"),
        pytest.param({"codigos": SEGREDO}, id="codigos_em_texto"),
        pytest.param({"texto": SEGREDO, "formato": "qr_code"}, id="corpo_da_rota_de_um_codigo"),
    ],
)
def test_lote_recusado(
    cliente: TestClient, corpo: dict[str, object], conferir_erro: Callable[..., None]
) -> None:
    conferir_erro(cliente.post(ROTA_TEXTOS, json=corpo), 422, "entrada_invalida")


@pytest.mark.parametrize("item", CORPOS_RECUSADOS)
def test_item_invalido_recusa_o_lote(
    cliente: TestClient, item: str, conferir_erro: Callable[..., None]
) -> None:
    valido = json.dumps({"texto": SEGREDO, "formato": "qr_code"})
    corpo = f'{{"codigos": [{valido}, {item}, {valido}]}}'

    resposta = cliente.post(
        ROTA_TEXTOS, content=corpo.encode(), headers={"content-type": "application/json"}
    )

    conferir_erro(resposta, 422, "entrada_invalida")


@pytest.mark.parametrize(
    ("rota", "corpo", "funcao"),
    [
        pytest.param(
            ROTA_TEXTO, {"texto": SEGREDO, "formato": "qr_code"}, "ler_texto", id="um_codigo"
        ),
        pytest.param(ROTA_TEXTOS, criar_lote([SEGREDO]), "ler_textos", id="varios_codigos"),
    ],
)
def test_falha_inesperada_do_core(
    cliente: TestClient,
    rota: str,
    corpo: dict[str, object],
    funcao: str,
    monkeypatch: pytest.MonkeyPatch,
    conferir_erro: Callable[..., None],
    listar_falhas: Callable[[], list[str]],
) -> None:
    def falhar(codigo: CodigoDecodificado) -> None:
        raise RuntimeError(codigo.texto)

    monkeypatch.setattr("src.api.rotas.leituras.interpretar_conteudo", falhar)

    resposta = cliente.post(rota, json=corpo)

    conferir_erro(resposta, 500, "erro_interno")
    [falha] = listar_falhas()
    assert "RuntimeError" in falha
    assert "src/api/rotas/leituras.py:" in falha
    assert f"({funcao})" in falha


def gerar_codigo(texto: str, formato: str = "QRCode") -> Image.Image:
    """Desenha o código em tons de cinza, com margem branca."""
    codigo = zxingcpp.create_barcode(texto, zxingcpp.BarcodeFormat[formato])
    return ImageOps.expand(Image.fromarray(codigo.to_image(scale=4)), border=40, fill=255)


def gerar_bytes(imagem: Image.Image, formato: str = "PNG") -> bytes:
    """Codifica a imagem em memória no formato pedido."""
    destino = BytesIO()
    imagem.save(destino, format=formato)
    return destino.getvalue()


def enviar_imagem(cliente: TestClient, conteudo: bytes, tipo: str = "image/png") -> Response:
    """Envia a imagem crua no corpo da requisição."""
    return cliente.post(ROTA_IMAGEM, content=conteudo, headers={"content-type": tipo})


def enviar_mensagens(
    cliente: TestClient, mensagens: list[Message], tamanho_informado: int | None = None
) -> Response:
    """Entrega à aplicação só estas mensagens ASGI, pois o `TestClient` juntaria as partes.

    Pedir mais mensagens do que as previstas gera uma falha na aplicação.
    """
    restantes = iter(mensagens)

    async def receber() -> Message:
        return next(restantes)

    async def aplicacao(scope: Scope, _: Receive, send: Send) -> None:
        recebido = dict(scope["headers"]).get(b"content-length")
        esperado = None if tamanho_informado is None else str(tamanho_informado).encode()
        assert recebido == esperado
        await cliente.app(scope, receber, send)

    cabecalhos = {"content-type": "image/png"}
    if tamanho_informado is not None:
        cabecalhos["content-length"] = str(tamanho_informado)
    # Um iterador faz o cliente não calcular o `Content-Length`.
    return TestClient(aplicacao).post(ROTA_IMAGEM, content=iter(()), headers=cabecalhos)


def criar_parte(conteudo: bytes) -> Message:
    """Cria uma parte do corpo que ainda não é a última."""
    return {"type": "http.request", "body": conteudo, "more_body": True}


@pytest.mark.parametrize(
    ("formato", "tipo"),
    [
        pytest.param("PNG", "image/png", id="png"),
        pytest.param("JPEG", "image/jpeg", id="jpeg"),
        pytest.param("WEBP", "image/webp", id="webp"),
        pytest.param("PNG", "Image/PNG ; Nome=Foto", id="maiusculas_e_parametros"),
    ],
)
def test_imagem_interpretada(cliente: TestClient, formato: str, tipo: str) -> None:
    texto = "WIFI:T:WPA;S:Rede Fictícia;P:senha-ficticia;;"

    resposta = enviar_imagem(cliente, gerar_bytes(gerar_codigo(texto), formato), tipo)

    assert resposta.status_code == 200
    assert resposta.headers["content-type"] == "application/json"
    assert resposta.json() == {
        "leituras": [
            {
                "texto": texto,
                "formato": "qr_code",
                "tipo": "wifi",
                "dados": {"rede": "Rede Fictícia", "seguranca": "WPA", "senha": "senha-ficticia"},
            }
        ]
    }


@pytest.mark.parametrize("rota", [ROTA_TEXTO, ROTA_TEXTOS, ROTA_IMAGEM])
def test_leitura_com_sucesso_nao_registra_o_conteudo(
    cliente: TestClient,
    rota: str,
    conferir_log_sem_segredo: Callable[[], None],
    capfd: pytest.CaptureFixture[str],
) -> None:
    texto = f"WIFI:T:WPA;S:Rede Fictícia;P:{SEGREDO};;"

    if rota == ROTA_TEXTO:
        resposta = cliente.post(rota, json={"texto": texto, "formato": "qr_code"})
    elif rota == ROTA_TEXTOS:
        resposta = cliente.post(rota, json=criar_lote([texto]))
    else:
        resposta = enviar_imagem(cliente, gerar_bytes(gerar_codigo(texto)))

    assert resposta.status_code == 200
    assert resposta.json()["leituras"][0]["dados"]["senha"] == SEGREDO
    conferir_log_sem_segredo()
    # Na hospedagem, a saída do processo também vai para o log.
    saida = capfd.readouterr()
    assert SEGREDO not in saida.out + saida.err


def test_imagem_com_dois_codigos(cliente: TestClient) -> None:
    qr_code, boleto = gerar_codigo("Olá, São João!"), gerar_codigo(BOLETO, "ITF")
    imagem = Image.new(
        "L", (max(qr_code.width, boleto.width), qr_code.height + boleto.height), 255
    )
    imagem.paste(qr_code, (0, 0))
    imagem.paste(boleto, (0, qr_code.height))

    resposta = enviar_imagem(cliente, gerar_bytes(imagem))

    assert resposta.status_code == 200
    # A ordem das leituras não é garantida.
    assert sorted(resposta.json()["leituras"], key=lambda leitura: leitura["formato"]) == [
        {
            "texto": BOLETO,
            "formato": "itf",
            "tipo": "boleto",
            "dados": {"codigo": BOLETO, "linha_digitavel": LINHA_BOLETO},
        },
        {"texto": "Olá, São João!", "formato": "qr_code", "tipo": "texto", "dados": None},
    ]


def test_imagem_sem_codigo(cliente: TestClient) -> None:
    resposta = enviar_imagem(cliente, gerar_bytes(Image.new("L", (64, 64), 255)))

    assert resposta.status_code == 200
    assert resposta.json() == {"leituras": []}


def test_imagem_no_limite_de_bytes(cliente: TestClient) -> None:
    # Bytes após o fim do PNG são ignorados na abertura.
    conteudo = gerar_bytes(gerar_codigo("no limite")).ljust(LIMITE_BYTES_IMAGEM, b"\0")

    resposta = enviar_imagem(cliente, conteudo)

    assert resposta.status_code == 200
    assert [leitura["texto"] for leitura in resposta.json()["leituras"]] == ["no limite"]


def test_imagem_acima_do_limite_de_bytes(
    cliente: TestClient, conferir_erro: Callable[..., None]
) -> None:
    conteudo = gerar_bytes(gerar_codigo(SEGREDO)) + SEGREDO.encode()

    resposta = enviar_imagem(cliente, conteudo.ljust(LIMITE_BYTES_IMAGEM + 1, b"\0"))

    conferir_erro(resposta, 413, "imagem_grande")


@pytest.mark.parametrize(
    ("tamanho_informado", "partes"),
    [
        # Sem partes: a recusa precisa ocorrer antes de ler o corpo.
        pytest.param(LIMITE_BYTES_IMAGEM + 1, [], id="so_pelo_content_length"),
        *(
            pytest.param(
                tamanho,
                [SEGREDO.encode().ljust(LIMITE_BYTES_IMAGEM - 1, b"\0"), b"\0", b"\0"],
                id=caso,
            )
            for tamanho, caso in [(None, "sem_content_length"), (10, "content_length_menor")]
        ),
    ],
)
def test_limite_de_bytes_nao_depende_do_content_length(
    cliente: TestClient,
    tamanho_informado: int | None,
    partes: list[bytes],
    conferir_erro: Callable[..., None],
) -> None:
    mensagens = [criar_parte(parte) for parte in partes]

    resposta = enviar_mensagens(cliente, mensagens, tamanho_informado)

    conferir_erro(resposta, 413, "imagem_grande")


@pytest.mark.parametrize(
    "cabecalhos",
    [
        pytest.param({"content-type": "image/gif"}, id="gif"),
        pytest.param({"content-type": f"image/{SEGREDO}"}, id="desconhecido"),
        pytest.param({"content-type": "multipart/form-data; boundary=limite"}, id="multipart"),
        pytest.param({}, id="ausente"),
    ],
)
def test_tipo_de_imagem_nao_aceito(
    cliente: TestClient, cabecalhos: dict[str, str], conferir_erro: Callable[..., None]
) -> None:
    # A imagem é válida: só o tipo informado justifica a recusa.
    conteudo = gerar_bytes(gerar_codigo(SEGREDO)) + SEGREDO.encode()

    resposta = cliente.post(ROTA_IMAGEM, content=conteudo, headers=cabecalhos)

    assert resposta.request.headers.get("content-type") == cabecalhos.get("content-type")
    conferir_erro(resposta, 415, "tipo_nao_aceito")


@pytest.mark.parametrize(
    "conteudo",
    [
        pytest.param(f"não é imagem: {SEGREDO}".encode(), id="texto"),
        pytest.param(b"", id="vazio"),
        pytest.param(gerar_bytes(gerar_codigo(SEGREDO))[:-40], id="truncado"),
    ],
)
def test_imagem_invalida(
    cliente: TestClient, conteudo: bytes, conferir_erro: Callable[..., None]
) -> None:
    conferir_erro(enviar_imagem(cliente, conteudo), 422, "imagem_invalida")


def test_imagem_acima_do_limite_de_pixels(
    cliente: TestClient, monkeypatch: pytest.MonkeyPatch, conferir_erro: Callable[..., None]
) -> None:
    imagem = gerar_codigo(SEGREDO)
    # Um limite menor evita gerar uma imagem pesada.
    monkeypatch.setattr(
        "src.core.decodificador.LIMITE_PIXELS_IMAGEM", imagem.width * imagem.height - 1
    )

    resposta = enviar_imagem(cliente, gerar_bytes(imagem))

    conferir_erro(resposta, 422, "imagem_invalida")
    assert "dimensões" in resposta.json()["mensagem"]


@pytest.mark.parametrize("funcao", ["decodificar_imagem", "interpretar_conteudo"])
def test_falha_inesperada_do_core_na_imagem(
    cliente: TestClient,
    funcao: str,
    monkeypatch: pytest.MonkeyPatch,
    conferir_erro: Callable[..., None],
    listar_falhas: Callable[[], list[str]],
) -> None:
    def falhar(_: object) -> None:
        raise RuntimeError(SEGREDO)

    monkeypatch.setattr(f"src.api.rotas.leituras.{funcao}", falhar)

    resposta = enviar_imagem(cliente, gerar_bytes(gerar_codigo(SEGREDO)))

    conferir_erro(resposta, 500, "erro_interno")
    [falha] = listar_falhas()
    assert "RuntimeError" in falha
    assert "src/api/rotas/leituras.py:" in falha
    assert "(_ler_codigos)" in falha


def test_decodificacao_ocorre_fora_da_thread_do_loop(
    cliente: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    threads: dict[str, int] = {}

    def decodificar(_: bytes) -> list[CodigoDecodificado]:
        threads["decodificacao"] = threading.get_ident()
        return []

    # O `TestClient` roda o loop em outra thread, e por isso ela é obtida aqui.
    async def aplicacao(scope: Scope, receive: Receive, send: Send) -> None:
        threads["loop"] = threading.get_ident()
        await cliente.app(scope, receive, send)

    monkeypatch.setattr("src.api.rotas.leituras.decodificar_imagem", decodificar)

    assert enviar_imagem(TestClient(aplicacao), b"imagem").status_code == 200
    assert threads["decodificacao"] != threads["loop"]


def test_cliente_que_desconecta_nao_gera_log_de_erro(
    cliente: TestClient,
    conferir_erro: Callable[..., None],
    listar_falhas: Callable[[], list[str]],
) -> None:
    mensagens = [criar_parte(SEGREDO.encode()), {"type": "http.disconnect"}]

    resposta = enviar_mensagens(cliente, mensagens)

    conferir_erro(resposta, 400, "entrada_invalida")
    assert listar_falhas() == []
