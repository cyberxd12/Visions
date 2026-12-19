"""Testes da abertura de imagens e da leitura de códigos do core."""

import os
import struct
import sys
import traceback
import zlib
from io import BytesIO

import pytest
import zxingcpp
from PIL import Image, ImageOps

from src.config.constants import LIMITE_PIXELS_IMAGEM, FormatoCodigo
from src.core.decodificador import abrir_imagem, decodificar_imagem
from src.core.modelos import CodigoDecodificado, ErroImagemInvalida

PRETO = (0, 0, 0)
BRANCO = (255, 255, 255)
TAMANHO = (64, 32)

# Nenhum trecho de 14 dígitos seguidos deste número tem dígito verificador GS1 válido. Em outros
# números, um pedaço pode passar por acaso, o que é uma limitação conhecida.
ITF_44_DIGITOS = "1234567890" * 4 + "1234"

# Formato gerado, texto codificado, texto esperado e formato esperado.
CASOS_POR_FORMATO = [
    ("QRCode", "https://exemplo.test/a?b=1", "https://exemplo.test/a?b=1", FormatoCodigo.QR_CODE),
    ("EAN13", "7891234567895", "7891234567895", FormatoCodigo.EAN_13),
    ("EAN8", "96385074", "96385074", FormatoCodigo.EAN_8),
    ("UPCA", "012345678905", "012345678905", FormatoCodigo.UPC_A),
    ("UPCE", "01234565", "01234565", FormatoCodigo.UPC_E),
    ("ITF", "07891234567895", "07891234567895", FormatoCodigo.ITF),
    ("Code128", "Lote-123", "Lote-123", FormatoCodigo.CODE_128),
    ("Code39", "ABC-123", "ABC-123", FormatoCodigo.CODE_39),
]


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


def cortar_imagem(formato: str) -> bytes:
    """Gera uma imagem interrompida antes do fim dos pixels."""
    conteudo = gerar_bytes(Image.effect_noise((128, 128), 80), formato)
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


def gerar_codigo(texto: str, formato: str = "QRCode") -> Image.Image:
    """Desenha o código em tons de cinza, com margem branca."""
    codigo = zxingcpp.create_barcode(texto, zxingcpp.BarcodeFormat[formato])
    return ImageOps.expand(Image.fromarray(codigo.to_image(scale=4)), border=40, fill=255)


def juntar_imagens(*imagens: Image.Image) -> Image.Image:
    """Empilha as imagens sobre um fundo branco."""
    largura = max(imagem.width for imagem in imagens)
    conjunto = Image.new("L", (largura, sum(imagem.height for imagem in imagens)), 255)
    topo = 0
    for imagem in imagens:
        conjunto.paste(imagem, (0, topo))
        topo += imagem.height
    return conjunto


def ler_campos(conteudo: bytes) -> list[tuple[str, FormatoCodigo]]:
    """Decodifica e devolve os campos, pois o repr dos modelos esconde o conteúdo."""
    codigos = decodificar_imagem(conteudo)
    assert all(isinstance(codigo, CodigoDecodificado) for codigo in codigos)
    return [(codigo.texto, codigo.formato) for codigo in codigos]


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
        pytest.param(cortar_imagem("JPEG"), id="jpeg_cortado"),
        pytest.param(cortar_imagem("PNG"), id="png_cortado"),
        pytest.param(cortar_imagem("WEBP"), id="webp_cortado"),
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


def test_casos_cobrem_todos_os_formatos() -> None:
    assert {caso[-1] for caso in CASOS_POR_FORMATO} == set(FormatoCodigo)


@pytest.mark.parametrize(
    ("formato_gerado", "texto", "texto_esperado", "formato_esperado"),
    [
        *(pytest.param(*caso, id=caso[-1].value) for caso in CASOS_POR_FORMATO),
        pytest.param("ITF", ITF_44_DIGITOS, ITF_44_DIGITOS, FormatoCodigo.ITF, id="itf_44_digitos"),
        pytest.param(
            "EAN13", "0012345678905", "012345678905", FormatoCodigo.UPC_A, id="ean_13_com_zero"
        ),
        pytest.param("EAN8", "01234565", "01234565", FormatoCodigo.EAN_8, id="ean_8_com_zero"),
        pytest.param("MicroQRCode", "12345", "12345", FormatoCodigo.QR_CODE, id="micro_qr"),
        pytest.param("RMQRCode", "abc", "abc", FormatoCodigo.QR_CODE, id="rmqr"),
        pytest.param("Code39Ext", "abc", "abc", FormatoCodigo.CODE_39, id="code_39_estendido"),
        pytest.param("ITF14", "12345678901231", "12345678901231", FormatoCodigo.ITF, id="itf_14"),
    ],
)
def test_le_texto_e_formato(
    formato_gerado: str, texto: str, texto_esperado: str, formato_esperado: FormatoCodigo
) -> None:
    conteudo = gerar_bytes(gerar_codigo(texto, formato_gerado), "PNG")

    assert ler_campos(conteudo) == [(texto_esperado, formato_esperado)]


