"""Testes da interpretação dos conteúdos gerais do core."""

import socket

import pytest

from src.core.conteudos.contato import interpretar_contato
from src.core.conteudos.link import interpretar_link
from src.core.conteudos.wifi import interpretar_wifi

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
        pytest.param("https://a@banco.com@golpe.com", "golpe.com", id="duas_arrobas"),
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
        # O navegador usa "σ" no fim da palavra, e não "ς". O hífen é necessário: antes de
        # ".gr", o `lower()` do Python não considera que a palavra terminou.
        pytest.param("https://ΟΔΟΣ-1.gr", "οδοσ-1.gr", "xn---1-k9b7bby.gr", id="sigma_final"),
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
        pytest.param("file://exemplo.test/a", id="file"),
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


def ler_wifi(texto: str) -> tuple[str, str | None, str | None] | None:
    """Interpreta o Wi-Fi e devolve os campos, pois o modelo esconde o conteúdo no repr."""
    dados = interpretar_wifi(texto)
    return dados and (dados.rede, dados.seguranca, dados.senha)


@pytest.mark.parametrize(
    ("texto", "campos"),
    [
        pytest.param(
            "WIFI:T:WPA;S:MinhaRede;P:senha;;", ("MinhaRede", "WPA", "senha"), id="completo"
        ),
        pytest.param(
            "WIFI:P:senha;S:MinhaRede;T:WPA;;", ("MinhaRede", "WPA", "senha"), id="outra_ordem"
        ),
        pytest.param(
            "wifi:t:WPA;s:MinhaRede;p:senha;;", ("MinhaRede", "WPA", "senha"), id="minusculas"
        ),
        pytest.param("WIFI:T:WEP;S:a;P:b;;", ("a", "WEP", "b"), id="wep"),
        pytest.param("WIFI:T:SAE;S:a;P:b;;", ("a", "SAE", "b"), id="sae"),
        pytest.param("WIFI:T:WPA;S:Café São;P:maçã;;", ("Café São", "WPA", "maçã"), id="acentos"),
        pytest.param("WIFI:T:WPA;S:a;P:b", ("a", "WPA", "b"), id="sem_final"),
        pytest.param("\r\n WIFI:T:WPA;S:a;P:b;;\r\n", ("a", "WPA", "b"), id="quebras_nas_pontas"),
        pytest.param("WIFI:T:WPA;S:a;P:b\r\n", ("a", "WPA", "b"), id="quebra_apos_a_senha"),
        pytest.param("WIFI:T:WPA;S:a;P:b;H:true;;", ("a", "WPA", "b"), id="campo_extra"),
        pytest.param("WIFI:S:a; P:b;;", ("a", None, "b"), id="espaco_entre_campos"),
        pytest.param("WIFI:S:a;  ;P:b;;", ("a", None, "b"), id="trecho_so_com_espacos"),
    ],
)
def test_wifi_aceito(texto: str, campos: tuple[str, str | None, str | None]) -> None:
    assert ler_wifi(texto) == campos


@pytest.mark.parametrize(
    ("escrito", "lido"),
    [
        pytest.param(r"a\;b", "a;b", id="ponto_e_virgula"),
        pytest.param(r"a\,b", "a,b", id="virgula"),
        pytest.param(r"a\:b", "a:b", id="dois_pontos"),
        pytest.param(r"a\"b", 'a"b', id="aspas"),
        pytest.param(r"a\\b", r"a\b", id="barra_invertida"),
        pytest.param(r"a\\\;b", r"a\;b", id="barra_e_ponto_e_virgula"),
        pytest.param(r"a\\", "a\\", id="barra_no_fim"),
        pytest.param("a:b", "a:b", id="dois_pontos_sem_escape"),
        pytest.param('"a b"', "a b", id="par_de_aspas_externo"),
        pytest.param(r'"a\"b"', 'a"b', id="aspas_escapadas_entre_aspas"),
        pytest.param(r"\"a\"", '"a"', id="aspas_escapadas_nas_pontas"),
        pytest.param('"a', '"a', id="aspa_unica_no_inicio"),
        pytest.param('a"', 'a"', id="aspa_unica_no_fim"),
        pytest.param('"', '"', id="so_uma_aspa"),
        pytest.param(r'"a\"', '"a"', id="aspa_final_escapada"),
        pytest.param("  a  b  ", "  a  b  ", id="espacos"),
    ],
)
def test_wifi_le_o_valor_do_nome_e_da_senha(escrito: str, lido: str) -> None:
    assert ler_wifi(f"WIFI:T:WPA;S:{escrito};P:{escrito};;") == (lido, "WPA", lido)


