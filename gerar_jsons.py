# -*- coding: utf-8 -*-
"""
Gera os JSONs do Dashboard do Portfólio de Logística a partir dos Excel dos projetos.

Uso: duplo clique em atualizar_dashboard.bat (ou: python gerar_jsons.py)

O script:
  1. Lê todos os arquivos "LOG-xxx - Nome do projeto.xlsx" da pasta do SharePoint (sincronizada pelo OneDrive),
     incluindo extensões de projetos, como "LOG-010.1 - Nome.xlsx";
  2. Gera um json/LOG-xxx.json por projeto (ID sempre com 3 dígitos; extensões viram LOG-xxx.y.json);
  3. Recria projects.index.json, projects.index.js, portfolio.json, projects.data.js e MANIFESTO.txt;
  4. Remove da pasta json os LOG-xx.json antigos que não correspondem mais a nenhum Excel.
"""
import datetime as dt
import glob
import json
import os
import re
import sys
import unicodedata
import urllib.parse
import warnings

warnings.filterwarnings("ignore")

try:
    import openpyxl
except ImportError:
    print("ERRO: biblioteca openpyxl não instalada. Rode: python -m pip install openpyxl")
    sys.exit(1)

# ---------------------------------------------------------------------------
# CONFIGURAÇÃO
# ---------------------------------------------------------------------------
# Caminho da pasta 0_Portfolio_Logística sincronizada no computador.
# Deixe vazio ("") para o script procurar sozinho dentro da sua pasta de usuário.
PASTA_EXCEL = r""

NOME_PASTA_EXCEL = "0_Portfolio_Logística"
URL_PASTA_SHAREPOINT = (
    "https://corpclarobr.sharepoint.com/sites/USER-Transporte-TorrePerformanceeProjetos/"
    "Documentos Compartilhados/Sustentação Transporte/"
    "_Suporte operacional e melhoria contínua/_Portfolio/0_Portfolio_Logística/"
)
IGNORAR_IDS = {"LOG-000"}  # modelos

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PASTA_JSON = os.path.join(BASE_DIR, "json")


# ---------------------------------------------------------------------------
# Utilitários
# ---------------------------------------------------------------------------
def sem_acento(texto):
    return "".join(c for c in unicodedata.normalize("NFD", str(texto)) if unicodedata.category(c) != "Mn")


def chave(texto):
    return re.sub(r"[^a-z0-9]", "", sem_acento(texto).lower())


def limpar(valor):
    if valor is None:
        return ""
    if isinstance(valor, str):
        texto = valor.replace("\u200b", "").replace("\\n", "\n").strip()
        return "" if texto in ("-", "#VALUE!", "#N/A", "#REF!", "#DIV/0!") else texto
    return valor


def data_iso(valor):
    valor = limpar(valor)
    if isinstance(valor, dt.datetime):
        return valor.strftime("%Y-%m-%d")
    if isinstance(valor, dt.date):
        return valor.isoformat()
    if isinstance(valor, str):
        m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{2,4})$", valor)
        if m:
            d, mth, y = (int(x) for x in m.groups())
            y = y + 2000 if y < 100 else y
            return f"{y:04d}-{mth:02d}-{d:02d}"
        if re.match(r"^\d{4}-\d{2}-\d{2}", valor):
            return valor[:10]
    return ""


def numero(valor):
    valor = limpar(valor)
    if isinstance(valor, (int, float)):
        return float(valor)
    try:
        return float(str(valor).replace(",", "."))
    except (TypeError, ValueError):
        return 0.0


def inteiro_ou_texto(valor):
    valor = limpar(valor)
    if isinstance(valor, float) and valor.is_integer():
        return int(valor)
    return valor


def normalizar_id(texto):
    """LOG-15 -> LOG-015 | LOG-010.1 -> LOG-010.1 (extensão do projeto principal)."""
    m = re.search(r"LOG\s*-?\s*(\d+)(?:\.(\d+))?", str(texto), re.I)
    if not m:
        return ""
    principal = f"LOG-{int(m.group(1)):03d}"
    return f"{principal}.{int(m.group(2))}" if m.group(2) else principal


