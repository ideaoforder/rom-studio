"""Run an N64 ROM in dev/n64harness (libmupen64plus, scripted input, RAM watched every frame).
Needs: cc, libmupen64plus-dev, mupen64plus-rsp-hle, mupen64plus-video-rice, xvfb-run.
    rows = run(rom_bytes, ["2000 2040 80 0 0", "poke 2200 u16 0x8033B21E 0x00FF"], 2600, ["f32:0x8033B1B0"])
    -> [[frame, value, ...], ...]   (script lines: see harness.c; with shots_to, "shot FRAME" PNGs are copied there)"""
import os, shutil, subprocess, tempfile, time
HERE = os.path.dirname(os.path.abspath(__file__))
LIB = next((d for d in ("/usr/lib/x86_64-linux-gnu", "/usr/lib/aarch64-linux-gnu", "/usr/lib") if os.path.exists(f"{d}/libmupen64plus.so.2")), None)
_bin = None

def available():
    return bool(LIB and shutil.which("cc") and shutil.which("xvfb-run") and os.path.exists(f"{LIB}/mupen64plus/mupen64plus-video-rice.so")
                and os.path.exists("/usr/include/mupen64plus/m64p_frontend.h"))

def harness():
    global _bin
    if not _bin:
        _bin = os.path.join(tempfile.mkdtemp(prefix="n64h"), "harness")
        subprocess.run(["cc", "-O2", "-rdynamic", "-o", _bin, f"{HERE}/harness.c", "-ldl"], check=True, capture_output=True)
    return _bin

def run(rom, script, frames, watch, timeout=600, tries=2, shots_to=None):
    """Retries once when nothing comes back: two `xvfb-run -a` starting at the same moment can pick the same display."""
    for t in range(tries):
        rows = _run(rom, script, frames, watch, timeout, shots_to)
        if rows: return rows
        time.sleep(1 + t)
    return rows

def _run(rom, script, frames, watch, timeout, shots_to=None):
    d = tempfile.mkdtemp(prefix="n64run"); home = os.path.join(d, "home"); os.makedirs(home)
    open(f"{d}/rom.z64", "wb").write(rom); open(f"{d}/script.txt", "w").write("\n".join(script) + "\n")
    out = subprocess.run(["xvfb-run", "-a", "-s", "-screen 0 640x480x24", harness(), f"{LIB}/libmupen64plus.so.2", f"{LIB}/mupen64plus/mupen64plus-rsp-hle.so",
                          f"{LIB}/mupen64plus/mupen64plus-video-rice.so", f"{d}/rom.z64", f"{d}/script.txt", str(frames), *watch],
                         capture_output=True, text=True, timeout=timeout, env={**os.environ, "HOME": home}).stdout
    if shots_to:  # "shot FRAME" lines: the core writes PNGs under $HOME; copy them out in frame order
        os.makedirs(shots_to, exist_ok=True)
        found = sorted(os.path.join(r, f) for r, _, fs in os.walk(home) for f in fs if f.endswith(".png"))
        for i, f in enumerate(found): shutil.copy(f, os.path.join(shots_to, f"shot{i:02d}.png"))
    shutil.rmtree(d, ignore_errors=True)
    return [[int(r[0])] + [float(v) for v in r[1:]] for r in (l.split() for l in out.splitlines()) if r and r[0].isdigit() and len(r) == len(watch) + 1]
