"""Dump the features this experiment cares about, read by openpyxl, a reader independent of ExcelJS.

Usage: uvx --with openpyxl python -I tools/inspect_xlsx.py <file.xlsx>
"""
import datetime
import json
import sys

import openpyxl


def color(c):
    if c is None or c.type != "rgb" or c.rgb in (None, "00000000"):
        return None
    return c.rgb


def scalar(v):
    if isinstance(v, (datetime.datetime, datetime.date)):
        return "date:" + v.isoformat()
    if hasattr(v, "text"):
        return str(v.text)
    if v is not None and not isinstance(v, (str, int, float, bool)):
        return str(v)
    return v


def dump(path, data_only):
    wb = openpyxl.load_workbook(path, data_only=data_only, rich_text=not data_only)
    out = {}
    for ws in wb.worksheets:
        cells = {}
        for row in ws.iter_rows():
            for c in row:
                if c.value is None and not c.has_style:
                    continue
                info = {"v": scalar(c.value), "t": c.data_type}
                if c.number_format != "General":
                    info["numFmt"] = c.number_format
                if c.fill is not None and c.fill.fill_type == "solid":
                    info["bg"] = color(c.fill.fgColor)
                if c.font is not None:
                    if color(c.font.color):
                        info["fg"] = color(c.font.color)
                    if c.font.b:
                        info["bold"] = True
                a = c.alignment
                if a is not None:
                    if a.horizontal:
                        info["h"] = a.horizontal
                    if a.vertical:
                        info["vAlign"] = a.vertical
                    if a.wrap_text:
                        info["wrap"] = True
                b = c.border
                if b is not None and any(getattr(b, s).style for s in ("left", "right", "top", "bottom")):
                    info["border"] = "".join(s[0] for s in ("left", "right", "top", "bottom") if getattr(b, s).style)
                if c.comment is not None:
                    info["note"] = c.comment.text
                if c.hyperlink is not None:
                    info["link"] = c.hyperlink.target
                if type(c.value).__name__ == "CellRichText":
                    info["richRuns"] = len(c.value)
                if info == {"v": None, "t": "n"}:
                    continue
                cells[c.coordinate] = info
        dv = []
        for d in ws.data_validations.dataValidation:
            dv.append({"type": d.type, "formula1": d.formula1, "sqref": str(d.sqref)})
        out[ws.title] = {
            "merges": sorted(str(r) for r in ws.merged_cells.ranges),
            "freeze": ws.freeze_panes,
            "colWidths": {k: round(v.width, 2) for k, v in ws.column_dimensions.items() if v.width},
            "rowHeights": {k: v.height for k, v in ws.row_dimensions.items() if v.height},
            "dataValidations": sorted(dv, key=lambda d: d["sqref"]),
            "cells": cells,
        }
    return out


path = sys.argv[1]
print(json.dumps({"formulas": dump(path, False), "cached": {s: {k: v["v"] for k, v in d["cells"].items()} for s, d in dump(path, True).items()}}, ensure_ascii=False, indent=1, sort_keys=True))