@pytest.mark.parametrize(
    "texto",
    [
        pytest.param("linha 1\nlinha 2\r\nlinha 3", id="quebra_de_linha"),
        pytest.param("antes\x1ddepois", id="caractere_de_controle"),
        pytest.param("Ação, coração e pinguim: àéîõüç", id="acentos"),
    ],
)
def test_qr_preserva_o_texto(texto: str) -> None:
    conteudo = gerar_bytes(gerar_codigo(texto), "PNG")

    assert ler_campos(conteudo) == [(texto, FormatoCodigo.QR_CODE)]


def test_upc_a_com_13_digitos_perde_o_zero(monkeypatch: pytest.MonkeyPatch) -> None:
    # A biblioteca só devolve `UPCA` quando esse formato é pedido sozinho.
    conteudo = gerar_bytes(gerar_codigo("012345678905", "UPCA"), "PNG")
    codigos = zxingcpp.read_barcodes(abrir_imagem(conteudo), formats=zxingcpp.BarcodeFormat.UPCA)
    assert [(codigo.text, codigo.format) for codigo in codigos] == [
        ("0012345678905", zxingcpp.BarcodeFormat.UPCA)
    ]
    monkeypatch.setattr(zxingcpp, "read_barcodes", lambda *_, **__: codigos)

    assert ler_campos(conteudo) == [("012345678905", FormatoCodigo.UPC_A)]


def test_le_codigos_de_formatos_diferentes_na_mesma_imagem() -> None:
    imagem = juntar_imagens(
        gerar_codigo("texto do QR"),
        gerar_codigo("7891234567895", "EAN13"),
        gerar_codigo("Lote-123", "Code128"),
    )

    assert sorted(ler_campos(gerar_bytes(imagem, "PNG"))) == sorted(
        [
            ("texto do QR", FormatoCodigo.QR_CODE),
            ("7891234567895", FormatoCodigo.EAN_13),
            ("Lote-123", FormatoCodigo.CODE_128),
        ]
    )


@pytest.mark.parametrize(
    ("formato_gerado", "formato_esperado", "lado_a_lado"),
    [
        pytest.param("QRCode", FormatoCodigo.QR_CODE, False, id="qr_code_empilhados"),
        pytest.param("QRCode", FormatoCodigo.QR_CODE, True, id="qr_code_lado_a_lado"),
        pytest.param(
            "Code128",
            FormatoCodigo.CODE_128,
            False,
            id="code_128_empilhados",
            marks=pytest.mark.xfail(
                strict=True,
                raises=AssertionError,
                reason="a zxing-cpp funde códigos lineares iguais, empilhados e próximos",
            ),
        ),
        pytest.param("Code128", FormatoCodigo.CODE_128, True, id="code_128_lado_a_lado"),
    ],
)
def test_codigos_iguais_em_posicoes_distintas_sao_mantidos(
    formato_gerado: str, formato_esperado: FormatoCodigo, lado_a_lado: bool
) -> None:
    codigo = gerar_codigo("repetido", formato_gerado)
    if lado_a_lado:
        imagem = Image.new("L", (codigo.width * 2, codigo.height))
        imagem.paste(codigo, (0, 0))
        imagem.paste(codigo, (codigo.width, 0))
    else:
        imagem = juntar_imagens(codigo, codigo)

    campos = ler_campos(gerar_bytes(imagem, "PNG"))

    assert campos == [("repetido", formato_esperado)] * 2


@pytest.mark.parametrize("angulo", [15, 90, 180, 270])
@pytest.mark.parametrize(
    ("formato_gerado", "formato_esperado"),
    [("QRCode", FormatoCodigo.QR_CODE), ("Code128", FormatoCodigo.CODE_128)],
)
def test_le_codigo_girado(
    formato_gerado: str, formato_esperado: FormatoCodigo, angulo: int
) -> None:
    imagem = gerar_codigo("girado", formato_gerado).rotate(angulo, expand=True, fillcolor=255)

    assert ler_campos(gerar_bytes(imagem, "PNG")) == [("girado", formato_esperado)]