def ordem_id(project_id):
    """Ordena LOG-010, LOG-010.1, LOG-010.2, LOG-011..."""
    m = re.search(r"(\d+)(?:\.(\d+))?", project_id)
    return (int(m.group(1)), int(m.group(2) or 0)) if m else (0, 0)


def texto_celula(valor):
    valor = limpar(valor)
    if isinstance(valor, (dt.date, dt.datetime)):
        return data_iso(valor)
    return str(valor) if valor != "" else ""


def anotacao(celula):
    """Texto da anotação/comentário do Excel na célula, sem o nome do autor."""
    comentario = getattr(celula, "comment", None)
    if not comentario or not comentario.text:
        return ""
    texto = str(comentario.text).replace("\r", "")
    texto = re.sub(r"^\[Threaded comment\].*?Comment:\s*", "", texto, flags=re.S | re.I)
    linhas = [l.strip() for l in texto.split("\n")]
    autor = (getattr(comentario, "author", "") or "").strip()
    if linhas and linhas[0].endswith(":") and (not autor or linhas[0][:-1].strip().lower() == autor.lower() or len(linhas) > 1):
        linhas = linhas[1:]
    return "\n".join(l for l in linhas if l).strip()


def anotacao_linha(ws, linha, col_ini, col_fim=None):
    """Anotação em qualquer célula da linha da etapa: nº, atividade, responsável, status, datas e gantt."""
    col_fim = col_fim or ws.max_column
    for c in range(max(1, col_ini), col_fim + 1):
        texto = anotacao(ws.cell(linha, c))
        if texto:
            return texto
    return ""


def ler_entregaveis(ws, rotulos):
    """
    Lê TODOS os entregáveis do quadro 'Entregáveis do Projeto:', em qualquer coluna do quadro
    (ex.: 1 a 3 na coluna B e 4 a 6 na coluna E). Linhas que continuam um item são juntadas a ele.
    """
    pos = rotulos.get(chave("Entregáveis do Projeto:"))
    if not pos:
        return []
    r0, c0 = pos
    # só as colunas do quadro (B a G); o macrocronograma começa depois
    colunas = range(c0, min(ws.max_column, c0 + 5) + 1)
    secoes = ("statusdoprojeto", "risco", "escopo", "macroatividades", "entregaveisdoprojeto", "observacoes", "proximospassos")
    eh_secao = lambda texto: any(chave(str(texto).split("\n")[0]).startswith(s) for s in secoes)
    # fim do quadro: próxima seção (ex.: "Status do Projeto", com ou sem ':') ou 2 linhas vazias seguidas
    fim, vazias = r0, 0
    for r in range(r0 + 1, min(ws.max_row, r0 + 25) + 1):
        valores = [ws.cell(r, c).value for c in colunas]
        textos = [str(v).strip() for v in valores if v not in (None, "")]
        if any(eh_secao(t) or (t.endswith(":") and len(t) < 40 and "\n" not in t) for t in textos):
            break
        if not textos:
            vazias += 1
            if vazias >= 2:
                break
            continue
        vazias = 0
        fim = r
    itens = []
    for c in colunas:
        atual = None
        for r in range(r0 + 1, fim + 1):
            valor = ws.cell(r, c).value
            if valor in (None, ""):
                continue
            for linha in str(valor).replace("\r", "").split("\n"):
                linha = linha.strip()
                if not linha or limpar(linha) == "":
                    continue
                if eh_secao(linha):
                    break
                m = re.match(r"^\s*(\d+)\s*[.)\-–]\s*(.*)$", linha)
                if m:
                    atual = {"n": int(m.group(1)), "t": m.group(2).strip()}
                    itens.append(atual)
                elif atual is not None:
                    atual["t"] = f'{atual["t"]} {linha}'.strip()
                else:
                    atual = {"n": None, "t": linha}
                    itens.append(atual)
    numerados = sorted([i for i in itens if i["n"] is not None], key=lambda i: i["n"])
    outros = [i for i in itens if i["n"] is None]
    vistos, saida = set(), []
    for item in numerados + outros:
        texto = re.sub(r"\s+", " ", item["t"]).strip().rstrip(";").strip()
        if texto and texto.lower() not in vistos:
            vistos.add(texto.lower())
            saida.append(texto)
    return saida


