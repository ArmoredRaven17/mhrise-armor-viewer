# MH Rise Armor Viewer

A fan-made 3D viewer for the armor of Monster Hunter Rise: Sunbreak, with the game's own models, textures and names.
A basic first version (2026-12-07), built on the MHGU Armor Viewer's shared base (`docs/base/`): every armor piece for
both genders, the hunter's face and hairstyles, the innerwear under an empty slot, in the bind pose.
Not affiliated with, endorsed by, or supported by Capcom.

What it shows, and where each part comes from (the long form is `..\CLAUDE.md`, "Armor Viewer"):

- **The armor lists** are the game's armor table (`data/Define/Player/Armor/ArmorBaseData`) with the game's names,
  grouped by rarity; one item per look, named by every piece that draws it. Layered armor that draws a look no armor
  piece draws is listed too, named by the armor it belongs to.
- **Which model a piece draws** is worked out, not read: the table holds a model id, and the game files hold no list
  from id to model folder. The id counts through the model folders in order; that rule is checked by eye on 14 sets
  across the table and by the pieces each set has. One block of event / DLC models is out of order: 4 of its 19 folders
  are identified, and the other 15 are listed under **Unplaced models** by folder number, without a name, until their
  armor is worked out (the 25 armor records that draw them are left out of the lists meanwhile).
- **Armor Pigment**: a piece's color mask has a red and a green region and the piece's material holds a color for each.
  The row's Default is the piece's own color; a pigment replaces the red region's. Which region the game's pigment
  changes is not read. The Dye mask tick shows the regions.
- **Hair Color, Pupil Color (Right / Left)** are the character creator's rows. Default is the color in the material
  file (the hair's is white): the creator's presets are not read.
- **Hair Under Helm** is the viewer's own switch: how each helm tucks or hides each hairstyle is not decoded.

Not in this version (not read from the game yet, so not offered): the hunter's motions and poses, weapons, the Guild
Card, skin tone, face shapes, eyebrows, facial hair, makeup, the game's own shading (glow, fur, metal), physics.

## Build

The data comes from `Rise-Extract` (the parent folder: its `CLAUDE.md` has the formats and what is READ or INFERRED).

```
python ..\tools\crawl.py scan             # every path string in the pak -> ..\notes\crawl_strings.txt
python ..\tools\crawl.py resolve          # the ones whose hash is in the pak -> ..\notes\paths.txt (the name list)
python ..\tools\extract_player.py         # the player prefabs' models, textures, the armor tables -> ..\raw
python scripts\build_viewer.py            # ..\raw -> docs\ (glb, WebP textures, armor.json); about 2 min cold
python scripts\build_viewer.py f_pl001    # only the models whose key starts with ... (armor.json not written)
python dev\serve.py 5671                  # http://localhost:5671/
```

`docs\models` is about 0.35 GB and `docs\tex` about 0.43 GB: over half of one GitHub Pages site's 1 GB together.

`docs/base/` is the shared viewer base, pulled from the GU Armor Viewer (`python dev/sync-base.py --check`); a fix to
it is made upstream, never here.

In the page's console, `await __view.dev({ helm: 'f_pl278_helm', body: 'f_pl278_body' })` draws any model keys from
`armor.json` `pieces` in place of what the lists hold (`__view.dev()` clears it): how the unplaced models are looked at.

## AI Use

Anthropic's Claude Code was used for decoding the game files, extracting assets, code generation and code assistance.
However, this app was manually reviewed, tested, validated and revised by me.
