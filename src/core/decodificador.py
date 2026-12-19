"""Abertura segura das imagens enviadas e leitura dos códigos, somente em memória."""

from io import BytesIO
from itertools import cycle

import zxingcpp
from PIL import Image, ImageOps

from src.config.constants import (
    LIMITE_PIXELS_IMAGEM,
    TAMANHO_ITF_BOLETO,
    TAMANHO_ITF_CAIXA,
    FormatoCodigo,
    TipoImagem,
)
from src.core.modelos import CodigoDecodificado, ErroImagemInvalida

# O Pillow identifica os formatos pelo subtipo MIME em maiúsculas.
_FORMATOS_PILLOW = tuple(tipo.value.removeprefix("image/").upper() for tipo in TipoImagem)

# DecompressionBombError não herda de OSError e pode ocorrer já na abertura.
_ERROS_PILLOW = (OSError, SyntaxError, ValueError, Image.DecompressionBombError)

_MENSAGEM_IMAGEM_INVALIDA = "O arquivo não é uma imagem válida ou está em um formato não aceito."
_MENSAGEM_IMAGEM_GRANDE = "A imagem tem dimensões maiores que o permitido."

# As chaves também definem os formatos pedidos na leitura.
_FORMATOS_ZXING = {
    zxingcpp.BarcodeFormat.QRCode: FormatoCodigo.QR_CODE,
    zxingcpp.BarcodeFormat.EAN13: FormatoCodigo.EAN_13,
    zxingcpp.BarcodeFormat.EAN8: FormatoCodigo.EAN_8,
    zxingcpp.BarcodeFormat.UPCA: FormatoCodigo.UPC_A,
    zxingcpp.BarcodeFormat.UPCE: FormatoCodigo.UPC_E,
    zxingcpp.BarcodeFormat.ITF: FormatoCodigo.ITF,
    zxingcpp.BarcodeFormat.Code128: FormatoCodigo.CODE_128,
    zxingcpp.BarcodeFormat.Code39: FormatoCodigo.CODE_39,
}


def decodificar_imagem(conteudo: bytes) -> list[CodigoDecodificado]:
    """Lê os códigos da imagem, sem remover repetidos.

    A biblioteca, porém, pode fundir códigos de barras iguais e próximos.
    Códigos ITF só são aceitos com 44 dígitos ou com 14 e dígito verificador válido.

    Devolve lista vazia se não restar nenhum código e gera `ErroImagemInvalida` se o
    conteúdo não puder ser lido como imagem aceita.
    """
    lidos = zxingcpp.read_barcodes(
        abrir_imagem(conteudo),
        formats=tuple(_FORMATOS_ZXING),
        # O modo padrão troca caracteres de controle por marcas como "<LF>".
        text_mode=zxingcpp.TextMode.Plain,
    )
    codigos = [_converter_codigo(codigo) for codigo in lidos]
    return [codigo for codigo in codigos if _deve_aceitar(codigo)]


def abrir_imagem(conteudo: bytes) -> Image.Image:
    """Abre a imagem em RGB, na orientação correta e sem transparência.

    Gera `ErroImagemInvalida` se o conteúdo não puder ser lido como imagem aceita.
    """
    try:
        imagem = Image.open(BytesIO(conteudo), formats=_FORMATOS_PILLOW)
    except Image.DecompressionBombError:
        raise ErroImagemInvalida(_MENSAGEM_IMAGEM_GRANDE) from None
    except _ERROS_PILLOW:
        raise ErroImagemInvalida(_MENSAGEM_IMAGEM_INVALIDA) from None

    # A abertura lê só o cabeçalho; recusar aqui evita alocar memória para os pixels.
    if imagem.width * imagem.height > LIMITE_PIXELS_IMAGEM:
        raise ErroImagemInvalida(_MENSAGEM_IMAGEM_GRANDE)

    try:
        imagem.load()
        ImageOps.exif_transpose(imagem, in_place=True)
        return _aplicar_fundo_branco(imagem).convert("RGB")
    except _ERROS_PILLOW:
        raise ErroImagemInvalida(_MENSAGEM_IMAGEM_INVALIDA) from None


def _aplicar_fundo_branco(imagem: Image.Image) -> Image.Image:
    """Troca a transparência por branco; sem isso, um QR Code preto ficaria ilegível."""
    if not imagem.has_transparency_data:
        return imagem
    imagem_rgba = imagem.convert("RGBA")
    fundo = Image.new("RGBA", imagem.size, "white")
    return Image.alpha_composite(fundo, imagem_rgba)


def _converter_codigo(codigo: zxingcpp.Barcode) -> CodigoDecodificado:
    """Converte o código da biblioteca, com os dígitos impressos no caso de UPC."""
    # Variantes, como Micro QR Code e ITF-14, só são reconhecidas pela família. Em EAN e
    # UPC a família é a mesma para todos, e por isso o formato exato vem primeiro.
    formato = _FORMATOS_ZXING.get(codigo.format) or _FORMATOS_ZXING[codigo.symbology]

    if formato is FormatoCodigo.UPC_E:
        # O texto vem expandido para 13 dígitos.
        return CodigoDecodificado(codigo.extra["UPCE"], formato)

    # UPC-A é um EAN-13 iniciado por 0, e a biblioteca o devolve assim.
    if formato in (FormatoCodigo.EAN_13, FormatoCodigo.UPC_A) and codigo.text.startswith("0"):
        return CodigoDecodificado(codigo.text[1:], FormatoCodigo.UPC_A)

    return CodigoDecodificado(codigo.text, formato)


def _deve_aceitar(codigo: CodigoDecodificado) -> bool:
    """Aceita ITF só de boleto ou de caixa com dígito verificador válido; o resto, sempre."""
    if codigo.formato is not FormatoCodigo.ITF:
        return True
    # Um ITF inclinado pode ser lido em pedaços que parecem códigos inteiros. O dígito
    # verificador recusa a maioria dos pedaços que têm o tamanho do código de caixa.
    if len(codigo.texto) == TAMANHO_ITF_CAIXA:
        return _tem_digito_gs1_valido(codigo.texto)
    return len(codigo.texto) == TAMANHO_ITF_BOLETO


def _tem_digito_gs1_valido(digitos: str) -> bool:
    """Confere o dígito verificador do ITF-14, com pesos 3 e 1 a partir do primeiro dígito."""
    # O verificador é o último dígito, tem peso 1 e completa a soma até um múltiplo de 10.
    soma = sum(int(digito) * peso for digito, peso in zip(digitos, cycle((3, 1))))
    return soma % 10 == 0