# ---------------------------------------------------------------------------
# Leitura das abas
# ---------------------------------------------------------------------------
def mapa_rotulos(ws, linhas=range(1, 40), colunas=range(1, 9)):
    """Encontra células de rótulo (ex.: 'Projeto:') e devolve a posição de cada uma."""
    rotulos = {}
    for r in linhas:
        for c in colunas:
            v = ws.cell(r, c).value
            if isinstance(v, str) and v.strip().endswith(":"):
                rotulos.setdefault(chave(v), (r, c))
    return rotulos


def valor_ao_lado(ws, rotulos, *nomes):
    for nome in nomes:
        pos = rotulos.get(chave(nome))
        if pos:
            return limpar(ws.cell(pos[0], pos[1] + 1).value)
    return ""


def anotacao_ao_lado(ws, rotulos, *nomes):
    """Anotação (comentário) da célula de valor ao lado do rótulo ou do próprio rótulo."""
    for nome in nomes:
        pos = rotulos.get(chave(nome))
        if pos:
            return anotacao(ws.cell(pos[0], pos[1] + 1)) or anotacao(ws.cell(pos[0], pos[1]))
    return ""


def valor_abaixo(ws, rotulos, *nomes):
    for nome in nomes:
        pos = rotulos.get(chave(nome))
        if pos:
            return limpar(ws.cell(pos[0] + 1, pos[1]).value)
    return ""


def ler_status_projeto(ws):
    """
    Lê o quadro 'Status do Projeto' (com ou sem ':' no rótulo).
    Aceita o texto numa única célula com quebras de linha ou distribuído em várias linhas abaixo do rótulo.
    """
    alvo = chave("Status do Projeto")
    posicao = None
    for r in range(1, 80):
        for c in range(1, 10):
            v = ws.cell(r, c).value
            if isinstance(v, str) and chave(v.split("\n")[0]).startswith(alvo):
                posicao = (r, c)
                break
        if posicao:
            break
    if not posicao:
        return ""
    r0, c0 = posicao
    linhas = []
    # Texto que esteja na mesma célula do rótulo, após a primeira linha
    resto = str(ws.cell(r0, c0).value).split("\n", 1)
    if len(resto) > 1 and resto[1].strip():
        linhas.append(resto[1].strip())
    vazias = 0
    for r in range(r0 + 1, min(ws.max_row, r0 + 60) + 1):
        valores = [texto_celula(ws.cell(r, c).value) for c in range(c0, c0 + 7)]
        valores = [v for v in valores if v]
        if not valores:
            vazias += 1
            if vazias >= 5:
                break
            continue
        vazias = 0
        linhas.append(" ".join(valores))
    return "\n".join(linhas).strip()


def ano_projeto(valor):
    """Ano do projeto (One_Page G4): aceita 2026, 2026.0, "2026" ou uma data."""
    if valor is None or valor == "":
        return ""
    if hasattr(valor, "year"):
        return str(valor.year)
    m = re.search(r"(19|20)\d{2}", str(valor))
    return m.group(0) if m else str(valor).strip()


