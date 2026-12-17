"""Object groups 00-04 (banks 1-5): attributes, pattern-bank requests and pattern sets per object ID."""
import re
from asm import bank_src, CONST, ev
NAMES = {}
for k, v in CONST.items():
    if k.startswith("OBJ_") and isinstance(v, int) and v < 0xB4: NAMES.setdefault(v, k[4:])
def group(g):
    src = bank_src(g + 1); lines = [l.split(";")[0].rstrip() for l in src]
    def block(label):
        i = next(n for n, l in enumerate(lines) if l.startswith(label))
        out = []
        for l in lines[i + 1:]:
            if re.match(r"^[A-Za-z_]", l) or (l.strip().startswith(".org") and out): break
            m = re.search(r"\.byte\s+(.*)", l)
            if m: out.append(m.group(1))
        return out
    attrs = [ev(x, {}) for x in block(f"ObjectGroup{g:02d}_Attributes:")][:36]
    pts = [ev(x, {}) for x in block(f"ObjectGroup{g:02d}_PatTableSel:")][:36]
    starts = []
    for row in block(f"ObjectGroup{g:02d}_PatternStarts:"):
        starts += re.findall(r"OG\d_POff\((\w+)\)", row)
    starts = starts[:36]
    # pattern sets: consecutive labels; a label with no bytes aliases the next one with bytes
    i = next(n for n, l in enumerate(lines) if l.startswith(f"ObjectGroup{g:02d}_PatternSets:"))
    sets, pend, order, cur = {}, [], [], None
    for l in lines[i + 1:]:
        m = re.match(r"^(\w+):\s*(.*)$", l)
        if m:
            name, rest = m.group(1), m.group(2)
            if not re.match(r"ObjP[0-9A-F]{2}$", name) and not name.startswith("ObjP"): break
            pend.append(name); l = rest
        m = re.search(r"\.byte\s+(.*)", l)
        if m:
            vals = [ev(x, {}) for x in m.group(1).split(",") if x.strip()]
            for p in pend: sets[p] = []; order.append(p)
            if pend: cur = pend; pend = []
            for p in cur: sets[p] += vals
    return attrs, pts, starts, sets
def all_objects():
    out = []
    for g in range(5):
        attrs, pts, starts, sets = group(g)
        for i in range(36):
            oid = g * 36 + i
            a = attrs[i] if i < len(attrs) else 0
            out.append({"id": oid, "name": NAMES.get(oid), "pal": a & 3, "attr": a,
                        "pts": pts[i] if i < len(pts) else 0, "tiles": sets.get(starts[i], []) if i < len(starts) else []})
    return out
