#!/bin/sh
# Runs every browser + engine check. Needs SMB_ROM set (see HANDOFF.md).
cd "$(dirname "$0")" || exit 1
: "${SMB_ROM:?Set SMB_ROM to your Super Mario Bros. (World) .nes}"
status=0
for t in test_bench test_player_mode test_objects test_powerups test_blocks test_sounds test_scope test_music test_ipad test_mechanics test_snapshots; do
  echo "== $t"; python3 "$t.py" || status=1
done
if [ -n "$MM3_ROM" ]; then for t in test_mm3 test_mm3_rush test_tile_inspector test_color_match; do echo "== $t"; python3 "$t.py" || status=1; done; fi
if [ -n "$SMB2_ROM" ]; then for t in test_smb2 test_smb2_mech; do echo "== $t"; python3 "$t.py" || status=1; done; fi
if [ -n "$SMB3_ROM" ]; then for t in test_smb3 test_smb3_mech; do echo "== $t"; python3 "$t.py" || status=1; done; fi
if [ -n "$CONTRA_ROM" ]; then for t in test_contra test_contra_mech; do echo "== $t"; python3 "$t.py" || status=1; done; fi
if [ -n "$CV_ROM" ]; then for t in test_castlevania test_castlevania_mech; do echo "== $t"; python3 "$t.py" || status=1; done; fi
if [ -n "$ZELDA_ROM" ]; then for t in test_zelda test_zelda_mech; do echo "== $t"; python3 "$t.py" || status=1; done; fi
if [ -n "$SMW_ROM" ]; then for t in test_smw test_smw_mech; do echo "== $t"; python3 "$t.py" || status=1; done; fi
if [ -n "$SM64_ROM" ]; then echo "== test_sm64"; python3 test_sm64.py || status=1; fi
if [ -n "$MM7_ROM" ]; then for t in test_mm7 test_mm7_mech; do echo "== $t"; python3 "$t.py" || status=1; done; fi
exit $status