def ler_one_page(ws):
    rot = mapa_rotulos(ws)
    dados = {
        "projeto": valor_ao_lado(ws, rot, "Projeto:"),
        "area": valor_ao_lado(ws, rot, "Área:"),
        "pontoFocal": valor_ao_lado(ws, rot, "Ponto Focal:"),
        "inicio": data_iso(valor_ao_lado(ws, rot, "Início:")),
        "termino": data_iso(valor_ao_lado(ws, rot, "Término:")),
        "inicioAnotacao": anotacao_ao_lado(ws, rot, "Início:"),
        "terminoAnotacao": anotacao_ao_lado(ws, rot, "Término:"),
        "inicioCaptura": data_iso(valor_ao_lado(ws, rot, "Início Capt.:", "Início Captura:")),
        "iniciativa": valor_ao_lado(ws, rot, "Iniciativa:"),
        "pmo": valor_ao_lado(ws, rot, "Focal Acompanhamento:", "Focal Acomp.:", "Focal Acomp:", "PMO:"),
        "risco": valor_ao_lado(ws, rot, "Risco:"),
        "status": valor_ao_lado(ws, rot, "Status:"),
        "prioridade": valor_ao_lado(ws, rot, "Prioridade:"),
        "tipoAgenda": valor_ao_lado(ws, rot, "Tipo de Agenda:"),
        "anoProjeto": ano_projeto(ws["G4"].value) or ano_projeto(valor_ao_lado(ws, rot, "Ano:", "Ano do Projeto:", "Ano Projeto:")),
        "ganhoProjeto": valor_ao_lado(ws, rot, "Ganho Projeto:"),
        "escopo": valor_abaixo(ws, rot, "Escopo:"),
        "entregaveisLista": ler_entregaveis(ws, rot),
        "statusProjeto": ler_status_projeto(ws),
        "saving": {
            "opex12M": numero(valor_ao_lado(ws, rot, "S. Opex 12M:")),
            "capex12M": numero(valor_ao_lado(ws, rot, "S. Capex 12M:")),
            "total12M": numero(valor_ao_lado(ws, rot, "Saving T. 12M:")),
            "opex2026": numero(valor_ao_lado(ws, rot, "S. Opex 2026:")),
            "capex2026": numero(valor_ao_lado(ws, rot, "S. Capex 2026:")),
            "total2026": numero(valor_ao_lado(ws, rot, "Saving T. 2026:")),
        },
    }
    # Macro atividades: tabela que começa no cabeçalho "MACRO ATIVIDADES:"
    macro = []
    cabecalho = None
    for r in range(1, 15):
        for c in range(1, 20):
            if chave(ws.cell(r, c).value or "") == chave("MACRO ATIVIDADES:"):
                cabecalho = (r, c)
                break
        if cabecalho:
            break
    if cabecalho:
        r0, cAtv = cabecalho
        cNum = cAtv - 1
        r = r0 + 1
        while r < r0 + 60:
            num = limpar(ws.cell(r, cNum).value)
            atividade = limpar(ws.cell(r, cAtv).value)
            if num == "" and atividade == "":
                break
            macro.append({
                "numero": texto_celula(num),
                "atividade": texto_celula(atividade),
                "responsavel": texto_celula(ws.cell(r, cAtv + 1).value),
                "status": inteiro_ou_texto(ws.cell(r, cAtv + 2).value),
                "inicio": data_iso(ws.cell(r, cAtv + 4).value),
                "fim": data_iso(ws.cell(r, cAtv + 5).value),
                "anotacao": anotacao_linha(ws, r, cNum),
            })
            r += 1
    dados["macroAtividades"] = macro
    return dados


