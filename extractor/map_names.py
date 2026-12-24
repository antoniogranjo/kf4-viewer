"""Map metadata, official English names (from kfiv-decomp docs/GAME_DATA.md), and zone colors."""

from __future__ import annotations

ZONE_COLORS: dict[str, str] = {
    "Approach & Village": "#c7b28a",
    "Mines & Graveyard": "#8e8279",
    "Ancient City L3": "#7fa0c4",
    "Ancient City L2": "#5f85b0",
    "Ancient City L1 & Treasury": "#4a6c94",
    "Holy Forest & King's Throne": "#6fa373",
    "Cliffs, Forge & Lava": "#cf744c",
    "Ocean & Queen's Palace": "#4ea5a3",
    "Wind Mansion & Dark Sanctuary": "#9a7ab8",
    "Dark Reality": "#b85c7e",
}

# map_id -> (name, prima_num, zone, variant_of)
# Names follow ref/holyland/decomp/docs/GAME_DATA.md (Prima official guide 2004).
MAP_INFO: dict[int, tuple[str, int, str, int | None]] = {
    0:   ("Village Ruins", 2, "Approach & Village", None),
    2:   ("Miner's Cemetery", 6, "Mines & Graveyard", None),
    4:   ("East Valley", 3, "Approach & Village", None),
    5:   ("Catacombs (Giant Spider's Lair)", 9, "Mines & Graveyard", None),
    6:   ("The King's Throne, Upper", 23, "Holy Forest & King's Throne", None),
    7:   ("The King's Throne, Lower", 24, "Holy Forest & King's Throne", None),
    8:   ("Upper Mines", 7, "Mines & Graveyard", None),
    9:   ("Lower Mines", 8, "Mines & Graveyard", None),
    11:  ("The Armory", 14, "Ancient City L3", None),
    12:  ("The Ancient City Exterior", 13, "Ancient City L3", None),
    13:  ("The Holy Forest", 21, "Holy Forest & King's Throne", None),
    14:  ("The Heart of the Forest", 22, "Holy Forest & King's Throne", None),
    15:  ("The Ancient City, Level 3, West", 15, "Ancient City L3", None),
    16:  ("South Cliffs", 27, "Cliffs, Forge & Lava", None),
    17:  ("The Forge (Stage 1)", 29, "Cliffs, Forge & Lava", None),
    18:  ("The Forge (Stage 2 - Earth King)", 29, "Cliffs, Forge & Lava", 17),
    19:  ("The Forge (Stage 3)", 29, "Cliffs, Forge & Lava", 17),
    20:  ("The Earth Folks' Village", 28, "Cliffs, Forge & Lava", None),
    21:  ("The Ocean Fortress", 43, "Ocean & Queen's Palace", None),
    22:  ("The Queen's Palace", 45, "Ocean & Queen's Palace", None),
    23:  ("The Widda Queen's Lair", 47, "Ocean & Queen's Palace", None),
    24:  ("The Cavern of Lava", 30, "Cliffs, Forge & Lava", None),
    25:  ("The Fire Lord's Domain", 31, "Cliffs, Forge & Lava", None),
    26:  ("Cliff Passage", 41, "Ocean & Queen's Palace", None),
    27:  ("Ocean Shore", 42, "Ocean & Queen's Palace", None),
    28:  ("Seabed Cave", 44, "Ocean & Queen's Palace", None),
    29:  ("The Underground Canal", 26, "Cliffs, Forge & Lava", None),
    30:  ("The Passage of Light", 57, "Holy Forest & King's Throne", None),
    31:  ("North Cliffs", 18, "Cliffs, Forge & Lava", None),
    32:  ("The Egg Mines", 48, "Ocean & Queen's Palace", None),
    33:  ("Mansion of Howling Winds, Exterior", 54, "Wind Mansion & Dark Sanctuary", None),
    34:  ("Mansion of Howling Winds, Interior", 55, "Wind Mansion & Dark Sanctuary", None),
    35:  ("The Guardian's Room", 59, "Wind Mansion & Dark Sanctuary", None),
    36:  ("The Underground Jail", 61, "Wind Mansion & Dark Sanctuary", None),
    37:  ("The Old Battlefield", 60, "Wind Mansion & Dark Sanctuary", None),
    38:  ("The Dark Sanctuary", 62, "Wind Mansion & Dark Sanctuary", None),
    39:  ("The Dark Reality, Entrance", 63, "Dark Reality", None),
    40:  ("The Dark Reality, Conclusion", 64, "Dark Reality", None),
    41:  ("The King's Throne, Alcoves", 25, "Holy Forest & King's Throne", None),
    42:  ("The Sanctuary of Light", 58, "Holy Forest & King's Throne", None),
    43:  ("The Queen's Palace, Catacombs", 46, "Ocean & Queen's Palace", None),
    44:  ("The Snake Dens", 49, "Ocean & Queen's Palace", None),
    95:  ("Underground Graveyard (Upper/Lower)", 10, "Mines & Graveyard", None),
    96:  ("The Shop", 5, "Approach & Village", None),
    97:  ("Icon of Healing", 12, "Mines & Graveyard", None),
    98:  ("Palace of Oath Interior", 4, "Approach & Village", None),
    99:  ("Palace of Oath Exterior", 1, "Approach & Village", None),
    100: ("The Ancient City, Level 3, Central Tower", 16, "Ancient City L3", None),
    101: ("The Ancient City, Level 3, North", 17, "Ancient City L3", None),
    102: ("The Ancient City, Level 3, East", 19, "Ancient City L3", None),
    103: ("The Ancient City, Level 3, East Catacombs", 20, "Ancient City L3", None),
    104: ("The Ancient City, Level 3, Craftsman's Room", 35, "Ancient City L3", None),
    105: ("The Ancient City, Level 3, South", 32, "Ancient City L3", None),
    106: ("The Ancient City, Level 3, South (Widda Areas)", 33, "Ancient City L3", None),
    107: ("The Ancient City, Level 2, Central Tower", 37, "Ancient City L2", None),
    108: ("The Ancient City, Level 2, South", 36, "Ancient City L2", None),
    109: ("The Ancient City, Level 2, West", 38, "Ancient City L2", None),
    110: ("The Ancient City, Level 2, West (Sorcerer's Area)", 39, "Ancient City L2", None),
    111: ("The Ancient City, Level 2, North", 40, "Ancient City L2", None),
    112: ("The Ancient City, Level 1, Central Tower", 52, "Ancient City L1 & Treasury", None),
    113: ("The Ancient City, Level 1, West", 50, "Ancient City L1 & Treasury", None),
    114: ("The Ruins of the Dark Folk", 51, "Ancient City L1 & Treasury", None),
    115: ("The Ancient City, Level 1 & 2, East", 53, "Ancient City L2", None),
    116: ("The Treasury", 56, "Ancient City L1 & Treasury", None),
}


def get_map_meta(map_id: int) -> dict:
    if map_id in MAP_INFO:
        name, prima, zone, variant_of = MAP_INFO[map_id]
    else:
        name, prima, zone, variant_of = f"Map {map_id:03d}", 999, "Unknown", None
    return {
        "name": name,
        "primaNum": prima,
        "zone": zone,
        "zoneColor": ZONE_COLORS.get(zone, "#999999"),
        "variantOf": variant_of,
    }
