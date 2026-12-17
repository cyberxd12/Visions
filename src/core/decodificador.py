"""Abertura segura das imagens enviadas, que ficam somente em memória."""

from io import BytesIO

from PIL import Image, ImageOps

from src.config.constants import LIMITE_PIXELS_IMAGEM, TipoImagem
from src.core.modelos import ErroImagemInvalida

# O Pillow identifica os formatos pelo subtipo MIME em maiúsculas.
_FORMATOS_PILLOW = tuple(tipo.value.removeprefix("image/").upper() for tipo in TipoImagem)

# DecompressionBombError não herda de OSError e pode ocorrer já na abertura.
_ERROS_PILLOW = (OSError, SyntaxError, ValueError, Image.DecompressionBombError)

_MENSAGEM_IMAGEM_INVALIDA = "O arquivo não é uma imagem válida ou está em um formato não aceito."
_MENSAGEM_IMAGEM_GRANDE = "A imagem tem dimensões maiores que o permitido."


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