def ler_cronograma(ws):
    itens = []
    inicio = None
    for r in range(1, 15):
        if chave(ws.cell(r, 2).value or "") == chave("N°"):
            inicio = r + 1
            break
    if not inicio:
        return itens
    vazias = 0
    for r in range(inicio, ws.max_row + 1):
        num = limpar(ws.cell(r, 2).value)
        atividade = limpar(ws.cell(r, 3).value)
        if num == "" and atividade == "":
            vazias += 1
            if vazias >= 3:
                break
            continue
        vazias = 0
        num = inteiro_ou_texto(num)
        atividade = texto_celula(atividade)
        # tópico principal: remove número repetido no início do nome (ex.: "1. Contrato" -> "Contrato")
        atividade = re.sub(r"^\s*\d+(?:\.\d+)*\s*[.)\-–]\s*", "", atividade) or atividade
        itens.append({
            "numero": num if isinstance(num, int) else texto_celula(num),
            "atividade": atividade,
            "responsavel": texto_celula(ws.cell(r, 4).value),
            "status": inteiro_ou_texto(ws.cell(r, 5).value),
            "inicio": data_iso(ws.cell(r, 7).value),
            "fim": data_iso(ws.cell(r, 8).value),
            "anotacao": anotacao_linha(ws, r, 1),
        })
    return itens


def ler_anotacoes(ws):
    historico = []
    for r in range(4, ws.max_row + 1):
        data = ws.cell(r, 2).value
        acoes = limpar(ws.cell(r, 3).value)
        detalhe = limpar(ws.cell(r, 4).value)
        if data is None and detalhe == "":
            continue
        historico.append({
            "data": data_iso(data),
            "acoes": texto_celula(acoes) or "-",
            "detalhe": texto_celula(detalhe),
        })
    return historico


def ler_financeiro(ws, project_id):
    linhas = []
    for r in range(4, ws.max_row + 1):
        valores = [ws.cell(r, c).value for c in range(2, 12)]
        if not any(v not in (None, "") for v in valores):
            continue
        _, iniciativa, gerencia, projeto, situacao, icg, tipo, ano, mes, resultado = valores
        if limpar(icg) == "":
            continue
        linhas.append({
            "id": project_id,
            "iniciativa": texto_celula(iniciativa),
            "gerencia": texto_celula(gerencia),
            "projeto": texto_celula(projeto),
            "situacao": texto_celula(situacao),
            "icg": texto_celula(icg),
            "tipoDespesa": texto_celula(tipo),
            "ano": int(numero(ano)) if numero(ano) else "",
            "mes": texto_celula(mes),
            "resultado": numero(resultado),
        })
    return linhas


def ler_fca(ws):
    """
    Aba "FCA" do Excel do projeto (mesmo arquivo das atualizações de status).
    Cabeçalho em qualquer linha com as colunas: Data | Justificativa | Plano de ação | Observação
    (Data é opcional). Vale a ÚLTIMA linha preenchida, ou seja, a atualização mais recente.
    """
    cabecalho, colunas = None, {}
    for r in range(1, min(ws.max_row, 30) + 1):
        for c in range(1, min(ws.max_column, 20) + 1):
            k = chave(ws.cell(r, c).value or "")
            if k.startswith("justificativa"):
                colunas["justificativa"] = c
            elif k.startswith("planodeacao") or k.startswith("planoacao"):
                colunas["planoAcao"] = c
            elif k.startswith("observ"):
                colunas["observacao"] = c
            elif k == "data":
                colunas["data"] = c
        if "justificativa" in colunas:
            cabecalho = r
            break
        colunas = {}
    if not cabecalho:
        return {}
    ultimo = {}
    for r in range(cabecalho + 1, ws.max_row + 1):
        linha = {k: texto_celula(ws.cell(r, c).value) for k, c in colunas.items()}
        if any(linha.get(k) for k in ("justificativa", "planoAcao", "observacao")):
            ultimo = linha
    return {
        "data": data_iso(ultimo.get("data", "")) if ultimo.get("data") else "",
        "justificativa": ultimo.get("justificativa", ""),
        "planoAcao": ultimo.get("planoAcao", ""),
        "observacao": ultimo.get("observacao", ""),
    }


