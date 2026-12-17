"""Testes da abertura de imagens do core."""

import os
import struct
import sys
import traceback
import zlib
from io import BytesIO

import pytest
from PIL import Image

from src.config.constants import LIMITE_PIXELS_IMAGEM
from src.core.decodificador import abrir_imagem
from src.core.modelos import ErroImagemInvalida

PRETO = (0, 0, 0)
BRANCO = (255, 255, 255)
TAMANHO = (64, 32)


def gerar_bytes(imagem: Image.Image, formato: str, **opcoes: object) -> bytes:
    """Codifica a imagem em memória no formato pedido."""
    destino = BytesIO()
    imagem.save(destino, format=formato, **opcoes)
    return destino.getvalue()


def imagem_branca() -> Image.Image:
    """Cria a imagem branca usada como base dos testes."""
    return Image.new("RGB", TAMANHO, "white")


def forjar_png(largura: int, altura: int) -> bytes:
    """Monta um PNG que declara as dimensões, mas não contém pixels."""

    def bloco(tipo: bytes, dados: bytes) -> bytes:
        verificador = struct.pack(">I", zlib.crc32(tipo + dados))
        return struct.pack(">I", len(dados)) + tipo + dados + verificador

    cabecalho = struct.pack(">IIBBBBB", largura, altura, 8, 0, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + bloco(b"IHDR", cabecalho) + bloco(b"IDAT", b"")


def cortar_jpeg() -> bytes:
    """Gera um JPEG interrompido antes do fim dos pixels."""
    conteudo = gerar_bytes(Image.effect_noise((128, 128), 80), "JPEG")
    return conteudo[: len(conteudo) // 2]


def corromper_png() -> bytes:
    """Gera um PNG com cabeçalho íntegro e pixels compactados inválidos."""
    conteudo = bytearray(gerar_bytes(imagem_branca(), "PNG"))
    inicio_dados = conteudo.index(b"IDAT") + len(b"IDAT")
    conteudo[inicio_dados : inicio_dados + 4] = b"\xff" * 4
    return bytes(conteudo)


def imagem_transparente(modo: str) -> bytes:
    """Gera um PNG preto e transparente, com um único pixel opaco em (1, 0)."""
    if modo == "P":
        imagem = Image.new("P", (2, 1), 0)
        imagem.putpalette([*PRETO, *PRETO])
        imagem.putpixel((1, 0), 1)
        return gerar_bytes(imagem, "PNG", transparency=0)
    imagem = Image.new(modo, (2, 1), 0)
    imagem.putpixel((1, 0), (0,) * (len(modo) - 1) + (255,))
    return gerar_bytes(imagem, "PNG")


@pytest.mark.parametrize("formato", ["JPEG", "PNG", "WEBP"])
def test_formatos_aceitos_saem_em_rgb(formato: str) -> None:
    # A origem em tons de cinza comprova a conversão.
    imagem = abrir_imagem(gerar_bytes(Image.new("L", TAMANHO, 255), formato))

    assert (imagem.mode, imagem.size) == ("RGB", TAMANHO)


def test_jpeg_com_imagem_extra_e_aceito() -> None:
    conteudo = gerar_bytes(
        imagem_branca(), "MPO", save_all=True, append_images=[Image.new("RGB", TAMANHO)]
    )
    assert Image.open(BytesIO(conteudo)).format == "MPO"

    imagem = abrir_imagem(conteudo)

    assert (imagem.mode, imagem.size) == ("RGB", TAMANHO)
    assert imagem.getpixel((0, 0)) == BRANCO


def test_orientacao_exif_e_aplicada() -> None:
    original = imagem_branca()
    original.paste(PRETO, (0, 0, 32, 16))
    exif = Image.Exif()
    exif[0x0112] = 6  # Orientação: exibir com giro de 90 graus no sentido horário.

    imagem = abrir_imagem(gerar_bytes(original, "JPEG", exif=exif))

    # O canto superior esquerdo passa a ser o superior direito.
    assert imagem.size == (32, 64)
    assert max(imagem.getpixel((28, 4))) < 30
    assert min(imagem.getpixel((4, 4))) > 225
    assert min(imagem.getpixel((28, 60))) > 225


@pytest.mark.parametrize("modo", ["RGBA", "LA", "P"])
def test_transparencia_vira_branco_e_preserva_preto(modo: str) -> None:
    imagem = abrir_imagem(imagem_transparente(modo))

    assert imagem.mode == "RGB"
    assert imagem.getpixel((0, 0)) == BRANCO
    assert imagem.getpixel((1, 0)) == PRETO


@pytest.mark.parametrize(
    "conteudo",
    [
        pytest.param(b"", id="vazio"),
        pytest.param("isto não é uma imagem".encode(), id="texto"),
        pytest.param(gerar_bytes(imagem_branca(), "GIF"), id="gif"),
        pytest.param(cortar_jpeg(), id="jpeg_cortado"),
        pytest.param(corromper_png(), id="png_corrompido"),
    ],
)
def test_conteudo_invalido_e_recusado_sem_expor_erro_original(conteudo: bytes) -> None:
    with pytest.raises(ErroImagemInvalida, match="não é uma imagem válida") as captura:
        abrir_imagem(conteudo)

    texto = "".join(traceback.format_exception(captura.value))
    assert "PIL" not in texto
    assert "During handling" not in texto
    assert "direct cause" not in texto


@pytest.mark.parametrize(
    ("largura", "altura"),
    [
        pytest.param(LIMITE_PIXELS_IMAGEM + 1, 1, id="logo_acima_do_limite"),
        pytest.param(50_000, 50_000, id="bomba_de_descompressao"),
    ],
)
def test_excesso_de_pixels_e_recusado_antes_de_carregar(largura: int, altura: int) -> None:
    # Sem pixels no arquivo, carregar a imagem geraria a mensagem de conteúdo inválido.
    with pytest.raises(ErroImagemInvalida, match="dimensões") as captura:
        abrir_imagem(forjar_png(largura, altura))

    assert "DecompressionBombError" not in "".join(traceback.format_exception(captura.value))


def test_abertura_nao_grava_em_disco() -> None:
    conteudo = gerar_bytes(imagem_branca(), "PNG")
    gravacoes: list[object] = []
    observando = True

    def observar(evento: str, argumentos: tuple) -> None:
        if observando and evento == "open":
            caminho, _, opcoes = argumentos
            if opcoes & (os.O_WRONLY | os.O_RDWR | os.O_CREAT):
                gravacoes.append(caminho)

    # O Python não remove este tipo de observador; por isso ele é desligado ao final.
    sys.addaudithook(observar)
    try:
        abrir_imagem(conteudo)
        assert gravacoes == []
        # Controle: comprova que o observador detecta uma abertura para escrita.
        with open(os.devnull, "wb"):
            pass
        assert gravacoes == [os.devnull]
    finally:
        observando = False