def test_wifi_preserva_espaco_no_fim_da_senha_sem_ponto_e_virgula() -> None:
    assert ler_wifi("WIFI:T:WPA;S:a;P:senha ") == ("a", "WPA", "senha ")


@pytest.mark.parametrize(
    "seguranca",
    [
        pytest.param("T:nopass;", id="nopass"),
        pytest.param("T:NOPASS;", id="nopass_maiusculo"),
        pytest.param("T:;", id="vazia"),
        pytest.param("", id="ausente"),
    ],
)
@pytest.mark.parametrize(
    ("campo_senha", "senha"),
    [
        pytest.param("P:;", None, id="senha_vazia"),
        pytest.param("", None, id="sem_senha"),
        pytest.param("P:senha;", "senha", id="com_senha"),
    ],
)
def test_wifi_de_rede_aberta(seguranca: str, campo_senha: str, senha: str | None) -> None:
    assert ler_wifi(f"WIFI:{seguranca}S:MinhaRede;{campo_senha};") == ("MinhaRede", None, senha)


@pytest.mark.parametrize(
    "texto",
    [
        pytest.param("", id="vazio"),
        pytest.param("texto comum", id="texto"),
        pytest.param("WIFI:", id="so_prefixo"),
        pytest.param("WIFI:;;", id="sem_campos"),
        pytest.param("WIFI:T:WPA;P:senha;;", id="sem_rede"),
        pytest.param("WIFI:T:WPA;S:;P:senha;;", id="rede_vazia"),
        pytest.param('WIFI:T:WPA;S:"";P:senha;;', id="rede_vazia_entre_aspas"),
        pytest.param("WIFI:S:a;S:b;;", id="rede_repetida"),
        pytest.param("WIFI:S:a; s:b;;", id="rede_repetida_em_minuscula"),
        pytest.param("WIFI:S:a;P:b;P:c;;", id="senha_repetida"),
        pytest.param("WIFI:S:a;senha;;", id="trecho_sem_dois_pontos"),
        pytest.param("WIFI:S:a;P:senha\\", id="barra_solta_no_fim"),
    ],
)
def test_wifi_recusado(texto: str) -> None:
    assert ler_wifi(texto) is None


def ler_contato(texto: str) -> tuple[str | None, tuple[str, ...], tuple[str, ...]] | None:
    """Interpreta o contato e devolve os campos, pois o modelo esconde o conteúdo no repr."""
    dados = interpretar_contato(texto)
    return dados and (dados.nome, dados.telefones, dados.emails)


def montar_cartao(*linhas: str) -> str:
    """Envolve as linhas com o início e o fim de um vCard."""
    return "\n".join(("BEGIN:VCARD", "VERSION:3.0", *linhas, "END:VCARD"))


CARTAO_COMPLETO = montar_cartao(
    "N:Conceição;João;;;",
    "FN:João Conceição",
    "TEL;TYPE=CELL:+5511900000000",
    "EMAIL;TYPE=INTERNET:joao@exemplo.test",
)


@pytest.mark.parametrize(
    "texto",
    [
        pytest.param(CARTAO_COMPLETO, id="quebra_lf"),
        pytest.param(CARTAO_COMPLETO.replace("\n", "\r\n"), id="quebra_crlf"),
        pytest.param(CARTAO_COMPLETO.replace("\n", "\r"), id="quebra_cr"),
        pytest.param(CARTAO_COMPLETO.removesuffix("\nEND:VCARD"), id="sem_end"),
        pytest.param("\r\n\n" + CARTAO_COMPLETO, id="quebras_antes_do_begin"),
        pytest.param(
            "begin:vcard\nversion:3.0\nfn:João Conceição\ntel;type=cell:+5511900000000\n"
            "email:joao@exemplo.test\nend:vcard",
            id="minusculas",
        ),
    ],
)
def test_contato_completo(texto: str) -> None:
    assert ler_contato(texto) == ("João Conceição", ("+5511900000000",), ("joao@exemplo.test",))


