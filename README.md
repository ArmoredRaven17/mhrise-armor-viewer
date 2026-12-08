# MH Rise Armor Viewer

A fan-made 3D viewer for the armor of Monster Hunter Rise: Sunbreak, with the game's own models, textures and names.
A basic first version (2026-12-07), built on the MHGU Armor Viewer's shared base (`docs/base/`): every armor piece for
both genders, the hunter's face with the character creator's own rows, the hairstyles, the innerwear under an empty
slot, posed with the hunter's own motions from the game (2026-12-07).
Not affiliated with, endorsed by, or supported by Capcom.

**Live:** https://armoredraven17.github.io/mhrise-armor-viewer/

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
  changes is not read. The Dye mask tick shows the piece in grey and that region in magenta.
- **Hair Color, Pupil Color (Right / Left), Eyelash Length and Color** are the character creator's rows. A color
  row's Default is the loaded Character Type and Face Type's own (`armor.json` `presets`: the creator's 30 Character
  Types x 5 Face Types, read from the game's preset file; the field names are worked out from the creator's menu
  order). A creator color (hue, saturation, contrast) is used as a linear value: worked out, and borne out by the
  first preset's pupil color being the face file's own.
- **The colors follow the game's own shaders** (2026-12-08): each master material's compiled shaders are in the game
  files, and the armor's two dye regions, the skin and its tone, the hair, the eyes and the face are drawn by their
  arithmetic (`docs/render/piece.js`). The game's lighting, gloss, metal and glow are not reproduced.
- **The Hunter panel is tabbed** (2026-12-08): its tabs are the character creator's own menu, in the game's order
  and words (Basic Settings, Face Shape, Skin, Hairstyle, Eyebrows, Eyes, Nose, Mouth, Facial Hair, Makeup 1 to 3),
  and they hold what used to be the Hunter panel's one long list and the Face panel. Pose sits in Basic Settings.
