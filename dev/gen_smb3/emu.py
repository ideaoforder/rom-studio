"""Boot SMB3 in cynes into World 1-1 and helpers to read RAM/OAM. Nothing here is committed with game data."""
import cynes, os
from asm import RAM
ROMP = os.environ["SMB3_ROM"]
A, B, SEL, ST, U, D, L, R = cynes.NES_INPUT_A, cynes.NES_INPUT_B, cynes.NES_INPUT_SELECT, cynes.NES_INPUT_START, cynes.NES_INPUT_UP, cynes.NES_INPUT_DOWN, cynes.NES_INPUT_LEFT, cynes.NES_INPUT_RIGHT
def run(nes, n, btn=0):
    for _ in range(n): nes.controller = btn; nes.step(1)
def boot(path=ROMP):
    nes = cynes.NES(path)
    run(nes, 300); run(nes, 4, ST); run(nes, 120); run(nes, 4, ST); run(nes, 400)   # title -> 1 player -> world map
    return nes
def enter_level(nes):
    for b in (R, 0, U, 0): run(nes, 6, b); run(nes, 70)                         # map: START -> right -> up onto 1-1
    run(nes, 6, A); run(nes, 400)
    return nes
oam = lambda nes: [(nes[0x200 + 4 * i], nes[0x201 + 4 * i], nes[0x202 + 4 * i], nes[0x203 + 4 * i]) for i in range(64)]
banks = lambda nes: [nes[RAM["PatTable_BankSel"] + i] for i in range(6)]