@pytest.mark.parametrize(
    ("linha", "nome"),
    [
        pytest.param("FN:Mar\n ia", "Maria", id="dobra_com_espaco"),
        pytest.param("FN:Mar\n\tia", "Maria", id="dobra_com_tabulacao"),
        pytest.param("FN:Maria\n  Silva", "Maria Silva", id="dobra_mantem_o_segundo_espaco"),
        pytest.param("FN:Maria\n\t Silva", "Maria Silva", id="dobra_mantem_espaco_apos_tabulacao"),
        pytest.param("FN:Maria Silva\nN:Souza;Ana;;;", "Maria Silva", id="fn_antes_de_n"),
        pytest.param("N:Souza;Ana;;;\nFN:Maria Silva", "Maria Silva", id="fn_depois_de_n"),
        pytest.param("N:Silva;Ana;Clara;Dra.;Filha", "Dra. Ana Clara Silva Filha", id="n_completo"),
        pytest.param("N:Silva;Ana;;;", "Ana Silva", id="n_com_partes_vazias"),
        pytest.param("N:;Ana;;;", "Ana", id="n_sem_sobrenome"),
        pytest.param("N:Silva", "Silva", id="n_so_com_sobrenome"),
        pytest.param(r"N:Silva\;Souza;Ana;;;", "Ana Silva;Souza", id="n_com_escape"),
        pytest.param(r"FN:Silva\, Ana", "Silva, Ana", id="virgula"),
        pytest.param(r"FN:Ana\; Silva", "Ana; Silva", id="ponto_e_virgula"),
        pytest.param(r"FN:Ana\\Silva", r"Ana\Silva", id="barra_invertida"),
        pytest.param(r"FN:Ana\\nSilva", r"Ana\nSilva", id="barra_escapada_antes_de_n"),
        pytest.param(r"FN:Ana\nSilva", "Ana Silva", id="quebra_vira_espaco"),
        pytest.param("FN:Ana\u2028Silva", "Ana\u2028Silva", id="separador_unicode_no_valor"),
    ],
)
def test_contato_le_o_nome(linha: str, nome: str) -> None:
    assert ler_contato(montar_cartao(linha)) == (nome, (), ())


@pytest.mark.parametrize(
    ("linha", "nome"),
    [
        pytest.param("FN;ENCODING=QUOTED-PRINTABLE:Jos=C3=A9", "José", id="utf8_por_padrao"),
        pytest.param(
            "FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Jos=C3=A9", "José", id="utf8_informado"
        ),
        pytest.param(
            "FN;CHARSET=ISO-8859-1;ENCODING=QUOTED-PRINTABLE:Jos=E9", "José", id="iso_8859_1"
        ),
        pytest.param("FN;QUOTED-PRINTABLE:Jos=C3=A9", "José", id="parametro_sem_nome"),
        pytest.param("N;QUOTED-PRINTABLE:Concei=C3=A7=C3=A3o;Ana;;;", "Ana Conceição", id="n"),
        pytest.param("FN;QUOTED-PRINTABLE:Jos=C3=\n=A9 Silva", "José Silva", id="continuacao"),
        pytest.param("FN;QUOTED-PRINTABLE:Ana=\n Silva", "Ana Silva", id="continuacao_com_espaco"),
        pytest.param(
            "FN;CHARSET=INEXISTENTE;QUOTED-PRINTABLE:Jos=C3=A9", "José", id="charset_desconhecido"
        ),
        pytest.param(
            "FN;CHARSET=ISO-8859-99;QUOTED-PRINTABLE:Jos=C3=A9", "José", id="charset_inexistente"
        ),
        # O segundo byte de "ア" é a letra "A", que não vem codificada.
        pytest.param(
            "FN;CHARSET=SHIFT_JIS;QUOTED-PRINTABLE:=83A", "ア", id="byte_com_letra_ascii"
        ),
        # Em UTF-7, o valor viraria um surrogate isolado.
        pytest.param(
            "FN;CHARSET=UTF-7;QUOTED-PRINTABLE:+2AA-", "+2AA-", id="charset_fora_da_lista"
        ),
        pytest.param("FN;QUOTED-PRINTABLE:Jos=FF Silva", "Jos\ufffd Silva", id="bytes_invalidos"),
    ],
)
def test_contato_decodifica_quoted_printable(linha: str, nome: str) -> None:
    # O telefone confirma que a continuação não consome a linha seguinte.
    assert ler_contato(montar_cartao(linha, "TEL:1234")) == (nome, ("1234",), ())


