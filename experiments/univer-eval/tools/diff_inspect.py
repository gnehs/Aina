"""Compare two inspect_xlsx.py dumps feature by feature.

Usage: python3 -I tools/diff_inspect.py original.json roundtrip.json
"""
import json
import sys

a = json.load(open(sys.argv[1]))
b = json.load(open(sys.argv[2]))
FEATURES = ["v", "t", "numFmt", "bg", "fg", "bold", "h", "vAlign", "wrap", "border", "note", "link", "richRuns"]
report = {}
for sheet, sa in a["formulas"].items():
    sb = b["formulas"].get(sheet)
    if sb is None:
        report[sheet] = "SHEET MISSING"
        continue
    r = {}
    for key in ["merges", "freeze", "dataValidations"]:
        r[key] = "kept" if sa[key] == sb[key] else {"before": sa[key], "after": sb[key]}
    for key in ["colWidths", "rowHeights"]:
        diffs = {k: (v, sb[key].get(k)) for k, v in sa[key].items() if abs(v - (sb[key].get(k) or 0)) > 0.01}
        r[key] = "kept" if not diffs else {"changed": diffs}
    for f in FEATURES:
        total = 0
        lost = []
        for addr, ca in sa["cells"].items():
            if f not in ca:
                continue
            total += 1
            cb = sb["cells"].get(addr, {})
            if cb.get(f) != ca[f]:
                lost.append({addr: [ca[f], cb.get(f)]})
        extra = [addr for addr, cb in sb["cells"].items() if f in cb and f not in sa["cells"].get(addr, {})]
        if total or extra:
            r["cell." + f] = {"total": total, "kept": total - len(lost), "lost": lost[:5], "added": extra[:5]}
    ca_cached, cb_cached = a["cached"][sheet], b["cached"].get(sheet, {})
    bad = {k: [v, cb_cached.get(k)] for k, v in ca_cached.items() if v != cb_cached.get(k)}
    r["cachedValues"] = "kept" if not bad else bad
    report[sheet] = r
print(json.dumps(report, ensure_ascii=False, indent=1))
