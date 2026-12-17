"""Read the Southbird SMB3 disassembly as text (no assembler): RAM labels, constants, and .byte tables.
Tables are located in the ROM by matching their bytes inside their own PRG bank."""
import re, os, sys
DIS = os.environ.get("SMB3_DIS") or sys.exit("Set SMB3_DIS to a clone of captainsouthbird/smb3")
ROM = open(os.environ.get("SMB3_ROM") or sys.exit("Set SMB3_ROM"), "rb").read()
PRG = lambda bank: ROM[0x10 + bank * 0x2000:0x10 + (bank + 1) * 0x2000]
CHR0 = 0x10 + 32 * 0x2000                     # 256 KB PRG, then 128 KB CHR (1 KB banks)
chr_tile = lambda bank1k, t: ROM[CHR0 + bank1k * 1024 + t * 16:CHR0 + bank1k * 1024 + t * 16 + 16]

def _num(s):
    s = s.strip()
    if s.startswith("$"): return int(s[1:], 16)
    if s.startswith("%"): return int(s[1:], 2)
    return int(s)

main = open(f"{DIS}/smb3.asm", encoding="latin-1").read().splitlines()
CONST, RAM = {}, {}
def ev(expr, extra=None):
    e = expr.strip()
    e = re.sub(r"\bLOW\(([^)]*)\)", r"((\1)&255)", e); e = re.sub(r"\bHIGH\(([^)]*)\)", r"((\1)>>8)", e)
    e = re.sub(r"\$([0-9A-Fa-f]+)", lambda m: str(int(m.group(1), 16)), e)
    e = re.sub(r"%([01]+)", lambda m: str(int(m.group(1), 2)), e)
    e = e.replace("~", "~")
    names = {**CONST, **RAM, **(extra or {})}
    e = re.sub(r"[A-Za-z_][A-Za-z0-9_]*", lambda m: str(names[m.group(0)]) if m.group(0) in names else m.group(0), e)
    return eval(e, {"__builtins__": {}}) & 0xFF if extra is not None else eval(e, {"__builtins__": {}})
# constants: NAME = value (resolve in order; retry for forward refs)
pending = []
for ln in main:
    m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^;]+)", ln)
    if m: pending.append((m.group(1), m.group(2)))
for _ in range(4):
    left = []
    for n, v in pending:
        try: CONST[n] = ev(v)
        except Exception: left.append((n, v))
    pending = left
# RAM: walk .org / .ds in the variable section (labels alone alias the current address; bare .ds lines skip)
addr = None
for ln in main:
    s = ln.split(";")[0]
    if re.match(r"^\s*\.(bank|code)\b", s): addr = None; continue
    m = re.match(r"^\s*\.org\s+(\S+)", s)
    if m:
        try: addr = ev(m.group(1))
        except Exception: addr = None
        continue
    if addr is None: continue
    m = re.match(r"^\s*(?:([A-Za-z_][A-Za-z0-9_]*):)?\s*(?:\.ds\s+(\S+))?\s*$", s)
    if not m or not (m.group(1) or m.group(2)): continue
    if m.group(1): RAM.setdefault(m.group(1), addr)
    if m.group(2): addr += ev(m.group(2))

def bank_src(n): return open(f"{DIS}/PRG/prg{n:03d}.asm", encoding="latin-1").read().splitlines()
def table(bank, label, count=None):
    """Bytes of the .byte run(s) after `label:` until the next label or code (count limits)."""
    src = bank_src(bank); out = []; started = False
    for ln in src:
        s = ln.split(";")[0].rstrip()
        if not started:
            if re.match(rf"^{re.escape(label)}:?(\s|$)", s): started = True; s = s[len(label):].lstrip(":")
            else: continue
        elif re.match(r"^[A-Za-z_][A-Za-z0-9_]*:?(\s|$)", s) and out: break
        m = re.search(r"\.byte\s+(.*)", s)
        if m:
            for part in m.group(1).split(","):
                if part.strip(): out.append(ev(part, {}))
        elif s.strip() and out: break
        if count and len(out) >= count: return out[:count]
    return out
def find(bank, data, cpu_base=None):
    """CPU address of `data` inside PRG bank `bank` (8 KB, 1 match expected)."""
    b = PRG(bank); i = b.find(bytes(data)); assert i >= 0, f"not found in bank {bank}"
    assert b.find(bytes(data), i + 1) < 0 or len(data) > 24, f"ambiguous in bank {bank}"
    return i