@pytest.mark.parametrize(
    ("formato_gerado", "texto", "texto_esperado", "formato_esperado"),
    [pytest.param(*caso, id=caso[-1].value) for caso in CASOS_POR_FORMATO],
)
def test_le_codigo_levemente_inclinado(
    formato_gerado: str, texto: str, texto_esperado: str, formato_esperado: FormatoCodigo
) -> None:
    imagem = gerar_codigo(texto, formato_gerado).rotate(
        3, Image.Resampling.BICUBIC, expand=True, fillcolor=255
    )

    assert ler_campos(gerar_bytes(imagem, "PNG")) == [(texto_esperado, formato_esperado)]


def test_itf_recusado_nao_afeta_o_codigo_ao_lado() -> None:
    imagem = juntar_imagens(gerar_codigo("12345678", "ITF"), gerar_codigo("7891234567895", "EAN13"))

    assert ler_campos(gerar_bytes(imagem, "PNG")) == [("7891234567895", FormatoCodigo.EAN_13)]


@pytest.mark.parametrize(
    ("altura", "angulo", "esperado"),
    [
        pytest.param(80, 12, [], id="so_pedacos"),
        pytest.param(120, 15, [], id="so_pedacos_barras_medias"),
        pytest.param(200, 18, [], id="so_pedacos_barras_altas"),
        pytest.param(200, 12, [(ITF_44_DIGITOS, FormatoCodigo.ITF)], id="completo_e_pedacos"),
    ],
)
def test_boleto_inclinado_nao_devolve_pedacos(
    altura: int, angulo: int, esperado: list[tuple[str, FormatoCodigo]]
) -> None:
    codigo = zxingcpp.create_barcode(ITF_44_DIGITOS, zxingcpp.BarcodeFormat.ITF)
    barras = Image.fromarray(codigo.to_image(scale=2))
    barras = barras.resize((barras.width, altura), Image.Resampling.NEAREST)
    imagem = ImageOps.expand(barras, border=40, fill=255).rotate(
        angulo, Image.Resampling.NEAREST, expand=True, fillcolor=255
    )
    # Controle: sem o filtro, a biblioteca devolve pedaços, inclusive de 14 dígitos.
    lidos = zxingcpp.read_barcodes(imagem, formats=zxingcpp.BarcodeFormat.ITF)
    assert 14 in {len(codigo.text) for codigo in lidos}

    assert ler_campos(gerar_bytes(imagem, "PNG")) == esperado


def test_le_codigo_com_orientacao_exif() -> None:
    exif = Image.Exif()
    exif[0x0112] = 6  # Orientação: exibir com giro de 90 graus no sentido horário.
    imagem = gerar_codigo("exif", "Code128").rotate(90, expand=True)

    campos = ler_campos(gerar_bytes(imagem, "JPEG", exif=exif))

    assert campos == [("exif", FormatoCodigo.CODE_128)]


@pytest.mark.parametrize("formato", ["JPEG", "WEBP"])
def test_le_qr_em_imagem_com_perda(formato: str) -> None:
    conteudo = gerar_bytes(gerar_codigo("compactado"), formato, quality=60)

    assert ler_campos(conteudo) == [("compactado", FormatoCodigo.QR_CODE)]


def test_le_qr_preto_em_png_transparente() -> None:
    codigo = gerar_codigo("transparente")
    imagem = Image.new("RGBA", codigo.size, (*PRETO, 0))
    # A máscara deixa opacos somente os módulos pretos.
    imagem.putalpha(ImageOps.invert(codigo))

    assert ler_campos(gerar_bytes(imagem, "PNG")) == [("transparente", FormatoCodigo.QR_CODE)]


@pytest.mark.parametrize(
    "imagem",
    [
        pytest.param(imagem_branca(), id="sem_codigo"),
        pytest.param(gerar_codigo("não aceito", "DataMatrix"), id="formato_nao_aceito"),
    ],
)
def test_imagem_sem_codigo_aceito_resulta_em_lista_vazia(imagem: Image.Image) -> None:
    assert decodificar_imagem(gerar_bytes(imagem, "PNG")) == []


def test_decodificar_recusa_conteudo_invalido() -> None:
    with pytest.raises(ErroImagemInvalida, match="não é uma imagem válida"):
        decodificar_imagem("isto não é uma imagem".encode())
