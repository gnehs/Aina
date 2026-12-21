"""Second fixture written by openpyxl with features Excel itself emits but the ExcelJS fixture lacks:
theme colours with tint, conditional formatting, an image-free chart-free sheet with a shared-style table,
and a 民國 date typed as text.

Usage: uvx --with openpyxl python -I tools/make_excel_like.py fixtures/excel-like.xlsx
"""
import sys

from openpyxl import Workbook
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Color, Font, PatternFill
from openpyxl.comments import Comment

wb = Workbook()
ws = wb.active
ws.title = "主題色"
ws["A1"] = "accent1 底"
ws["A1"].fill = PatternFill("solid", fgColor=Color(theme=4))
ws["A2"] = "accent2 淡 40%"
ws["A2"].fill = PatternFill("solid", fgColor=Color(theme=5, tint=0.3999755851924192))
ws["A3"] = "dk1 字 + accent6 底"
ws["A3"].font = Font(color=Color(theme=1))
ws["A3"].fill = PatternFill("solid", fgColor=Color(theme=9, tint=-0.249977111117893))
ws["A4"] = "indexed 紅"
ws["A4"].fill = PatternFill("solid", fgColor=Color(indexed=10))
ws["B1"] = "116/01/08"
ws["B2"] = 5
ws["B3"] = 50
ws["B1"].comment = Comment("民國年日期，當文字", "test")
ws.conditional_formatting.add("B2:B3", CellIsRule(operator="greaterThan", formula=["10"], fill=PatternFill("solid", fgColor="FFFF0000")))
wb.save(sys.argv[1])
