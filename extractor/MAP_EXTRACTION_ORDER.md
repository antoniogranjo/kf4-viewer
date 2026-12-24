# King's Field IV — Map Extraction Order & World Graph

Generated automatically by `extractor/build_world_graph.py` from `KF4.DAT`'s referenced `origins[]` tables (`MapRecordInfo.neighbour_origin_index != 0xFF`).

## Summary
- **Total `.map` files:** 64 (60 canonical main-world spaces + 2 Forge story variants + 2 Dark Reality finale maps)
- **Connected components:** 2
  - **Component 0 — Main Seamless World:** 62 maps (seed `099.map`)
  - **Component 1 — The Dark Reality (Disconnected Finale):** 2 maps (seed `039.map`)
- **Directed origin links:** 135 (79 unique undirected connections)
- **Skipped unused zero-origin slot:** `029.map` slot 0
- **Non-Euclidean loop seams (>0.5 KF4 units):** 6

## Non-Euclidean Loop Seams
When closing BFS spanning-tree loops, 6 edges disagree slightly (1.75 m – 7.50 m) because FromSoftware slightly nudged a handful of origin offsets between zones:

| Map A | Map B | Delta (KF4 units) | Delta (Three.js m) | Max Error (m) |
| --- | --- | --- | --- | --- |
| `022` | `032` | `[-50.0, -650.0, -750.0]` | `[-0.5, 6.5, 7.5]` | 7.50 m |
| `023` | `032` | `[-50.0, -650.0, -750.0]` | `[-0.5, 6.5, 7.5]` | 7.50 m |
| `005` | `095` | `[10.0, 300.0, 0.0]` | `[0.1, -3.0, -0.0]` | 3.00 m |
| `031` | `111` | `[0.0, 150.0, 200.0]` | `[0.0, -1.5, -2.0]` | 2.00 m |
| `029` | `096` | `[-15.0, 175.0, 1.0]` | `[-0.15, -1.75, -0.01]` | 1.75 m |
| `016` | `105` | `[0.0, -175.0, 0.0]` | `[0.0, 1.75, -0.0]` | 1.75 m |

## Recommended BFS Extraction Order
Seeded from **`099.map` (Palace of Oath Exterior)**, the New Game start. Tie-breaking orders canonical maps by Prima guide progression number before Forge alternate states (`018`, `019`).

