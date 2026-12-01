#!/usr/bin/env python3
"""Genera Documentos/Reglamento-XUACHA-RACE-2027.pdf a partir de tools/reglamento-imprimible.html.

Uso (desde la raíz del repositorio):
    python3 tools/generar_paginas.py      # actualiza reglamento.html y la versión imprimible
    python3 tools/pdf_reglamento.py       # exporta el PDF
Requiere: pip install playwright && playwright install chromium
"""
import pathlib

from playwright.sync_api import sync_playwright

RAIZ = pathlib.Path(__file__).resolve().parent.parent
FUENTE = RAIZ / 'tools' / 'reglamento-imprimible.html'
DESTINO = RAIZ / 'Documentos' / 'Reglamento-XUACHA-RACE-2027.pdf'
PIE = ('<div style="width:100%;margin:0 18mm;font:7.5px Arial,sans-serif;color:#6b6a63;display:flex;justify-content:space-between">'
       '<span>Reglamento XUACHA RACE 2027 · www.xuacharace.com/reglamento.html</span>'
       '<span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>')

with sync_playwright() as pw:
    navegador = pw.chromium.launch()
    pagina = navegador.new_page()
    pagina.goto(FUENTE.as_uri(), wait_until='networkidle')
    pagina.evaluate('document.fonts.ready')
    pagina.pdf(path=str(DESTINO), format='Letter', print_background=True, display_header_footer=True,
               header_template='<span></span>', footer_template=PIE,
               margin={'top': '20mm', 'bottom': '18mm', 'left': '18mm', 'right': '18mm'})
    navegador.close()
print(DESTINO.relative_to(RAIZ))