def separar_marca(nome):
    """'Projeto X (DGP)' -> ('Projeto X', 'DGP'). A marca (DGP)/(ICG) não aparece no nome do projeto."""
    texto = str(nome or "")
    m = re.search(r"\(\s*(DGP|ICG)\s*\)", texto, re.I)
    if not m:
        return texto.strip(), ""
    limpo = re.sub(r"\s*\(\s*(?:DGP|ICG)\s*\)\s*", " ", texto, flags=re.I)
    return re.sub(r"\s{2,}", " ", limpo).strip(" -–"), m.group(1).upper()


def aba(wb, *nomes):
    alvo = {chave(n) for n in nomes}
    for ws in wb.worksheets:
        if chave(ws.title) in alvo:
            return ws
    return None


def situacao_de(status, risco):
    """Situação usada na rosca 'Projetos por status'."""
    status = str(status).upper().strip()
    risco = chave(risco)
    if status == "L5":
        return "Concluído"
    if risco == "alto":
        return "Em risco"
    if risco == "medio":
        return "Atenção"
    if status in ("L0", "L1", "L2"):
        return "Planejado"
    return "Em execução"


def entregaveis_de(texto):
    itens = []
    for linha in str(texto or "").split("\n"):
        linha = re.sub(r"^\s*\d+\s*[.)-]\s*", "", linha).strip().rstrip(";").strip()
        if linha:
            itens.append(linha)
    return itens


def processar(caminho):
    arquivo = os.path.basename(caminho)
    project_id = normalizar_id(arquivo)
    wb = openpyxl.load_workbook(caminho, data_only=True, read_only=False)
    ws_one = aba(wb, "One_Page", "One Page")
    if ws_one is None:
        raise ValueError("aba One_Page não encontrada")
    one = ler_one_page(ws_one)
    ws_cron = aba(wb, "Cronograma")
    ws_anot = aba(wb, "Anotações", "Anotacoes")
    ws_fin = aba(wb, "Base_Financ.", "Base_Financ", "Base Financ")
    ws_fca = aba(wb, "FCA")
    saving = one["saving"]
    tipos = [t for t, v in (("Opex", saving["opex12M"]), ("Capex", saving["capex12M"])) if v]
    nome_projeto, marca_dgp_icg = separar_marca(one["projeto"] or re.sub(r"^LOG-[\d.]+\s*-\s*", "", os.path.splitext(arquivo)[0]))
    projeto = {
        "id": project_id,
        "projeto": nome_projeto,
        "marcaDgpIcg": marca_dgp_icg,
        "area": one["area"],
        "pontoFocal": one["pontoFocal"],
        "inicio": one["inicio"],
        "termino": one["termino"],
        "inicioAnotacao": one["inicioAnotacao"],
        "terminoAnotacao": one["terminoAnotacao"],
        "inicioCaptura": one["inicioCaptura"],
        "iniciativa": one["iniciativa"],
        "pmo": one["pmo"],
        "risco": one["risco"],
        "status": one["status"],
        "situacao": situacao_de(one["status"], one["risco"]),
        "prioridade": one["prioridade"],
        "tipoAgenda": one["tipoAgenda"],
        "anoProjeto": one["anoProjeto"],
        "ganhoProjeto": one["ganhoProjeto"],
        "tipos": tipos,
        "escopo": one["escopo"],
        "entregaveis": one["entregaveisLista"],
        "saving": saving,
        "macroAtividades": one["macroAtividades"],
        "cronogramaDetalhado": ler_cronograma(ws_cron) if ws_cron is not None else [],
        "historico": ler_anotacoes(ws_anot) if ws_anot is not None else [],
        "statusProjeto": one["statusProjeto"],
        "financeiro": ler_financeiro(ws_fin, project_id) if ws_fin is not None else [],
        "fca": ler_fca(ws_fca) if ws_fca is not None else {},
        "fonte": {
            "arquivo": arquivo,
            "url": urllib.parse.quote(URL_PASTA_SHAREPOINT + arquivo, safe=":/") + "?web=1",
            "extraidoEm": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
            # data da última gravação do Excel no PC (mostra se o OneDrive trouxe a versão nova)
            "excelModificadoEm": dt.datetime.fromtimestamp(os.path.getmtime(caminho)).astimezone().isoformat(timespec="seconds"),
        },
    }
    wb.close()
    return projeto


