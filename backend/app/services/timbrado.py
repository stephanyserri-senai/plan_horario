"""Timbrado SENAI de todos os documentos baixados (PDF e Excel).

Base: o modelo "Timbrado - SENAI.dotx" da instituição — cabeçalho com o logo SENAI (Serviço Nacional de Aprendizagem Industrial)
à esquerda e as faixas laranja/azul no canto superior direito; rodapé FINDES (nome, endereço, telefone e site) em laranja, com
a faixa laranja na base da página. As imagens recortadas do modelo ficam em app/assets; o rodapé é redesenhado em texto (nítido
em qualquer tamanho e em página deitada).
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

ASSETS = Path(__file__).resolve().parent.parent / "assets"
LOGO = ASSETS / "timbrado_logo_senai.png"      # 756 × 139 px
FAIXAS = ASSETS / "timbrado_faixas.png"        # 1143 × 76 px (canto superior direito do modelo)
LARANJA = "#FE3005"
AZUL_SENAI = "#0035EF"
CINZA = "#384647"
RODAPE = [("FINDES", "Federação das Indústrias do Espírito Santo"),
          ("Av. Nossa Sra. da Penha, 2053 - Santa Lucia,", "Vitória - ES, 29056-913"),
          ("Tel: 0800 102 0880", "www.findes.com.br")]
RODAPE_LINHA = "FINDES · Federação das Indústrias do Espírito Santo · Av. Nossa Sra. da Penha, 2053 - Santa Lucia, Vitória - ES · 0800 102 0880 · www.findes.com.br"

# alturas reservadas na página do PDF (pontos)
PDF_TOPO = 80
PDF_BASE = 58


@lru_cache(maxsize=None)
def _proporcao(caminho: str) -> float:
    from PIL import Image
    with Image.open(caminho) as im:
        return im.size[1] / im.size[0]


def desenhar_pdf(c, larg: float, alt: float, titulo: str, pagina: int, gerado: str):
    """Cabeçalho e rodapé do timbrado numa página do reportlab (chamado em onPage)."""
    from reportlab.lib import colors
    c.saveState()
    # faixas laranja/azul no canto superior direito, na escala do modelo (página inteira = 2504 px)
    esc = larg / 2504
    fw = 1143 * esc
    c.drawImage(str(FAIXAS), larg - fw, alt - fw * _proporcao(str(FAIXAS)), fw, fw * _proporcao(str(FAIXAS)), mask="auto")
    # logo SENAI
    lw = 150
    lh = lw * _proporcao(str(LOGO))
    c.drawImage(str(LOGO), 24, alt - 14 - lh, lw, lh, mask="auto")
    # título do documento
    c.setFillColor(colors.HexColor(AZUL_SENAI))
    c.setFont("Helvetica-Bold", 12.5)
    c.drawString(24, alt - PDF_TOPO + 12, titulo[:130])
    # rodapé FINDES
    laranja = colors.HexColor(LARANJA)
    c.setStrokeColor(colors.HexColor("#FFD6CC"))
    c.setLineWidth(0.6)
    c.line(24, 44, larg - 24, 44)
    c.setFillColor(laranja)
    c.setFont("Helvetica", 7.2)
    xs = [24, larg * 0.40, larg - 24]
    for k, (l1, l2) in enumerate(RODAPE):
        desenha = c.drawRightString if k == 2 else c.drawString
        desenha(xs[k], 34, l1)
        desenha(xs[k], 25, l2)
    c.rect(0, 0, larg, 12, stroke=0, fill=1)
    c.setFillColor(colors.white)
    c.setFont("Helvetica", 6.8)
    c.drawString(24, 3.6, f"Gerado em {gerado} · Planejamento Acadêmico")
    c.drawRightString(larg - 24, 3.6, f"Página {pagina}")
    c.restoreState()


def logo_excel(ws, altura_pt: float = 30):
    """Logo SENAI na célula A1 da aba (linha 1 reservada para ele)."""
    from openpyxl.drawing.image import Image as XLImage
    img = XLImage(str(LOGO))
    alt_px = altura_pt * 96 / 72
    img.height = alt_px
    img.width = alt_px / _proporcao(str(LOGO))
    ws.add_image(img, "A1")
    ws.row_dimensions[1].height = altura_pt + 6


def rodape_excel(ws):
    """Rodapé de impressão no padrão do timbrado: FINDES em laranja e a página."""
    cor = LARANJA.lstrip("#")
    ws.oddFooter.left.text = "FINDES · Federação das Indústrias do Espírito Santo"
    ws.oddFooter.left.color = cor
    ws.oddFooter.left.size = 7
    ws.oddFooter.center.text = "Página &P de &N"
    ws.oddFooter.center.size = 7
    ws.oddFooter.right.text = "Av. Nossa Sra. da Penha, 2053 - Vitória-ES · 0800 102 0880 · www.findes.com.br"
    ws.oddFooter.right.color = cor
    ws.oddFooter.right.size = 7
    ws.oddHeader.left.text = "SENAI · Serviço Nacional de Aprendizagem Industrial"
    ws.oddHeader.left.color = AZUL_SENAI.lstrip("#")
    ws.oddHeader.left.size = 8