@pytest.mark.parametrize(
    ("linhas", "telefones", "emails"),
    [
        pytest.param("TEL:1234", ("1234",), (), id="so_telefone"),
        pytest.param("EMAIL:ana@exemplo.test", (), ("ana@exemplo.test",), id="so_email"),
        pytest.param("TEL;TYPE=CELL:1234", ("1234",), (), id="parametro_com_nome"),
        pytest.param("TEL;CELL:1234", ("1234",), (), id="parametro_sem_nome"),
        pytest.param("item1.TEL:1234", ("1234",), (), id="grupo"),
        pytest.param('TEL;LABEL="a:b;c":1234', ("1234",), (), id="dois_pontos_entre_aspas"),
        pytest.param(
            "TEL;VALUE=uri:tel:+5511900000000", ("+5511900000000",), (), id="prefixo_tel"
        ),
        pytest.param(
            "EMAIL:mailto:ana@exemplo.test", (), ("ana@exemplo.test",), id="prefixo_mailto"
        ),
        pytest.param(
            "TEL:222\nEMAIL:b@exemplo.test\nTEL:111\nEMAIL:a@exemplo.test\n"
            "TEL:tel:222\nEMAIL:b@exemplo.test",
            ("222", "111"),
            ("b@exemplo.test", "a@exemplo.test"),
            id="varios_na_ordem_sem_repetir",
        ),
        pytest.param(
            "TEL:\nTEL:1234\nTEL: \nEMAIL:\nEMAIL:mailto:", ("1234",), (), id="vazios_ignorados"
        ),
        pytest.param("linha malformada\nTEL:1234", ("1234",), (), id="linha_malformada"),
        pytest.param("ORG:Empresa\nX-OUTRO:a\nTEL:1234", ("1234",), (), id="campo_desconhecido"),
    ],
)
def test_contato_le_telefones_e_emails(
    linhas: str, telefones: tuple[str, ...], emails: tuple[str, ...]
) -> None:
    assert ler_contato(montar_cartao(linhas)) == (None, telefones, emails)


@pytest.mark.parametrize("separador", ["END:VCARD\n", ""], ids=["com_end", "sem_end"])
def test_contato_le_so_o_primeiro(separador: str) -> None:
    primeiro = "BEGIN:VCARD\nN:Silva;Ana;;;\nTEL:111\n"
    segundo = "BEGIN:VCARD\nFN:Bruno\nTEL:222\nEMAIL:bruno@exemplo.test\nEND:VCARD"
    assert ler_contato(primeiro + separador + segundo) == ("Ana Silva", ("111",), ())


@pytest.mark.parametrize(
    "texto",
    [
        pytest.param("", id="vazio"),
        pytest.param("texto comum", id="texto"),
        pytest.param("VERSION:3.0\nFN:Ana\nEND:VCARD", id="sem_begin"),
        pytest.param("BEGIN:VCALENDAR\nFN:Ana\nEND:VCALENDAR", id="calendario"),
        pytest.param("BEGIN:VCARD", id="so_begin"),
        pytest.param(montar_cartao("ORG:Empresa"), id="sem_dados"),
        pytest.param(montar_cartao("FN:", "N:;;;;", "TEL:", "EMAIL: "), id="campos_vazios"),
    ],
)
def test_contato_recusado(texto: str) -> None:
    assert ler_contato(texto) is None