# ---------------------------------------------------------------------------
# Execução
# ---------------------------------------------------------------------------
def localizar_pasta_excel():
    if PASTA_EXCEL and os.path.isdir(PASTA_EXCEL):
        return PASTA_EXCEL
    raiz = os.path.expanduser("~")
    alvo = chave(NOME_PASTA_EXCEL)
    for pasta, subpastas, _ in os.walk(raiz):
        profundidade = pasta[len(raiz):].count(os.sep)
        if profundidade > 7:
            subpastas[:] = []
            continue
        subpastas[:] = [s for s in subpastas if not s.startswith(".") and s not in ("AppData", "node_modules")]
        if chave(os.path.basename(pasta)) == alvo:
            return pasta
    return ""


def main():
    pasta = localizar_pasta_excel()
    if not pasta:
        print("ERRO: pasta dos Excel não encontrada.")
        print(f'Sincronize a pasta "{NOME_PASTA_EXCEL}" no OneDrive ou preencha PASTA_EXCEL no início do gerar_jsons.py.')
        return 1
    print(f"Pasta dos projetos: {pasta}")
    os.makedirs(PASTA_JSON, exist_ok=True)

    arquivos = sorted(
        f for f in glob.glob(os.path.join(pasta, "LOG-*.xlsx"))
        if not os.path.basename(f).startswith("~$")
    )
    projetos, erros, ignorados = [], [], []
    vistos = {}
    for caminho in arquivos:
        nome = os.path.basename(caminho)
        pid = normalizar_id(nome)
        if not pid or pid.split(".")[0] in IGNORAR_IDS:
            ignorados.append(nome)
            continue
        if pid in vistos:
            erros.append(f"{nome}: ID duplicado com {vistos[pid]}")
            continue
        try:
            projeto = processar(caminho)
            projetos.append(projeto)
            vistos[pid] = nome
            reprog = [etapa for etapa in projeto["macroAtividades"] + projeto["cronogramaDetalhado"] if etapa.get("anotacao")]
            if not projeto.get("anoProjeto"):
                print(f"  AVISO {pid}: ano do projeto (One_Page G4) vazio ou sem valor calculado - abra o Excel, confira a G4 e salve.")
            print(f"  OK  {pid}  {projeto['projeto']}  [{len(projeto['entregaveis'])} entregável(is)]  [Excel salvo em {projeto['fonte']['excelModificadoEm'][:16].replace('T', ' ')}]" + (f"  [{len(reprog)} etapa(s) reprogramada(s)]" if reprog else ""))
            for etapa in reprog:
                print(f"        - {etapa.get('numero')} {etapa.get('atividade')}: {etapa['anotacao']}")
        except Exception as erro:  # segue com os demais projetos
            erros.append(f"{nome}: {erro}")
            print(f"  ERRO {nome}: {erro}")

    if not projetos:
        print("Nenhum projeto processado. Nada foi alterado na pasta json.")
        return 1

    projetos.sort(key=lambda p: ordem_id(p["id"]))
    nomes_json = [f"{p['id']}.json" for p in projetos]
    agora = dt.datetime.now().astimezone().isoformat(timespec="seconds")

    # Horário de atualização só muda quando o CONTEÚDO do projeto mudou.
    # Se o Excel não mudou, mantém o horário anterior (assim o Git só vê mudança real).
    def sem_carimbo(p):
        copia = json.loads(json.dumps(p, ensure_ascii=False, default=str))
        copia.get("fonte", {}).pop("extraidoEm", None)
        copia.get("fonte", {}).pop("excelModificadoEm", None)
        return copia
    alterados = []
    nomes_antes = {os.path.basename(a) for a in glob.glob(os.path.join(PASTA_JSON, "LOG-*.json"))}
    for projeto, nome in zip(projetos, nomes_json):
        anterior = None
        try:
            with open(os.path.join(PASTA_JSON, nome), encoding="utf-8") as f:
                anterior = json.load(f)
        except Exception:
            anterior = None
        if anterior and sem_carimbo(anterior) == sem_carimbo(projeto):
            projeto["fonte"]["extraidoEm"] = anterior.get("fonte", {}).get("extraidoEm") or agora
            if anterior.get("fonte", {}).get("excelModificadoEm"):
                projeto["fonte"]["excelModificadoEm"] = anterior["fonte"]["excelModificadoEm"]
        else:
            projeto["fonte"]["extraidoEm"] = agora
            alterados.append(projeto["id"])
    lista_mudou = set(nomes_json) != nomes_antes
    dados_em = agora if lista_mudou else max([p["fonte"]["extraidoEm"] for p in projetos] or [agora])

    for projeto, nome in zip(projetos, nomes_json):
        with open(os.path.join(PASTA_JSON, nome), "w", encoding="utf-8") as f:
            json.dump(projeto, f, ensure_ascii=False, indent=2, default=lambda v: 
            v.strftime('%Y-%m-%d') if hasattr(v, 'strftime') else str(v))

    # Remove JSONs de projetos que não existem mais (ex.: antigos LOG-15.json)
    removidos = []
    for antigo in glob.glob(os.path.join(PASTA_JSON, "LOG-*.json")):
        if os.path.basename(antigo) not in nomes_json:
            os.remove(antigo)
            removidos.append(os.path.basename(antigo))

    indice = {"schemaVersion": "1.0", "geradoEm": dados_em, "totalProjetos": len(nomes_json), "arquivos": nomes_json}
    with open(os.path.join(PASTA_JSON, "projects.index.json"), "w", encoding="utf-8") as f:
        json.dump(indice, f, ensure_ascii=False, indent=2)
    with open(os.path.join(PASTA_JSON, "projects.index.js"), "w", encoding="utf-8") as f:
        f.write("window.PORTFOLIO_JSON_FILES = " + json.dumps(nomes_json, ensure_ascii=False) + ";\n")
    with open(os.path.join(PASTA_JSON, "portfolio.json"), "w", encoding="utf-8") as f:
        json.dump(projetos, f, ensure_ascii=False, default=lambda v: v.strftime('%Y-%m-%d') if hasattr(v, 'strftime') else str(v))
    with open(os.path.join(PASTA_JSON, "projects.data.js"), "w", encoding="utf-8") as f:
        f.write("window.PORTFOLIO_DATA = " + json.dumps(projetos, ensure_ascii=False, default=lambda v: v.strftime('%Y-%m-%d') if hasattr(v, 'strftime') else str(v)) + ";\n")

    with open(os.path.join(BASE_DIR, "MANIFESTO.txt"), "w", encoding="utf-8") as f:
        f.write("DASHBOARD PORTFÓLIO LOGÍSTICA — MANIFESTO\n\n")
        f.write(f"Projetos JSON: {len(nomes_json)}\nDados atualizados em: {dados_em}\n\nProjetos:\n")
        f.writelines(f"- {n}\n" for n in nomes_json)
        if erros:
            f.write("\nArquivos com erro (não publicados):\n")
            f.writelines(f"- {e}\n" for e in erros)

    print("")
    print(f"Projetos gerados: {len(projetos)}")
    print(f"Projetos com dados alterados nesta rodada: {len(alterados)}" + (f" ({', '.join(alterados)})" if alterados else " (nenhum Excel mudou)"))
    print(f"Última atualização real dos dados: {dados_em}")
    if ignorados:
        print(f"Ignorados (modelos): {', '.join(ignorados)}")
    if removidos:
        print(f"JSONs antigos removidos: {', '.join(removidos)}")
    if erros:
        print(f"ATENÇÃO - {len(erros)} arquivo(s) com erro:")
        for e in erros:
            print(f"  - {e}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
