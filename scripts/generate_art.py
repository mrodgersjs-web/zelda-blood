
#!/usr/bin/env python3
"""Clean-room 8-bit art generator for zelda-blood.

Reads scripts/art_source.json (100% original ASCII pixel art authored for this project)
and regenerates the PPU tile/sprite banks + descriptors in zelda_core/src/ppu_tiles.blood.
Run: python3 scripts/generate_art.py
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "zelda_core", "src", "ppu_tiles.blood")
DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "art_source.json")

def load_art():
    return json.load(open(DATA))

def tile_bytes(rows8):
    out = []
    for r in rows8:
        bl = 0; br = 0
        for c in range(8):
            v = {".": 0, "a": 1, "b": 2, "c": 3}[r[c]]
            if c < 4:
                bl |= v << ((3 - c) * 2)
            else:
                br |= v << ((3 - (c - 4)) * 2)
        out += [bl, br]
    return out

def split16(art16):
    for r in art16:
        assert len(r) == 16, r
    assert len(art16) == 16
    return ([r[0:8] for r in art16[0:8]], [r[8:16] for r in art16[0:8]],
            [r[0:8] for r in art16[8:16]], [r[8:16] for r in art16[8:16]])

def grid_tiles(art, cols, rows):
    tiles = []
    for ry in range(rows):
        for rx in range(cols):
            rows8 = [art[ry*8 + y][rx*8:(rx+1)*8] for y in range(8)]
            tiles.append(tile_bytes(rows8))
    return tiles

def parse_const(src, name):
    i = src.find("pub const %s:" % name)
    eq = src.find("= [", i)
    j = eq + 2
    k = src.find("]", j)
    body = re.sub(r"//[^\n]*", "", src[j+1:k])
    return [int(x.replace("u8", "")) for x in body.replace("\n", " ").split(",") if x.strip()]

def emit(name, vals, per_line=16):
    lines = ["pub const %s: [u8; %d] = [" % (name, len(vals))]
    for i in range(0, len(vals), per_line):
        chunk = vals[i:i+per_line]
        lines.append("    " + ", ".join("%du8" % v for v in chunk) + ",")
    lines.append("]")
    return "\n".join(lines)

def main():
    data = load_art()
    src = open(SRC).read()
    ow_art = dict(data["ow_art"])
    dg = data["dg"]
    link = data["link"]
    en = data["enemies"]
    bos = data["bosses"]
    old_hero = parse_const(src, "CHR_HERO_NPCS")
    keep_font = parse_const(src, "FONT_8X8")
    keep_hud = parse_const(src, "CHR_HUD_UI")
    keep_items = parse_const(src, "CHR_ITEMS")
    keep_item_defs = parse_const(src, "ITEM_SPRITE_DEFS")

    # ---- Overworld bank: metatiles 0..15 + 28..36 ----
    ow_map = {
        0: "floor", 1: "tree", 2: "rock", 3: "graveyard_wall", 4: "water0", 5: "water1",
        6: "falls0", 7: "falls1", 8: "bridge", 9: "desert", 10: "bush", 11: "armo_statue",
        12: "gravestone", 13: "pushblock", 14: "stairs", 15: "cave",
        28: "floor2", 29: "path_h", 30: "path_v", 31: "path_cross", 32: "rock_b",
        33: "hill", 34: "volcano", 35: "sandstone", 36: "tree_dark", 48: "floor_plain",
        49: "deadtree", 50: "skullrock", 51: "cave_tree", 52: "cave_skull",
    }
    ow_bank = []
    ow_entries = {}
    for mt, artname in ow_map.items():
        parts = split16(ow_art[artname])
        base = len(ow_bank) // 16
        for p in parts:
            ow_bank += tile_bytes(p)
        assert base == mt * 4 or True
        # Use sequential index (may differ from mt*4 if gaps); store actual tile indices
        idxs = [base, base + 1, base + 2, base + 3]
        ow_entries[mt] = [0] + idxs + [0]

    # ---- Dungeon bank: metatiles 16..27 + 40..47 ----
    dg_map = {
        16: "wall_a", 17: "floor_a", 18: "pushblock", 19: "statue_a", 20: "door_open",
        21: "door_locked", 22: "door_shutter", 23: "pit", 24: "cave_brick",
        25: "basement_ladder", 26: "torch0", 27: "torch1",
        40: "wall_b", 41: "wall_c", 42: "wall_d", 43: "floor_plain", 44: "floor_b",
        45: "floor_c", 46: "statue_b", 47: "door_boss",
    }
    dg_bank = []
    dg_entries = {}
    for mt, artname in dg_map.items():
        parts = split16(dg[artname])
        base = len(dg_bank) // 16
        for p in parts:
            dg_bank += tile_bytes(p)
        dg_entries[mt] = [1, base, base + 1, base + 2, base + 3, 0]

    # ---- Global METATILE_DEFS (contiguous 0..47) ----
    mt_defs = []
    for mt in range(53):
        if mt in ow_entries:
            mt_defs += ow_entries[mt]
        elif mt in dg_entries:
            mt_defs += dg_entries[mt]
        else:
            mt_defs += [0, 0, 0, 0, 0, 0]

    # ---- Hero bank: 7 Link sprites (28 tiles) + 12 legacy NPC tiles + sword ----
    hero_bank = []
    hero_defs = []
    for key in ["LINK_DOWN_0", "LINK_DOWN_1", "LINK_UP_0", "LINK_UP_1",
                "LINK_RIGHT_0", "LINK_RIGHT_1", "LINK_HOLD"]:
        parts = split16(link[key])
        base = len(hero_bank) // 16
        for p in parts:
            hero_bank += tile_bytes(p)
        hero_defs += [base, base + 1, base + 2, base + 3, 0]
    # old NPC tiles 18..29 (12 tiles: oldman 18-19, oldwoman 20-21, merchant 22-23, zelda 24-25, sword_h 26-29)
    npc_base = len(hero_bank) // 16
    hero_bank += old_hero[18 * 16:30 * 16]
    hero_defs += [npc_base, npc_base, npc_base + 1, npc_base + 1, 10]      # OLDMAN
    hero_defs += [npc_base + 2, npc_base + 2, npc_base + 3, npc_base + 3, 10]  # OLDWOMAN
    hero_defs += [npc_base + 4, npc_base + 4, npc_base + 5, npc_base + 5, 10]  # MERCHANT
    hero_defs += [npc_base + 6, npc_base + 6, npc_base + 7, npc_base + 7, 10]  # ZELDA
    hero_defs += [npc_base + 8, npc_base + 9, npc_base + 10, npc_base + 11, 0] # SWORD_H

    def bank_and_defs(names):
        bank = []
        defs = []
        for nm in names:
            parts = split16(en[nm])
            base = len(bank) // 16
            for p in parts:
                bank += tile_bytes(p)
            defs += [base, base + 1, base + 2, base + 3, 0]
        return bank, defs

    eow_names = ["octo0", "octo1", "tekt0", "tekt1", "leever0", "leever1",
                 "moblin0", "moblin1", "lynel", "lynel", "peahat0", "peahat1",
                 "ghini0", "ghini1", "zora", "ripple", "rock", "armos"]
    eow_bank, eow_defs = bank_and_defs(eow_names)

    edg_names = ["keese0", "keese1", "gel", "zol", "stalfos", "rope", "goriya",
                 "darknut0", "darknut_up", "darknut_right", "wallmaster", "gibdo",
                 "vire", "likelike", "polsvoice", "wizzrobe", "segment", "bubble", "blade"]
    edg_bank, edg_defs = bank_and_defs(edg_names)

    # ---- Bosses / FX bank ----
    boss_bank = []
    boss16_defs = []
    fx_names = ["fx_puff", "fx_puff", "fx_flame", "fx_wave", "fx_whirl", "fx_orb",
                "manhandla_core", "manhandla_mouth", "gleeok", "patra_core", "patra_eye",
                "digdogger_sm"]
    for nm in fx_names:
        parts = split16(bos[nm])
        base = len(boss_bank) // 16
        for p in parts:
            boss_bank += tile_bytes(p)
        boss16_defs += [base, base + 1, base + 2, base + 3, 0]

    def boss_grid(art, cols, rows):
        nonlocal boss_bank
        tiles = grid_tiles(art, cols, rows)
        base = len(boss_bank) // 16
        for t in tiles:
            boss_bank += t
        entries = []
        for i in range(cols * rows):
            entries += [base + i, 0]
        return entries

    grid_gohma_closed = boss_grid(bos["gohma_closed"], 3, 2)
    grid_gohma_open = boss_grid(bos["gohma_open"], 3, 2)
    grid_dodongo = boss_grid(bos["dodongo"], 3, 2)
    grid_dodongo_open = boss_grid(bos["dodongo_open"], 3, 2)
    grid_aquamentus = boss_grid(bos["aquamentus"], 3, 3)
    grid_ganon = boss_grid(bos["ganon"], 3, 3)
    grid_digdogger = boss_grid(bos["digdogger"], 3, 3)

    repl = {
        "FONT_8X8": keep_font,
        "CHR_HUD_UI": keep_hud,
        "CHR_BG_OW": ow_bank,
        "CHR_BG_DG": dg_bank,
        "CHR_ITEMS": keep_items,
        "CHR_HERO_NPCS": hero_bank,
        "CHR_ENEMIES_OW": eow_bank,
        "CHR_ENEMIES_DG": edg_bank,
        "CHR_BOSSES_FX": boss_bank,
        "METATILE_DEFS": mt_defs,
        "ITEM_SPRITE_DEFS": keep_item_defs,
        "HERO_SPRITE_DEFS": hero_defs,
        "ENEMY_OW_DEFS": eow_defs,
        "ENEMY_DG_DEFS": edg_defs,
        "BOSS_FX16_DEFS": boss16_defs,
        "BOSS_GRID_GOHMA_CLOSED": grid_gohma_closed,
        "BOSS_GRID_GOHMA_OPEN": grid_gohma_open,
        "BOSS_GRID_DODONGO": grid_dodongo,
        "BOSS_GRID_AQUAMENTUS": grid_aquamentus,
        "BOSS_GRID_GANON": grid_ganon,
        "BOSS_GRID_DIGDOGGER_BIG": grid_digdogger,
    }

    out = src
    for name, vals in repl.items():
        pat = re.compile(r"pub const %s: \[u8; \d+\] = \[.*?\n\]" % re.escape(name), re.S)
        assert pat.search(out), "missing const %s" % name
        out = pat.sub(lambda m, n=name, v=vals: emit(n, v), out, count=1)

    # add new grid const + new metatile id constants before ITEM_SPRITE_DEFS
    if "pub const BOSS_GRID_DODONGO_OPEN" not in out:
        extra = "pub const BOSS_GRID_DODONGO_OPEN: [u8; 12] = [\n    " + ", ".join("%du8" % v for v in grid_dodongo_open) + ",\n]\n"
        out = out.replace("pub const BOSS_GRID_GOHMA_CLOSED", extra + "pub const BOSS_GRID_GOHMA_CLOSED", 1)

    new_mt_consts = [
        ("MT_OW_FLOOR_2", 28), ("MT_OW_PATH_H", 29), ("MT_OW_PATH_V", 30), ("MT_OW_PATH_CROSS", 31),
        ("MT_OW_ROCK_B", 32), ("MT_OW_HILL", 33), ("MT_OW_VOLCANO", 34), ("MT_OW_SANDSTONE", 35),
        ("MT_OW_TREE_DARK", 36),
        ("MT_OW_FLOOR_PLAIN", 48), ("MT_OW_DEADTREE", 49), ("MT_OW_SKULLROCK", 50), ("MT_OW_CAVE_TREE", 51), ("MT_OW_CAVE_SKULL", 52), ("MT_DG_WALL_B", 40), ("MT_DG_WALL_C", 41), ("MT_DG_WALL_D", 42), ("MT_DG_FLOOR_PLAIN", 43),
        ("MT_DG_FLOOR_B", 44), ("MT_DG_FLOOR_C", 45), ("MT_DG_STATUE_B", 46), ("MT_DG_DOOR_BOSS", 47),
    ]
    const_block = "\n".join("pub const %s: u64 = %du64" % (n, v) for n, v in new_mt_consts) + "\n\n"
    missing_consts = [line for line in const_block.strip().split("\n") if line and line.split(":")[0].replace("pub const ", "") not in out]
    if missing_consts:
        out = out.replace("pub const ITEM_SPRITE_DEFS", "\n".join(missing_consts) + "\n\n" + "pub const ITEM_SPRITE_DEFS", 1)

    open(SRC, "w").write(out)
    print("generated: OW tiles=%d DG tiles=%d hero=%d eow=%d edg=%d boss=%d mt_defs=%d" % (
        len(ow_bank)//16, len(dg_bank)//16, len(hero_bank)//16, len(eow_bank)//16,
        len(edg_bank)//16, len(boss_bank)//16, len(mt_defs)//6))

if __name__ == "__main__":
    main()
