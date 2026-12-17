"""Testes da interpretação dos conteúdos gerais do core."""

import socket

import pytest

from src.core.conteudos.link import interpretar_link

ROTULO_63 = "a" * 63


def ler_link(texto: str) -> tuple[str, str, str | None] | None:
    """Interpreta o link e devolve os campos, pois o modelo esconde o conteúdo no repr."""
    dados = interpretar_link(texto)
    return dados and (dados.endereco, dados.dominio, dados.dominio_punycode)


@pytest.mark.parametrize(
    ("endereco", "dominio"),
    [
        pytest.param("http://exemplo.test", "exemplo.test", id="http"),
        pytest.param("https://exemplo.test", "exemplo.test", id="https"),
        pytest.param("HTTPS://EXEMPLO.Test/Pagina", "exemplo.test", id="maiusculas"),
        pytest.param("https://exemplo.test:8443/a", "exemplo.test", id="porta"),
        pytest.param("https://exemplo.test/a/b?c=1&d=é#fim", "exemplo.test", id="completo"),
        pytest.param("https://exemplo.test?c=@golpe.com", "exemplo.test", id="arroba_na_consulta"),
        pytest.param("https://meu_site.exemplo.test", "meu_site.exemplo.test", id="sublinhado"),
        pytest.param("http://localhost:8000", "localhost", id="localhost"),
        pytest.param("https://exemplo.test./a", "exemplo.test.", id="ponto_final"),
        pytest.param(f"https://{ROTULO_63}.test", f"{ROTULO_63}.test", id="rotulo_com_63"),
        pytest.param("https://banco.com@golpe.com", "golpe.com", id="usuario_falso"),
        pytest.param("https://banco.com:senha@golpe.com:443/a", "golpe.com", id="senha_falsa"),
        pytest.param("https://golpe。com", "golpe.com", id="ponto_ideografico"),
        pytest.param("http://192.0.2.10:8080/a", "192.0.2.10", id="ipv4"),
        pytest.param("http://[::1]/a", "[::1]", id="ipv6"),
        pytest.param("http://[::1]:8080/a", "[::1]", id="ipv6_com_porta"),
    ],
)
def test_link_aceito(endereco: str, dominio: str) -> None:
    assert ler_link(endereco) == (endereco, dominio, None)


def test_link_perde_os_espacos_das_pontas() -> None:
    assert ler_link(" \r\n\thttps://exemplo.test/a \n") == (
        "https://exemplo.test/a",
        "exemplo.test",
        None,
    )


@pytest.mark.parametrize(
    ("endereco", "dominio", "punycode"),
    [
        pytest.param("https://faß.de", "faß.de", "xn--fa-hia.de", id="eszett"),
        pytest.param("https://xn--fa-hia.de", "faß.de", "xn--fa-hia.de", id="ja_em_punycode"),
        pytest.param("https://XN--FA-HIA.DE", "faß.de", "xn--fa-hia.de", id="punycode_maiusculo"),
        # O segundo caractere é o "а" cirílico.
        pytest.param(
            "https://b\u0430nco.com", "b\u0430nco.com", "xn--bnco-53d.com", id="homografo"
        ),
        # O navegador usa "σ" no fim da palavra, e não "ς".
        pytest.param("https://ΟΔΟΣ.gr", "οδοσ.gr", "xn--pxavbq.gr", id="sigma_final"),
    ],
)
def test_link_internacional_traz_o_punycode(endereco: str, dominio: str, punycode: str) -> None:
    assert ler_link(endereco) == (endereco, dominio, punycode)


@pytest.mark.parametrize(
    "texto",
    [
        pytest.param("javascript:alert(1)", id="javascript"),
        pytest.param("javascript://exemplo.test/%0Aalert(1)", id="javascript_com_dominio"),
        pytest.param("data:text/html,<b>oi</b>", id="data"),
        pytest.param("ftp://exemplo.test/a", id="ftp"),
        pytest.param("texto comum", id="texto"),
        pytest.param("exemplo.test", id="sem_esquema"),
        pytest.param("", id="vazio"),
        pytest.param(" \n", id="so_espacos"),
        pytest.param("https:exemplo.com", id="sem_barras"),
        pytest.param("https://", id="sem_dominio"),
        pytest.param("https:///golpe.com", id="tres_barras"),
        pytest.param("https://usuario@", id="so_usuario"),
        pytest.param("https://golpe.com\\@banco.com", id="barra_invertida"),
        pytest.param("https://exemplo.test:abc", id="porta_nao_numerica"),
        pytest.param("https://exemplo.test:65536", id="porta_fora_da_faixa"),
        pytest.param("https://exemplo..test", id="rotulo_vazio"),
        pytest.param("https://.exemplo.test", id="ponto_inicial"),
        pytest.param(f"https://{ROTULO_63}a.test", id="rotulo_com_64"),
        pytest.param("https://golpe%2ecom", id="porcentagem"),
        pytest.param("https://xn--a", id="punycode_invalido"),
        pytest.param("https://2130706433", id="ipv4_decimal"),
        pytest.param("https://0x7f.1", id="ipv4_hexadecimal"),
        pytest.param("https://1.2.3.999", id="ipv4_fora_da_faixa"),
        pytest.param("https://[::1", id="ipv6_sem_fechar"),
        pytest.param("https://[1::2::3]", id="ipv6_malformado"),
        pytest.param("https://[fe80::1%25eth0]", id="ipv6_com_zona"),
        pytest.param("https://[::1]golpe.com", id="ipv6_com_sufixo"),
    ],
)
def test_link_recusado(texto: str) -> None:
    assert ler_link(texto) is None


@pytest.mark.parametrize("modelo", ["https://exem{}plo.test", "https://exemplo.test/a{}b"])
@pytest.mark.parametrize(
    "caractere",
    [
        pytest.param(" ", id="espaco"),
        pytest.param("\n", id="quebra_de_linha"),
        pytest.param("\t", id="tabulacao"),
        pytest.param("\x00", id="nulo"),
        pytest.param("\u202e", id="inversao_de_texto"),
        pytest.param("\u200b", id="espaco_invisivel"),
    ],
)
def test_link_com_caractere_proibido_no_meio_e_recusado(modelo: str, caractere: str) -> None:
    assert ler_link(modelo.format(caractere)) is None


def test_link_nunca_acessa_a_rede(monkeypatch: pytest.MonkeyPatch) -> None:
    acessos = []

    def registrar_acesso(*argumentos: object, **_: object) -> None:
        acessos.append(argumentos)
        raise AssertionError("O core tentou acessar a rede.")

    for nome in ("socket", "create_connection", "getaddrinfo", "gethostbyname"):
        monkeypatch.setattr(socket, nome, registrar_acesso)

    for endereco in ("https://exemplo.test/a", "https://faß.de", "http://192.0.2.10"):
        assert ler_link(endereco) is not None
    assert acessos == []