| # | Map | Area Name | Zone | Comp | Depth | Parent | World Offset (Three.js m) | Notes |
| ---: | :---: | --- | --- | :---: | :---: | :---: | --- | --- |
| 1 | `099` | Palace of Oath Exterior | Approach & Village | 0 | 0 | ROOT | `[0.0, -0.0, -0.0]` |  |
| 2 | `000` | Village Ruins | Approach & Village | 0 | 1 | `099` | `[-144.0, -4.0, 40.0]` |  |
| 3 | `004` | East Valley | Approach & Village | 0 | 1 | `099` | `[53.45, -0.0, 109.0]` |  |
| 4 | `098` | Palace of Oath Interior | Approach & Village | 0 | 1 | `099` | `[0.0, -0.0, -0.0]` |  |
| 5 | `008` | Upper Mines | Mines & Graveyard | 0 | 1 | `099` | `[111.0, -20.5, -19.0]` |  |
| 6 | `096` | The Shop | Approach & Village | 0 | 2 | `000` | `[-105.35, -16.0, 106.75]` |  |
| 7 | `029` | The Underground Canal | Cliffs, Forge & Lava | 0 | 2 | `000` | `[-121.35, -5.5, 75.7]` |  |
| 8 | `005` | Catacombs (Giant Spider's Lair) | Mines & Graveyard | 0 | 2 | `098` | `[0.0, -8.0, 8.75]` |  |
| 9 | `009` | Lower Mines | Mines & Graveyard | 0 | 2 | `008` | `[111.0, -20.5, -19.0]` |  |
| 10 | `002` | Miner's Cemetery | Mines & Graveyard | 0 | 3 | `096` | `[-148.0, -3.0, 188.0]` |  |
| 11 | `095` | Underground Graveyard (Upper/Lower) | Mines & Graveyard | 0 | 3 | `096` | `[-105.35, -16.0, 106.75]` |  |
| 12 | `012` | The Ancient City Exterior | Ancient City L3 | 0 | 3 | `005` | `[0.0, -8.0, 125.85]` |  |
| 13 | `097` | Icon of Healing | Mines & Graveyard | 0 | 4 | `095` | `[-105.35, -16.0, 106.75]` |  |
| 14 | `011` | The Armory | Ancient City L3 | 0 | 4 | `012` | `[0.0, -8.0, 125.85]` |  |
| 15 | `015` | The Ancient City, Level 3, West | Ancient City L3 | 0 | 4 | `012` | `[0.0, -8.0, 125.85]` |  |
| 16 | `100` | The Ancient City, Level 3, Central Tower | Ancient City L3 | 0 | 5 | `015` | `[212.0, -21.25, 169.85]` |  |
| 17 | `101` | The Ancient City, Level 3, North | Ancient City L3 | 0 | 6 | `100` | `[174.0, -19.25, 90.85]` |  |
| 18 | `102` | The Ancient City, Level 3, East | Ancient City L3 | 0 | 6 | `100` | `[282.5, -17.0, 169.85]` |  |
| 19 | `007` | The King's Throne, Lower | Holy Forest & King's Throne | 0 | 6 | `100` | `[297.0, 13.75, 169.85]` |  |
| 20 | `105` | The Ancient City, Level 3, South | Ancient City L3 | 0 | 6 | `100` | `[212.0, -21.25, 169.85]` |  |
| 21 | `107` | The Ancient City, Level 2, Central Tower | Ancient City L2 | 0 | 6 | `100` | `[212.0, -21.25, 169.85]` |  |
| 22 | `031` | North Cliffs | Cliffs, Forge & Lava | 0 | 7 | `101` | `[212.0, -47.25, 46.85]` |  |
| 23 | `103` | The Ancient City, Level 3, East Catacombs | Ancient City L3 | 0 | 7 | `102` | `[282.5, -17.0, 169.85]` |  |
| 24 | `016` | South Cliffs | Cliffs, Forge & Lava | 0 | 7 | `102` | `[212.0, -21.25, 329.85]` |  |
| 25 | `104` | The Ancient City, Level 3, Craftsman's Room | Ancient City L3 | 0 | 7 | `102` | `[282.5, -17.0, 169.85]` |  |
| 26 | `006` | The King's Throne, Upper | Holy Forest & King's Throne | 0 | 7 | `007` | `[323.0, 28.95, 198.15]` |  |
| 27 | `041` | The King's Throne, Alcoves | Holy Forest & King's Throne | 0 | 7 | `007` | `[297.0, 13.75, 169.85]` |  |
| 28 | `106` | The Ancient City, Level 3, South (Widda Areas) | Ancient City L3 | 0 | 7 | `105` | `[212.0, -21.25, 169.85]` |  |
| 29 | `108` | The Ancient City, Level 2, South | Ancient City L2 | 0 | 7 | `105` | `[212.0, -21.25, 169.85]` |  |
| 30 | `109` | The Ancient City, Level 2, West | Ancient City L2 | 0 | 7 | `107` | `[212.0, -21.25, 169.85]` |  |
| 31 | `111` | The Ancient City, Level 2, North | Ancient City L2 | 0 | 7 | `107` | `[212.0, -21.25, 169.85]` |  |
| 32 | `115` | The Ancient City, Level 1 & 2, East | Ancient City L2 | 0 | 7 | `107` | `[317.0, -68.15, 174.85]` |  |
| 33 | `026` | Cliff Passage | Ocean & Queen's Palace | 0 | 8 | `031` | `[390.0, -47.25, -193.15]` |  |
| 34 | `013` | The Holy Forest | Holy Forest & King's Throne | 0 | 8 | `103` | `[252.7, 33.75, 58.75]` |  |
| 35 | `020` | The Earth Folks' Village | Cliffs, Forge & Lava | 0 | 8 | `016` | `[329.0, -9.5, 474.35]` |  |
| 36 | `017` | The Forge (Stage 1) | Cliffs, Forge & Lava | 0 | 8 | `016` | `[163.0, -9.5, 458.35]` |  |
| 37 | `018` | The Forge (Stage 2 - Earth King) | Cliffs, Forge & Lava | 0 | 8 | `016` | `[163.0, -9.5, 458.35]` | Story variant of `017` |
| 38 | `019` | The Forge (Stage 3) | Cliffs, Forge & Lava | 0 | 8 | `016` | `[163.0, -9.5, 458.35]` | Story variant of `017` |
| 39 | `030` | The Passage of Light | Holy Forest & King's Throne | 0 | 8 | `006` | `[210.9, 41.25, 205.85]` |  |
| 40 | `042` | The Sanctuary of Light | Holy Forest & King's Throne | 0 | 8 | `006` | `[137.5, 47.25, 163.85]` |  |
| 41 | `110` | The Ancient City, Level 2, West (Sorcerer's Area) | Ancient City L2 | 0 | 8 | `109` | `[212.0, -21.25, 169.85]` |  |
| 42 | `113` | The Ancient City, Level 1, West | Ancient City L1 & Treasury | 0 | 8 | `111` | `[212.0, -21.25, 169.85]` |  |
| 43 | `112` | The Ancient City, Level 1, Central Tower | Ancient City L1 & Treasury | 0 | 8 | `115` | `[212.0, -21.25, 169.85]` |  |
| 44 | `033` | Mansion of Howling Winds, Exterior | Wind Mansion & Dark Sanctuary | 0 | 8 | `115` | `[403.0, -46.15, 266.85]` |  |
| 45 | `116` | The Treasury | Ancient City L1 & Treasury | 0 | 8 | `115` | `[309.0, -70.15, 81.15]` |  |
| 46 | `027` | Ocean Shore | Ocean & Queen's Palace | 0 | 9 | `026` | `[390.0, -47.25, -193.15]` |  |
| 47 | `028` | Seabed Cave | Ocean & Queen's Palace | 0 | 9 | `026` | `[390.0, -47.25, -193.15]` |  |
| 48 | `022` | The Queen's Palace | Ocean & Queen's Palace | 0 | 9 | `026` | `[98.0, -41.25, -83.15]` |  |
| 49 | `014` | The Heart of the Forest | Holy Forest & King's Throne | 0 | 9 | `013` | `[182.7, 26.75, 110.15]` |  |
| 50 | `024` | The Cavern of Lava | Cliffs, Forge & Lava | 0 | 9 | `017` | `[95.0, 6.5, 526.35]` |  |
| 51 | `032` | The Egg Mines | Ocean & Queen's Palace | 0 | 9 | `113` | `[36.5, -47.75, -38.15]` |  |
| 52 | `114` | The Ruins of the Dark Folk | Ancient City L1 & Treasury | 0 | 9 | `113` | `[-4.0, -85.85, 214.85]` |  |
| 53 | `035` | The Guardian's Room | Wind Mansion & Dark Sanctuary | 0 | 9 | `112` | `[212.0, -112.1, 194.25]` |  |
| 54 | `034` | Mansion of Howling Winds, Interior | Wind Mansion & Dark Sanctuary | 0 | 9 | `033` | `[494.5, -46.15, 264.85]` |  |
| 55 | `021` | The Ocean Fortress | Ocean & Queen's Palace | 0 | 10 | `027` | `[390.0, -48.25, -258.15]` |  |
| 56 | `043` | The Queen's Palace, Catacombs | Ocean & Queen's Palace | 0 | 10 | `022` | `[98.0, -41.25, -83.15]` |  |
| 57 | `023` | The Widda Queen's Lair | Ocean & Queen's Palace | 0 | 10 | `022` | `[98.0, -41.25, -83.15]` |  |
| 58 | `025` | The Fire Lord's Domain | Cliffs, Forge & Lava | 0 | 10 | `024` | `[95.0, 6.5, 526.35]` |  |
| 59 | `044` | The Snake Dens | Ocean & Queen's Palace | 0 | 10 | `032` | `[36.5, -47.75, -38.15]` |  |
| 60 | `037` | The Old Battlefield | Wind Mansion & Dark Sanctuary | 0 | 10 | `035` | `[196.0, -140.6, 224.25]` |  |
| 61 | `036` | The Underground Jail | Wind Mansion & Dark Sanctuary | 0 | 11 | `037` | `[258.0, -140.6, 236.25]` |  |
| 62 | `038` | The Dark Sanctuary | Wind Mansion & Dark Sanctuary | 0 | 11 | `037` | `[67.44, -138.6, 225.25]` |  |
| 63 | `039` | The Dark Reality, Entrance | Dark Reality | 1 | 0 | ROOT | `[874.5, -0.0, 136.3645]` | Disconnected warp from `038` |
| 64 | `040` | The Dark Reality, Conclusion | Dark Reality | 1 | 1 | `039` | `[890.5, -0.0, -13.6355]` |  |