- **The creator's rows for the face** (2026-12-08). READ from the game: the face mesh's 56 blend
  shapes (30 face types, 13 pairs of slider shapes), every preset's values and each Character Type's slider limits,
  the skin tone map, the face's four painted skins, and from the face's shader how Age and Muscle Definition blend the
  four skins, how the Skin Tone goes on, and where the eyebrows, the facial hair and the three makeups land. Worked
  out, not read: which body type a Character Type belongs to (by its shape's name), which shape a slider drives (by
  name, each checked against what it moves), that a slider's value is its shape's weight, which number a row's choice
  becomes (Brow Shape, Facial Hair Shape, a Makeup's Type), and a makeup's size (2 at a size of 1.0, by fit: the lip
  designs on the lips, the eyeliner on the eyelids; the face file's own number is 3). A Makeup is picked from the
  game's own designs, or None, and its Color sits with it. Picking a Character Type or Face Type loads that preset's
  face. The Age row runs from Young on the left to Old on the right and shows its value as one of those words and
  how far toward it; the words are the viewer's (the game's menu holds only "Age"). The stored value is the
  game's, where above 0 draws the smoother skin (read from the shader); which way the game's own slider runs is
  not read.
- **Pose** lists every clip of the hunter's own motion lists: the hub's motion bank (Field, Tool, Emotion, Wire, Ride,
  Lobby, the DLC gesture and pose packs), the equipment preview, the save select and the character creator, 1,197
  clips in 31 lists. The game shows no names for them here, so a clip is its list and number. A new hunter stands in
  the equipment preview's loop. The Animation panel plays, loops and steps them.
- **Hairstyle** lists the game's 62 hairstyle models, one list for both genders (the male files, then the female).
- **The head and hair under a helm** are driven by the helm itself, with no option in the panel: each helm has a
  data file of its own
  (`snow.player.PlayerUserDataPartsHelm`) with one entry for the helm as a whole and one per hairstyle.
  - The helm's own entry: its first flag is taken as "no head under this helm, neither face nor hair". It is set on
    98 helm files, all helms and masks that close over the whole head. Worked out, not read; its second flag (three
    mascot heads) is not understood.
  - A hairstyle's entry: its five numbers are taken as the weights of the hairstyle's five blend shapes (the helm
    pressing the hair down at the front, top, middle and underneath) and its first flag as "this hairstyle is not
    drawn"; both are worked out, not read.
  - Not understood, and not acted on: a hairstyle entry's number and second flag. The number is on the helms that
    close over the crown, for the fuller hairstyles, and very likely makes the hair fit there by a rule that is in
    the game's code; without it some of those hairstyles still stand through the top of their helm here.
  - The head under the hair is painted in the hair's color: the face's shader lays a hairline map over the head
    through the face's second UV set (read), and every hairstyle's own color map holds a painted scalp exactly
    there (that the game binds it is worked out).
  - A hairstyle's tail or ornament has no entry of its own: it is drawn wherever its hairstyle is, in its rest
    pose, because the hair's physics are not run. It can still cross a helm that keeps the head.
  - The six character head pieces (Fiorayne Face and the like) come with that character's own face, drawn in
    place of the hunter's: the game has a table of them and a face model for each.

- **Weapons** (2026-12-08, a first version): the game's 14 classes in its own order and words, every named weapon
  of its weapon tables (3,953), one entry per model (1,029), and Carry: Sheathed or Drawn. Drawn plays the class's
  own motion list (2,440 clips in 14 lists, listed by number).
  - Read from the game: the classes, the weapons' names and rarity, each weapon's parts (a sword and its shield, a
    long sword and its scabbard, a bow and its quiver: one prefab each) and, from each part's prefab, the places
    it can sit on the hunter (a hunter joint and a position and angles under it). The angles' order is checked:
    the Great Sword's draw clip starts with the weapon bone exactly at one of those places.
  - Worked out, not read: which model a weapon draws (its table holds a model number, and the number counts
    through the class's model files in order: the counts match in all 14 classes); that the place on a body joint
    is the sheathed carry and the first of a part's nine other places the drawn hold; that a part's scale number
    (0.8 on the great weapons, 0.9 on a lance, 1 on a sword and shield) is its size when carried on the body.
  - Not in this version: the weapons' own motions (a switch axe changing form, a bow folding on the back), their
    glow and other shader effects (a weapon shows its color and normal maps), kinsects, layered weapons, bowgun
    parts, phials, and 235 table records the game gives no name. 22 long swords have no scabbard model of their
    own and are drawn without one.

Not in this version (not read from the game yet, so not offered): the weapons' own motions, the Guild Card,
a makeup's Glossy and Metallic, the brow, eye and mouth sliders the game moves by bones, facial expressions, the twist
the game adds to the forearms and thighs on top of a motion, the game's lighting (gloss, metal, glow, fur), physics.

## Build

The data comes from `Rise-Extract` (the parent folder: its `CLAUDE.md` has the formats and what is READ or INFERRED).

```
python ..\tools\crawl.py scan             # every path string in the pak -> ..\notes\crawl_strings.txt
python ..\tools\crawl.py resolve          # the ones whose hash is in the pak -> ..\notes\paths.txt (the name list)
python ..\tools\extract_player.py         # the player prefabs' models, textures, the armor tables -> ..\raw
python scripts\build_viewer.py            # ..\raw -> docs\ (glb, WebP textures, armor.json, poses); about 2 min cold
python scripts\build_poses.py             # only the motion lists -> docs\poses, armor.json `poses` (--force remakes)
python ..\tools\extract_weapon.py         # the weapon prefabs' models, textures, the weapon tables -> ..\raw (1.3 GB)
python scripts\build_weapons.py           # -> docs\models\w, docs\poses\plw_*, docs\weapons.json (after build_viewer)
python scripts\build_viewer.py f_pl001    # only the models whose key starts with ... (armor.json not written)
python dev\serve.py 5671                  # http://localhost:5671/
```

How the shaders were read (the long form is `..\CLAUDE.md`, "The player shaders"): `..\tools\shader_scan.py`,
`shader_names.py`, `shader_fit.py`, `shader_dump.py <container key>`; the last needs the Windows SDK's `dxc.exe`.

`docs\models` is about 0.54 GB (the weapons 0.17), `docs\tex` about 0.60 GB and `docs\poses` 0.19 GB: 1.34 GB
together, more than one GitHub Pages site's 1 GB. So the published site is split (2026-12-08): the textures are
served from their own Pages site, https://github.com/ArmoredRaven17/mhrise-armor-viewer-assets-1, and the main
site's deploy (`.github/workflows/deploy-pages.yml`) leaves `docs\tex` out (741 MB). `docs\asset-sites.json` says
which site serves which folder; the page uses it only when served from github.io, so a clone run locally is whole.
After a build that changes textures:

```
python scripts\publish_split.py push      # docs\tex -> the texture site's repo (..\Rise-Asset-Sites), pushed
```

`docs/base/` is the shared viewer base, pulled from the GU Armor Viewer (`python dev/sync-base.py --check`); a fix to
it is made upstream, never here.

In the page's console, `await __view.dev({ helm: 'f_pl278_helm', body: 'f_pl278_body' })` draws any model keys from
`armor.json` `pieces` in place of what the lists hold (`__view.dev()` clears it): how the unplaced models are looked at.

## AI Use

Anthropic's Claude Code was used for decoding the game files, extracting assets, code generation and code assistance.
However, this app was manually reviewed, tested, validated and revised by me.
