"""The MH Rise Armor Viewer's data, in one stage: Rise-Extract\\raw (tools\\extract_player.py) -> docs\\.

    python scripts/build_viewer.py                 # everything: docs/armor.json, docs/models, docs/tex
    python scripts/build_viewer.py f_pl001 face    # only the models whose key starts with ... (armor.json not written)
    python scripts/build_viewer.py --force         # also re-encode the textures already in docs/tex

WHAT IS READ AND WHAT IS INFERRED (the long form: Rise-Extract\\CLAUDE.md, "Armor Viewer")
  READ      the armour tables (data/Define/Player/Armor/ArmorBaseData, PlOverwearBaseData: every file parses to its
            last byte), the names (A_<Slot>_Name / _MR), each model's prefab -> mesh + mdf2 (notes\\player_models.json),
            the meshes, the bones' names, every material's master material, textures, flags and parameters.
  INFERRED  * MODEL id -> MODEL FOLDER (MODEL_RUNS below): the pak holds no table (the prefabs are named only by
              steam/scene/StmResident.scn); the id is an ordinal into the prefab folders, fitted by which slots and
              genders each id's records need. Ids 94-112 fit 19 folders in an order that is NOT read: those are in
              EVENT_MODELS, each identified by eye in the viewer, or left out (never shown under a guessed name).
            * a layered record is named by the armour it relates to (`rel`): no layered name text is in the name list.
            * material flags bit 0 = two-sided, bit 1 = cut at Nuki (from the materials' names and bindings).
            * the female face atlas: the face's material file binds m_face000_4set_*; f_face000_4set_* is bound by no
              file read here and is given to the female face by its name.
            * the character creator's rows -- Character Type, the sliders, Skin Tone, Eyelash Length, and how a row's
              value becomes a material's number (Brow Shape, Facial Hair Shape, the Makeup rows): read_face().
  THE SHADERS ARE READ (2026-12-08; Rise-Extract\\CLAUDE.md "The player shaders"): each master material's compiled
            shaders are in the pak (found by the parameter names they hold; disassembled with the Windows SDK's dxc).
            What the page's materials do is the G-buffer pixel shader's own arithmetic (docs/render/piece.js), and so is
            what this build does to a map:
            * THE NORMAL MAP HAS TWO PACKINGS (tex_out 'nrm-oct' / 'nrm-rgb'). PL_Default and its kin hold UseNRRT: 0 =
              the normal is the map's R, G, B and the roughness its A (the *_NRMR files); 1 = the *_NRRT packing, which
              the skin and the face always use: a = G * 2 - 1, b = A * 2 - 1, each squared with its sign kept,
              x = (a + b) / 2, y = (a - b) / 2, z = 1 - |x| - |y|, normalised (R roughness, B translucency). The eye's
              NormalRoughnessMap is R, G, B. The bitangent is normal x tangent, turned by the tangent's sign -- glTF's
              own rule, so the maps are written as ordinary tangent normal maps with no flip.
              (Before this date the build took x from A and y from G for every map: wrong for both packings.)
            * the roughness, metal, translucency and emissive are read too and NOT YET BOUND (the task board).

OUTPUT
  docs/armor.json   { armor: {slot: [{id, name, rar, model, f, m, lay?}]}, pieces: {key: {glb, tris, joints}},
                      chars: {f|m: {face, eyes, hair}}, inner, aim, bones, poses, _about }
  docs/models/<g>/<key>.glb   LOD 0 of one model. Bone nodes are named "<index>:<gid>" with a "<index>:<gid>_s" leaf the
                    skin binds (the shared base's contract, docs/base/render/skeleton.js); gid = the bone NAME's place in
                    armor.json `bones` (the game joins models by bone name). Mesh nodes g<group>_m<k>, extras {group,
                    material}. No images inside: each material's extras name its maps in docs/tex.
  docs/tex/<hash>.webp        one per (map, use): albedo (RGB, or RGBA where the material is cut), normal (either of
                    the game's two packings rewritten as an ordinary tangent normal map), cmm (the dye mask, R and G).
                    A full build removes the maps no model names any more.
  Rise-Extract\\notes\\player_materials.txt   every master material met, with its count, flags and texture slots.
"""
import hashlib, json, os, struct, sys, time
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
EXTRACT = os.path.dirname(REPO)
sys.path.insert(0, os.path.join(EXTRACT, 'tools'))
import numpy as np                                        # noqa: E402
from PIL import Image                                     # noqa: E402
import mdf2, msg, rsz, tex                                # noqa: E402
from mesh import Mesh                                     # noqa: E402
from convert import Gltf, bone_trs, merge_influences     # noqa: E402
sys.path.insert(0, HERE)
import build_poses                                       # noqa: E402

RAW = os.path.join(EXTRACT, 'raw')
NOTES = os.path.join(EXTRACT, 'notes')
DOCS = os.path.join(REPO, 'docs')
TEX = os.path.join(DOCS, 'tex')
MESH_VER, MDF_VER, TEX_VER = '2109148288', '23', '28'
SLOTS = ['helm', 'body', 'arm', 'wst', 'leg']
GENDERS = ['f', 'm']
# the armour id's slot nibbles (id >> 20) and the layered id's (id >> 12), with the name files' own words
SLOT_OF = {0x0C1: ('helm', 'Head'), 0x0C2: ('body', 'Chest'), 0x0C3: ('arm', 'Arm'), 0x0C4: ('wst', 'Waist'),
           0x0C5: ('leg', 'Leg')}
INNER = 501            # the folder drawn under an empty slot (INFERRED: body / arm / wst / leg, no helm, worn by no record)
# the bones every body, face and hairstyle shares, first, so their ids never move when a model adds a name
CORE_BONES = ['Root', 'Cog', 'Waist_00', 'Spine_00', 'Spine_01', 'Neck_00', 'Head_00']

# MODEL id -> MODEL FOLDER (INFERRED, see the docstring). Runs of (first id, [folder numbers]); the ids between runs
# (80, 82, 91-93) are worn by no record. Ids 94-112: EVENT_MODELS.
MODEL_RUNS = None      # filled by model_folders() from the prefab folders that exist
# THE EVENT BLOCK, model ids 94-112 <-> folders pl267-pl272, pl276-pl288 (19 and 19): the same slot / gender patterns on
# both sides but NOT in order (id 94 is a full set, pl267 a helm alone). Placed here: only what is certain by eye in the
# viewer (window.__view.dev, 2026-12-07) or by a pattern only one folder has. The rest are listed by folder, unnamed
# (build_armor `unplaced`), and their records are left out -- never shown under a guessed model.
EVENT_MODELS = {95: 272,    # Kamurai: the straw hat and kimono (by eye)
                97: 277,    # Diver: the wetsuit and mask (by eye)
                107: 270,   # Felyne Stealth Hood: the cat-eared hood (by eye)
                112: 271}   # the one body + arms model; its records have no name
EVENT_FOLDERS = [267, 268, 269, 270, 271, 272, 276, 277, 278, 279, 280, 281, 282, 283, 284, 285, 286, 287, 288]


def raw_path(rel):
    return os.path.join(RAW, rel.replace('/', os.sep))


# ---- the tables -----------------------------------------------------------------------------------------------------

def hsv_rgb(c):
    """the creator's colour (Hue 0-360, Saturation 0-100, Contrast 0-100: its own three sliders) -> r, g, b in 0-1.
    Contrast is read as HSV's value (INFERRED; it reproduces the face material's Eye_Color from the first preset)."""
    import colorsys
    return colorsys.hsv_to_rgb((c[0] % 360) / 360.0, c[1] / 100.0, c[2] / 100.0)


def read_presets():
    """data/Define/Charamake/CharamakePlayerPresetData.user.2 -> [30 Character Types][5 Face Types] of the creator's
    own values. NO SCHEMA IS READ: the file is 30 x 2,052 bytes, each 5 records of 356 bytes (89 four-byte fields) +
    two lists of float pairs (not decoded) + the preset's references to them (READ: the period, the references).
    THE FIELDS are named by the creator's menu, in its order (INFERRED: Message/Other_Msg/CharaMake_Menu Me_031-Me_087
    list exactly these rows in this order, the floats and counts fall where the menu has sliders and types, and each
    Color is three integers in the ranges of the creator's Hue / Saturation / Contrast sliders):
      0-4   Face Shape: Cheek Size, Chin Length, Chin Position, Chin Width, Jaw Width          (floats)
      5-6   Skin Tone: the palette's X, Y        7 Age    8 Muscle Definition
      9     Hairstyle    10-12 Hair Color        13 Brow Shape    14-16 Brow Color
      17-19 Brow Depth, Width, Position          20-26 Upper Eyelids .. Eye Size
      27-29 Pupil Color (Right)  30-32 (Left)    33 Eyelash Length    34-36 Eyelash Color
      37-43 Nose (7)   44-48 Mouth (5)           49 Facial Hair Shape  50-52 Facial Hair Color
      53-88 Makeup 1-3: Type, Vertical / Horizontal Position, Vertical / Horizontal Size, Color, Glossy, Metallic,
            Transparent, Luminous
    What the Hairstyle number indexes is not read. Which Character Types belong to which body type: read_face().
    THE 27 SLIDERS (SLIDER_FIELDS, in the menu's order) are each record's `sl`.
    THE TWO LISTS AFTER THE RECORDS (READ, 2026-12-08): 60 floats = 30 pairs. Pairs 4-29 are a low and a high for 26
    of the 27 sliders, in the same order (Eye Size, the one that runs 0..1, has none): of the 3,900 values of the 150
    records, 3,899 lie inside their pair and 567 sit exactly on one end; one lies outside (preset 28's third record,
    Brow Width 0.8 against 0.7). The build asserts that count. INFERRED: they are the limits of that Character Type's
    sliders in the creator. Pairs 0-3 are zeros (not read). -> (the presets, [30][27] limits: [low, high] or None)."""
    b = open(raw_path('data/Define/Charamake/CharamakePlayerPresetData.user.2'), 'rb').read()
    r = rsz.user(b)
    d = b[r.data:]
    n, per, rec = 30, 2052, 356
    assert len(d) >= n * per and struct.unpack_from('<8I', d, per - 32) == (5, 1, 2, 3, 4, 5, 6, 7), 'preset layout changed'
    out, limits, outside = [], [], []
    for p in range(n):
        faces = []
        pairs = struct.unpack_from('<60f', d, p * per + 5 * rec)
        lim = [[round(pairs[2 * k], 4), round(pairs[2 * k + 1], 4)] for k in range(4, 30)]
        lim.insert(SLIDER_FIELDS.index(26), None)            # Eye Size has no pair
        limits.append(lim)
        for k in range(5):
            o = p * per + k * rec
            u = struct.unpack_from('<89I', d, o)
            f = struct.unpack_from('<89f', d, o)
            faces.append({'skin': [u[5], u[6]], 'age': round(f[7], 3), 'muscle': round(f[8], 3), 'hairstyle': u[9],
                          'hair': list(u[10:13]), 'brow': u[13], 'browColor': list(u[14:17]),
                          'eyeR': list(u[27:30]), 'eyeL': list(u[30:33]), 'lash': u[33], 'lashColor': list(u[34:37]),
                          'facial': u[49], 'facialColor': list(u[50:53]),
                          # Makeup 1-3: [Type, Vertical Position, Horizontal Position, Vertical Size, Horizontal Size,
                          #              Color (hue, saturation, contrast), Glossy, Metallic, Transparent, Luminous]
                          'makeup': [[u[m], round(f[m + 1], 3), round(f[m + 2], 3), round(f[m + 3], 3), round(f[m + 4], 3),
                                      list(u[m + 5:m + 8])] + [round(f[m + i], 3) for i in (8, 9, 10, 11)]
                                     for m in (53, 65, 77)],
                          'sl': [round(f[i], 4) for i in SLIDER_FIELDS]})
            for mk in faces[-1]['makeup']:
                assert 1 <= mk[0] <= 72 and mk[5][0] <= 360 and max(mk[5][1:]) <= 100 and 0 <= min(mk[6:]) and max(mk[6:]) <= 1, (
                    'preset %d.%d makeup' % (p, k), mk)
            outside += [(p, k, i) for i, (v, lh) in enumerate(zip(faces[-1]['sl'], lim))
                        if lh is not None and not lh[0] - 1e-3 <= v <= lh[1] + 1e-3]
            for key in ('hair', 'browColor', 'eyeR', 'eyeL', 'lashColor', 'facialColor'):
                h, sa, v = faces[-1][key]
                assert h <= 360 and sa <= 100 and v <= 100, ('preset %d.%d %s' % (p, k, key), faces[-1][key])
        out.append(faces)
    assert outside == [(28, 2, 6)], ('the presets no longer lie inside their slider pairs', outside)
    return out, limits


# THE CREATOR'S 27 SLIDERS: a preset record's field, the menu row that names it (CharaMake_Menu CharMakeMsg_Me_NNN) and
# the menu group's row. THE FACE'S SHAPE PAIRS (pl_face000.mesh's blend shapes, <name>_Plus / <name>_Minus) by their
# NAMES against the rows' (INFERRED; each shape was measured and moves what its row says, 2026-12-08: jaw_Y_Plus lowers
# the chin, jaw_Z the chin forward, chin_Wide / jaw_Wide outward, nose_Hight the nose forward, nose_Y up, nose_Bridge
# its sides outward, nose_Bridge_Z forward, nose_Top_Y the tip up, nose_Wing_Wide / _Y the nostrils, lip_Plus thicker).
# A row without a shape is one the game moves by the face's bones (L / R_Make_Eye, Make_Mouth, the brows; how far a
# unit moves them is in no file read) -- its value is carried, nothing draws it.
SLIDERS = [(0, 31, 16, 'cheek_FoS'), (1, 32, 16, 'jaw_Y'), (2, 33, 16, 'jaw_Z'), (3, 34, 16, 'chin_Wide'), (4, 35, 16, 'jaw_Wide'),
           (17, 43, 19, None), (18, 44, 19, None), (19, 45, 19, None),
           (20, 46, 20, None), (21, 47, 20, None), (22, 48, 20, None), (23, 49, 20, None), (24, 50, 20, None),
           (25, 51, 20, None), (26, 52, 20, None),
           (37, 56, 21, 'nose_Hight'), (38, 57, 21, 'nose_Y'), (39, 58, 21, 'nose_Bridge_Z'), (40, 59, 21, 'nose_Top_Y'),
           (41, 60, 21, 'nose_Bridge'), (42, 61, 21, 'nose_Wing_Wide'), (43, 62, 21, 'nose_Wing_Y'),
           (44, 63, 22, None), (45, 64, 22, None), (46, 65, 22, None), (47, 66, 22, None), (48, 67, 22, 'lip')]
SLIDER_FIELDS = [x[0] for x in SLIDERS]


def read_face(shapes, face_mat, limits, force):
    """THE FACE'S CHARACTER TYPES, SLIDERS AND MAPS -> armor.json `face`.

    READ: pl_face000.mesh has 56 blend shapes (tools/mesh.py): 13 pairs <name>_Plus / _Minus, then 30 named m_face000-009,
    f__face000-009, m_face010-014, f__face010-014. The face prefab's own .user (player/face_data/PlayerUserDataCharaMake)
    holds 30 instances of two ints, (27, 26) .. (56, 55): the second is a shape's index, 26-55 in order (asserted), and
    two lists of 30 floats (0.8 - 1.2; not read: the prefab also names the eyes' Eye_Hilight_Rate).
    INFERRED: those 30 are the creator's Character Types in its order, a type's body type is its shape's first letter
    (so each body type has 15: the first ten of its own, then five), and preset p of CharamakePlayerPresetData is type p
    (the same 10 / 10 / 5 / 5: facial hair is only in presets of the 'm' places). m_face000 moves nothing: the mesh as
    stored is the first male face.
    THE SKIN TONE: the face material binds SkinMap (MasterMaterial/Textures/skin_BM, 256 x 256, white in its first
    corner) and holds Skin_U / Skin_V; a preset holds Skin Tone as two integers 0-255. INFERRED: the tone is that map's
    texel at (X, Y) / 255 and multiplies the skin's colour map (white = the map as painted; most presets hold 0, 0).
    THE EYELASHES: eyelash_ALP holds three bands of lashes, long, medium, short from the top; the lash meshes' UVs lie on
    the middle one and the material's EyelashMapNum is 2 (READ, the Eyelash shader: band = EyelashMapNum - 1, counted
    from the top); a preset's Eyelash Length is 1-3 and the menu's words are Short, Normal, Long (Me_190-192).
    INFERRED: Length 1 / 2 / 3 = the bottom / middle / top band, by what the bands show.

    THE SKIN TONE, AGE AND MUSCLE DEFINITION ARE READ FROM THE SHADERS (PL_EditFace, PL_Skin; docs/render/piece.js has
    the arithmetic): the tone map is sampled at max(Skin_U, 0.1) * 0.99, max(Skin_V, 0.1) * 0.99 and multiplies the
    colour map together with a constant 1.19718, 1.34921, 1.41667 -- so the map's light corner leaves the skin as
    painted. INFERRED: Skin_U / Skin_V = the preset's Skin Tone X / Y over 255.

    THE EYEBROWS, FACIAL HAIR AND MAKEUP (2026-12-08). READ from the PL_EditFace shader -- where a cell of each map
    lands on the face's UVs, which channel is which, the order they are laid down (docs/render/piece.js FACE_MAP):
      eyebrow     2 x 8 cells of brow pairs; R = cover and G = shade of one set (16 designs), B / A of a second set
                  (10 designs: the material's useAreaBA picks it); cell = MayuMapNum - 1; nothing above MayuMapNum 16
      beard       4 x 7 cells, the first empty; R = cover, G = shade (times BeardColor), B = added light; cell =
                  BeardMapNum - 1
      face_paint  6 x 6 cells; R = cover and G = shade of numbers 1-36, B = cover of 37-72 (cell = number - 37, no
                  shade); numbers 19-24 (the map's fourth row, the one with a shade) are laid over the eyebrows, the
                  others under. A_/B_/C_PaintMapScale and _Offset place a cell: 3 and 0.5 in the file = a cell half
                  the face's UV square wide, centred.
    INFERRED -- how a creator row's value becomes the material's number (that is the game's code, in no file read):
      Brow Shape v: 1-16 = MayuMapNum v; 17 and up = the second set, MayuMapNum v - 16 with useAreaBA 1. The 26 designs
                  are then values 1-26; the presets hold 0-27, 0 / 26 / 27 once each (0 is passed as it is: the
                  shader's own arithmetic wraps it onto the last cell). By which values the male and the female
                  presets favour, value 1 = the first cell fits better than value 0 = the first cell.
      Facial Hair Shape v = BeardMapNum v (1 = the empty cell: every female preset holds 1).
      Makeup Type v = *_PaintMapNum v (1 = the empty cell: the presets' unused rows hold 1); Vertical / Horizontal
                  Position = _Offset_Y / _X as they are (the presets' eye designs sit at 0.71, which the shader puts
                  on the eyes; lips at 0.3); Vertical / Horizontal Size x 2 = _Scale_Y / _X (by the fit, docs/app.js
                  PAINT_SIZE: at the file's own 3 every design is half as large again as the face's features; at 2
                  the lip designs cover the lips and the eyeliner runs along the eyelid); Color and Transparent = _PaintColor's colour and alpha (1 in the file and in most
                  presets); Glossy = 1 - _Paint_Roughness, Metallic = _Paint_Metal, Luminous = _Paint_Emissive (0.5,
                  0, 0 in the file and in most presets)."""
    b = open(raw_path('player/face_data/PlayerUserDataCharaMake.user.2'), 'rb').read()
    r = rsz.user(b)
    pairs = struct.unpack_from('<60I', b, r.data)
    assert len(shapes) == 56 and pairs == tuple(v for i in range(30) for v in (27 + i, 26 + i)), 'the face type table changed'
    types = {g: [] for g in GENDERS}
    for i in range(30):
        name = shapes[26 + i]
        assert name[0] in types and 'face' in name, name
        types[name[0]].append({'shape': 26 + i, 'preset': i, 'name': name})
    t = msg.table(open(raw_path('Message/Other_Msg/CharaMake_Menu.msg.539100710'), 'rb').read())
    word = lambda n: t['CharMakeMsg_Me_%03d' % n].strip()
    sliders = []
    for field, row, group, shape in SLIDERS:
        e = {'label': word(row), 'group': word(group)}
        if shape:
            e['plus'], e['minus'] = shapes.index(shape + '_Plus'), shapes.index(shape + '_Minus')
        sliders.append(e)
    im, _ = tex.decode(tex_src(face_mat['textures']['SkinMap']))
    assert im.size == (256, 256) and im.convert('RGB').getpixel((0, 0)) == (255, 255, 255), 'the skin tone map changed'
    skin = save_webp(im.convert('RGB'), 'skin_BM.webp', force, lossless=True)
    # THE OVERLAY MAPS, as the files hold them, and the numbers that draw something (a cell with any cover)
    ft, fp = face_mat['textures'], face_mat['props']

    def grid(path, cols, rows, ch):
        a = np.asarray(tex.decode(tex_src(path))[0].convert('RGBA'))
        h, w = a.shape[0] // rows, a.shape[1] // cols
        return a, [int(a[r * h:(r + 1) * h, c * w:(c + 1) * w, ch].max()) > 25 for r in range(rows) for c in range(cols)]
    a, set1 = grid(ft['FaceMayuMap'], 2, 8, 0)
    _, set2 = grid(ft['FaceMayuMap'], 2, 8, 2)
    n2 = sum(set2)
    assert all(set1) and all(set2[:n2]) and not any(set2[n2:]), 'the eyebrow map is laid out another way'
    # the eyebrow map's two sets one over the other (R = cover, G = shade): no alpha channel for a browser to multiply in
    brow = save_webp(Image.fromarray(np.concatenate([np.dstack([a[..., 0], a[..., 1], a[..., 0] * 0]),
                                                     np.dstack([a[..., 2], a[..., 3], a[..., 0] * 0])], 0), 'RGB'),
                     'eyebrow.webp', force, lossless=True)
    a, cells = grid(ft['BeardMap'], 4, 7, 0)
    assert not cells[0], 'the beard map no longer starts on an empty cell'
    beards = [i + 1 for i, c in enumerate(cells) if c or i == 0]
    beard = save_webp(Image.fromarray(a[..., :3], 'RGB'), 'beard.webp', force, lossless=True)
    a, cells = grid(ft['FacePaintMap'], 6, 6, 0)
    _, cells2 = grid(ft['FacePaintMap'], 6, 6, 2)
    assert not cells[0], 'the makeup map no longer starts on an empty cell'
    paints = [i + 1 for i, c in enumerate(cells + cells2) if c or i == 0]
    paint = save_webp(Image.fromarray(a[..., :3], 'RGB'), 'face_paint.webp', force, lossless=True)
    f1 = lambda k: round(float(fp[k][0]), 4)
    return {'types': types, 'sliders': sliders, 'limits': limits, 'skin': skin,
            'maps': {'brow': brow, 'beard': beard, 'paint': paint},
            'brows': len(set1) + n2, 'beards': beards, 'paints': paints,
            # the face material's own numbers (what the file holds for each)
            'mat': {'browNum': f1('MayuMapNum'), 'browScale': f1('MayuMapScale'),
                    'browColor': [round(float(c), 4) for c in fp['MayuMapcolor'][:4]],
                    'beardNum': f1('BeardMapNum'), 'beardColor': [round(float(c), 4) for c in fp['BeardColor'][:4]],
                    'paintNum': f1('A_PaintMapNum'), 'paintScale': [f1('A_PaintMapScale_X'), f1('A_PaintMapScale_Y')],
                    'paintOffset': [f1('A_PaintMapOffset_X'), f1('A_PaintMapOffset_Y')],
                    'paintColor': [round(float(c), 4) for c in fp['A_PaintColor'][:4]],
                    'paintRough': f1('A_Paint_Roughness'), 'paintMetal': f1('A_Paint_Metal'),
                    'paintEmissive': f1('A_Paint_Emissive')},
            'skinUV': [round(float(face_mat['props']['Skin_U'][0]), 4), round(float(face_mat['props']['Skin_V'][0]), 4)],
            'age': round(float(face_mat['props']['Face_age_Blend'][0]), 4),
            'muscle': round(float(face_mat['props']['Face_Muscle_Blend'][0]), 4),
            'lash': [word(190), word(191), word(192)],
            'words': dict({k: word(n) for k, n in (('ctype', 28), ('ftype', 29), ('skin', 36), ('age', 37), ('muscle', 38),
                                                   ('lash', 54), ('lashColor', 55), ('x', 106), ('y', 107),
                                                   ('brows', 19), ('brow', 41), ('browColor', 42),
                                                   ('facialGroup', 23), ('facial', 68), ('facialColor', 69),
                                                   ('type', 70), ('v', 71), ('h', 72), ('vs', 73), ('hs', 74),
                                                   ('color', 75), ('glossy', 175), ('metallic', 176),
                                                   ('transparent', 177), ('luminous', 178))},
                          makeup=[word(24), word(25), word(26)])}


# the helm file's classes, NAMED BY THEIR HASHES (a type hash is murmur3 of the class's name: tools/rsz.py; the names
# were found by hashing guesses built on the root classes the files are called after, 2026-12-08)
HELM_HAIR = 0x171c076a        # snow.player.PlayerUserDataPartsHelm.HairInfo
HELM_FACE = 0x78f9b9b9        # snow.player.PlayerUserDataPartsHelm.FaceInfo
HELM_ROOT = 0x3ea836d2        # snow.player.PlayerUserDataPartsHelm


def read_helm_hair(models, hairs):
    """HOW EACH HELM WEARS THE HEAD -> ({helm key: [one entry per hairstyle of `hairs`]}, {helm key: FaceInfo bits},
    {helm key: record count} for the files left out).

    READ: a helm's prefab names a .user file beside its mesh (player/mod/<g>/plNNN/<g>_helmNNN.user), a
    snow.player.PlayerUserDataPartsHelm (the class names by their hashes, above). It holds
      * one HairInfo per hairstyle -- a list of five floats, an int and TWO bools -- 62 of them in 477 of the 486
        files, and the game has 62 hairstyle models (33 m_hair, 29 f_hair);
      * one FaceInfo -- two bools -- for the helm as a whole;
      * a list of PlayerUserDataPartsHair.ChainChange (empty but in f_helm603 / 604: the class the hair files hold,
        a tail bone's placement per motion; not read into the page).
    (Until 2026-12-08 the FaceInfo's two bools were read as a third and fourth bool of the LAST hair record: bools
    carry no padding, so they follow it directly. That is why "bool 3" was only ever set on the last hairstyle.)
    A hairstyle's mesh has five blend shapes (front, top, middle, under, ex by their names: tools/mesh.py), and the
    62nd model has none.
    INFERRED:
      * FaceInfo's FIRST bool = the head is not drawn under this helm, neither the face nor the hair. It is set in 98
        files, all helms and masks that close over the whole head (Hoplite's Helm, Kushala Glare, the male Rathalos
        Helm, the Bullfango / Gargwa / Cohoot masks, the wolf's head pl260 ...); 41 of them hide no hairstyle, or only
        some, in their HairInfo, and drawn by those the hair stands through the closed helm on every side -- so the
        one flag is what takes the hair away as well. Seen in the page: with it, Hoplite's Helm no longer has the
        face in its visor, nor pl260 the head out of its back;
      * the five floats are the weights of that hairstyle's five shapes, in order (five and five; they run 0..1
        mostly, to 10 at most; the shapes move the hair inward and upward, under a helm);
      * the records are in the order m_hair000.. then f_hair000..: the one hairstyle without shapes (m_hair002, the
        third file) has weights in 6 of the files at its place and the others in 51-214; so both body types have
        all 62 hairstyles (each gender's helm file holds all 62);
      * HairInfo's first bool hides the hairstyle: set on every record of the hoods that leave the face open (the
        Felyne Stealth Hood, 62 of 62).
    NOT READ, AND NOT ACTED ON (what they do is in the game's code, which is not readable):
      * HairInfo's int: -1, or 1 on 2,698 records of 174 helms (once each 2, 10, -11: typed by hand). It is on the
        helms that close over the crown, for the fuller hairstyles (never the short male ones 0-5, 7, 8, 12-16),
        and those records hold tuned weights more often than the others (89 % against 51 %), so it works WITH the
        weights. Drawn by their weights alone, about half of those hairstyles still stand through the helm's top
        (Chainmail Headgear with f_hair002, 004, 005), which twice the weights mostly cures -- so the int very
        likely makes the hair fit, by a rule not read. It is NOT another hairstyle's number (m_hair001 with those
        records' weights fits worse, and three records of the open Kamura Head Scarf hold it), not a mesh group,
        not the hair's physics (hairstyles without a chain hold it);
      * HairInfo's second bool: set with the first on 85 % of the hidden records, and on shown ones with heavier
        under / middle weights. It is set as often on the hairstyles without a tail as on the 21 with one (their
        mesh group 1), so it is NOT a tail's switch; the hair's shader has no cut-out for it either (PL_Hair's Nuki
        and Dissolve are an alpha test and a whole-material fade: notes\\shaders);
      * FaceInfo's second bool: three male files (Bombadgy Mask, pl276, Ran Page Face: whole mascot heads).
    A HAIRSTYLE'S TAIL OR ORNAMENT (mesh group 1) has no field of its own in these files: where the hairstyle is
    drawn, it is drawn with it. Most of the tails that stood through helms in the page were on the helms FaceInfo
    takes the whole head from.
    A hair entry is 0 (nothing set: the hairstyle as it is) or [bools as bits 0-1, the int, weights...] with the
    weights' trailing zeros left off; a FaceInfo is its bools as bits 0-1, kept only where one is set. A file with
    another count of records (9 files hold 32, by which list is not known) is left out, so its helm draws the head
    and the hairstyle as they are."""
    out, faces, skipped = {}, {}, {}
    for key, rec in sorted(models.items()):
        if not key.endswith('_helm') or 'user' not in rec:
            continue
        p = raw_path(rec['user']) + '.2'
        if not os.path.exists(p):
            continue
        b = open(p, 'rb').read()
        r = rsz.user(b)
        o, recs = r.data, []
        types = [h for h, _ in r.types[1:]]
        for h in types:
            if h != HELM_HAIR:
                break
            o += -o % 4
            n, = struct.unpack_from('<I', b, o)
            w = [round(x, 4) for x in struct.unpack_from('<%df' % n, b, o + 4)]
            k, b0, b1 = struct.unpack_from('<i2B', b, o + 4 + 4 * n)
            assert n <= 5 and max(b0, b1) <= 1, (key, n, b0, b1)
            o += 10 + 4 * n
            while w and w[-1] == 0:
                w.pop()
            bits = b0 | b1 << 1
            recs.append(0 if not bits and k == -1 and not w else [bits, k] + w)
        # the FaceInfo follows the last HairInfo with no padding, and the root's list begins on the next 4
        assert types[len(recs)] == HELM_FACE and types[-1] == HELM_ROOT, (key, ['%08x' % h for h in types[len(recs):]][:4])
        f0, f1 = struct.unpack_from('<2B', b, o)
        assert max(f0, f1) <= 1, (key, f0, f1)
        if len(recs) != len(hairs):
            skipped[key] = len(recs)
            continue
        out[key] = recs
        if f0 or f1:
            faces[key] = f0 | f1 << 1
    return out, faces, skipped


def read_face_change(models):
    """THE HEAD PIECES THAT COME WITH A FACE OF THEIR OWN -> {helm key (both genders'): the face's key}.
    READ: player/UserData/PlayerUserDataFaceChangeEquip holds six records of (model id, face id, bool): model ids
    225-230 with face ids 12-17. By the model-id rule (model_folders) those are folders pl407-pl412, whose head pieces
    the name table calls "Fiorayne Face", "Utsushi Face", "Arlow Face", "Hinoa Face", "Minoto Face" (and one unnamed):
    the file's name and those names agree, which also bears the rule out at this end of the table. Six face prefabs
    stand beside the hunter's, player/prefab/mod/face/face_nn_00 .. 05, each naming a face model of its own (an NPC's:
    npc501, pl408's m_face408, npc605, npc002, npc102, npc303) and a PlayerUserDataCharaMakeNN_0n.user (two floats, not
    read).
    INFERRED: face id 12 + n is face_nn_0n, and the game draws that face in place of the hunter's under the piece.
    Four of the six pairs are borne out by the files' own names: pl408's head piece and m_face408 share a folder, and
    the head pieces of pl410, pl411 and pl412 name their hair materials npc002, npc102 and npc303 -- the NPCs of
    face_nn_03, 04 and 05. The other two (pl407 with npc501's face, pl409 with npc605's) follow the same order. The
    bool (1 for the four women) is not used."""
    b = open(raw_path('player/UserData/PlayerUserDataFaceChangeEquip.user.2'), 'rb').read()
    r = rsz.user(b)
    n = sum(1 for h, _ in r.types if h == 0xcc11d76f)
    assert n and len(b) - r.data == 12 * n + 4 + 4 * n, 'PlayerUserDataFaceChangeEquip is another shape'
    folder = model_folders(models)
    out = {}
    for i in range(n):
        model, face, flag = struct.unpack_from('<III', b, r.data + 12 * i)
        key = 'face_nn_%02d' % (face - 12)
        assert key in models, ('a face id without a face prefab', face)
        if model in folder:
            for g in GENDERS:
                out['%s_pl%03d_helm' % (g, folder[model])] = key
    return out


def read_tables():
    d = 'data/Define/Player/Armor/'

    def load(name, schemas):
        b = open(raw_path(d + name + '.user.2'), 'rb').read()
        r = rsz.user(b)
        o = rsz.parse(r, {rsz.type_hash(k): v for k, v in schemas.items()})
        assert r.end == len(b), (name, r.end, len(b))
        return [x for x in o[1:] if 'id' in x]

    base = load('ArmorBaseData', {
        'snow.data.ArmorBaseUserData.Param': lambda q: dict(
            id=q.u32(), valid=q.bool(), series=q.i32(), sort=q.u32(), model=q.u32(), rare=q.i32(), value=q.u32(),
            buy=q.u32(), sex=q.i32(), sym1=q.bool(), sym2=q.bool(), defv=q.i32(), res=[q.i32() for _ in range(5)],
            buildup=q.i32(), buff=q.i32(), deco=q.list(q.u32), skills=q.list(q.u8), lv=q.list(q.i32), exid=q.u32(),
            ctab=q.u32(), ccost=q.u32()),
        'snow.data.ArmorBaseUserData': lambda q: dict(param=q.list(q.u32))})
    over = load('PlOverwearBaseData', {
        'snow.equip.PlOverwearBaseUserData.Param': lambda q: dict(
            id=q.u32(), valid=q.bool(), rel=q.u32(), series=q.i32(), sort=q.u32(), model=q.u32(), rare=q.i32(),
            value=q.u32(), a=q.i32(), sex=q.i32(), b1=q.bool(), b2=q.bool()),
        'snow.equip.PlOverwearBaseUserData': lambda q: dict(param=q.list(q.u32))})
    names = {}
    for _, word in SLOT_OF.values():
        for suf in ('', '_MR'):
            names.update(msg.table(open(raw_path('%s%s/A_%s_Name%s.msg.539100710' % (d, word, word, suf)), 'rb').read()))
    return base, over, names


def text_name(s):
    """a name as the page shows it, or None for a blank / rejected one"""
    if not s or '#Rejected#' in s or '<COLOR' in s:
        return None
    s = ' '.join(s.replace('\r', ' ').replace('\n', ' ').split())
    return s or None


def model_folders(models):
    """model id -> folder number (docstring: INFERRED). The id is an ordinal into the armour folders -- every folder
    with a mesh or a prefab (extract_player.py takes both) -- in the runs below; ids 80, 82, 91-93 are worn by nothing."""
    folders = sorted({int(k.split('_')[1][2:]) for k in models if '_pl' in k})
    out = {}
    low = [n for n in folders if n <= 255]                    # ids 0-79
    for i, n in enumerate(low):
        out[i] = n
    out[81] = 257
    for i, n in enumerate(range(259, 267)):                   # 83-90
        out[83 + i] = n
    run = [n for n in folders if 289 <= n <= 293 or 300 <= n <= 412]
    for i, n in enumerate(run):                               # 113-230
        out[113 + i] = n
    for i, n in enumerate(range(413, 437)):                   # 231-254
        out[231 + i] = n
    for i, n in enumerate((501, 504, 505, 506, 507, 508)):    # 255-260
        out[255 + i] = n
    out.update(EVENT_MODELS)
    assert len(low) == 80 and len(run) == 118, (len(low), len(run))
    return {k: v for k, v in out.items() if v in folders}


def build_armor(models):
    base, over, names = read_tables()
    folder = model_folders(models)
    armor = {s: [] for s in SLOTS}
    held = Counter()
    seen = defaultdict(set)            # slot -> the (f, m) looks a base record already draws

    def keys(slot, mid, sex):
        n = folder.get(mid)
        if n is None:
            return None, None
        f = 'f_pl%03d_%s' % (n, slot) if sex in (1, 2) else None
        m = 'm_pl%03d_%s' % (n, slot) if sex in (0, 2) else None
        return (f if f in models else None), (m if m in models else None)

    by_id = {}
    for x in base:
        slot, word = SLOT_OF[x['id'] >> 20]
        i = x['id'] & 0xFFFFF
        name = text_name(names.get('A_%s_%03d_Name' % (word, i)))
        by_id[x['id']] = name
        if not x['valid'] or not name:
            continue
        f, m = keys(slot, x['model'], x['sex'])
        if not (f or m):
            held[(x['model'], 'no model folder' if x['model'] not in folder else 'no prefab for this slot')] += 1
            continue
        armor[slot].append({'id': i + 1, 'name': name, 'rar': x['rare'] + 1, 'model': 'pl%03d' % folder[x['model']],
                            'f': f, 'm': m})
        seen[slot].add((f, m))
    # the layered records that draw a model no armour record draws
    lay_slot = {}
    nib = Counter(x['id'] >> 12 for x in over)
    order = sorted(nib)                 # the five slot values, in the armour's own order (head, chest, arm, waist, leg)
    if len(order) == 5:
        lay_slot = dict(zip(order, SLOTS))
    layered = 0
    for x in over:
        slot = lay_slot.get(x['id'] >> 12)
        name = by_id.get(x['rel'])
        if not slot or not x['valid'] or not name:
            continue
        f, m = keys(slot, x['model'], x['sex'])
        if not (f or m) or (f, m) in seen[slot]:
            continue
        armor[slot].append({'id': 100000 + (x['id'] & 0xFFF) + 1, 'name': name, 'rar': x['rare'] + 1,
                            'model': 'pl%03d' % folder[x['model']], 'f': f, 'm': m, 'lay': True})
        seen[slot].add((f, m))
        layered += 1
    # the event block's folders no id is placed on: listed by folder, so they can be looked at and identified
    placed = set(folder.values())
    unplaced = [n for n in EVENT_FOLDERS if n not in placed]
    for n in unplaced:
        for slot in SLOTS:
            f, m = ['%s_pl%03d_%s' % (g, n, slot) for g in GENDERS]
            f, m = (f if f in models else None), (m if m in models else None)
            if f or m:
                armor[slot].append({'id': 200000 + n, 'name': 'Model pl%03d' % n, 'rar': 0, 'model': 'pl%03d' % n,
                                    'f': f, 'm': m, 'unplaced': True})
    return armor, {'records': len(base), 'unplaced folders': unplaced, 'layered records': len(over), 'layered-only looks': layered,
                   'held back': sorted(('model id %d: %s' % k, v) for k, v in held.items())}


# ---- textures -------------------------------------------------------------------------------------------------------

def tex_src(path):
    rel = (path[1:] + '.' + TEX_VER + '.stm') if path.startswith('@') else (path + '.' + TEX_VER)
    return raw_path(rel)


def bound(t, *slots):
    for s in slots:
        p = t.get(s)
        if p and 'null' not in p.lower() and os.path.exists(tex_src(p)):
            return p
    return None


def save_webp(im, name, force, lossless=False):
    out = os.path.join(TEX, name)
    if force or not os.path.exists(out):
        os.makedirs(TEX, exist_ok=True)
        tmp = out + '.%d.tmp' % os.getpid()
        if lossless:
            im.save(tmp, 'WEBP', lossless=True, method=4, exact=True)
        else:
            im.save(tmp, 'WEBP', quality=90, method=4, exact=True)
        try:
            os.replace(tmp, out)
        except PermissionError:          # another worker wrote the same shared map
            if os.path.exists(tmp):
                os.remove(tmp)
    return 'tex/' + name


def quad0(im):
    """the first face of a 2 x 2 atlas"""
    return im.crop((0, 0, im.size[0] // 2, im.size[1] // 2))


def tex_out(kind, path, alpha=None, quad=False, force=False):
    """one map of one use -> docs/tex/<hash>.webp (the name is the use and the source paths)"""
    name = hashlib.md5(('%s|%s|%s|%d' % (kind, path, alpha or '', quad)).encode()).hexdigest()[:16] + '.webp'
    if not force and os.path.exists(os.path.join(TEX, name)):
        return 'tex/' + name
    im, hd = tex.decode(tex_src(path))
    if quad:
        im = quad0(im)
    if kind in ('nrm-oct', 'nrm-rgb'):   # either packing (the module docstring: READ from the shaders) -> x, y, z
        a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255.0
        if kind == 'nrm-oct':
            p, q = a[..., 1] * 2 - 1, a[..., 3] * 2 - 1
            p, q = np.sign(p) * p * p, np.sign(q) * q * q
            x, y = (p + q) * 0.5, (p - q) * 0.5
            z = 1 - np.abs(x) - np.abs(y)
        else:
            x, y, z = a[..., 0] * 2 - 1, a[..., 1] * 2 - 1, a[..., 2] * 2 - 1
        n = np.stack([x, y, z], -1)
        n = n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
        return save_webp(Image.fromarray(((n * 0.5 + 0.5) * 255 + 0.5).astype(np.uint8), 'RGB'), name, force)
    if kind == 'facenrm':                # the face's atlas, still packed: the shader blends its four faces BEFORE it
        a = np.asarray(im.convert('RGBA'))                       # unpacks them. R = the map's G, G = its A, B = its R
        return save_webp(Image.fromarray(np.dstack([a[..., 1], a[..., 3], a[..., 0]]), 'RGB'), name, force, lossless=True)
    if kind == 'rgba':                   # colour and its own alpha (the hair's strands; the eye's iris disc)
        return save_webp(im.convert('RGBA'), name, force)
    if kind == 'lash':                   # an alpha map alone: white, cut by the map
        a = im.convert('L')
        out = Image.new('RGB', a.size, (255, 255, 255))
        out.putalpha(a)
        return save_webp(out, name, force)
    out = im.convert('RGB')
    if alpha:
        a, _ = tex.decode(tex_src(alpha))
        out.putalpha(a.convert('L').resize(out.size, Image.BILINEAR))
    return save_webp(out, name, force)


ALBEDO = ('BaseDielectricMap', 'BaseMetalMap', 'BaseMap', 'BaseAlphaMap', 'FaceBaseMap', 'ALBDmap', 'BaseShiftMap')
NORMAL = ('NRMR_NRRTMap', 'NormalRoughnessMap', 'NormalRoughnessTranslucentMap', 'FaceNormalRoughnessTranslucencyMap',
          'NormalRoughnessCavityMap', 'NRRTMap')
# the master materials whose skin shader is read: colour map x (1.19718, 1.34921, 1.41667) x the tone x Adjuatment_color
SKIN_TYPES = ('PL_Skin', 'PL_Skin_Muscle', 'NPC_Skin')


def normal_kind(mtype, pr, path):
    """which of the two packings a material's normal map is in (the module docstring).
    READ: UseNRRT where the material holds it (PL_Default and its kin; of the 4,856 that do, 4,824 agree with the
    file's own name, *_NRMR / *_NRRT); the skin's and the face's shaders unpack the NRRT way, the eye's the plain way.
    INFERRED for the few others: by the file's name."""
    if 'UseNRRT' in pr:
        return 'nrm-oct' if float(pr['UseNRRT'][0]) >= 0.5 else 'nrm-rgb'
    if mtype in SKIN_TYPES or mtype.startswith('PL_EditFace'):
        return 'nrm-oct'
    if mtype in ('PL_NPC_eye', 'Movie_eye'):
        return 'nrm-rgb'
    return 'nrm-oct' if 'NRRT' in os.path.basename(path).upper() else 'nrm-rgb'


def material(info, variant, force):
    """an mdf2 record -> (glTF material fields, extras). The extras are all the page's material code reads."""
    t, pr, flags = info['textures'], info['props'], info['flags']
    mtype = os.path.basename(info['mmtr'] or '').split('.')[0]
    x = {'mdf': {'type': mtype, 'flags': flags}}
    mat = {'name': info['name'], 'pbrMetallicRoughness': {'metallicFactor': 0.0, 'roughnessFactor': 1.0},
           'doubleSided': bool(flags & 1)}
    cut = bool(flags & 2)
    alb, nrm = bound(t, *ALBEDO), bound(t, *NORMAL)
    face = mtype.startswith('PL_EditFace')
    if face and variant == 'f':
        # the female atlas, by its name (docstring: INFERRED)
        fa, fn = 'player/mod/face/f_face000_4set_ALB.tex', 'player/mod/face/f_face000_4set_NRRT.tex'
        if os.path.exists(tex_src(fa)) and os.path.exists(tex_src(fn)):
            alb, nrm = fa, fn
    if mtype == 'Eyelash':
        am = bound(t, 'AlphaMap')
        if am:
            x['albedo'] = tex_out('lash', am, force=force)
        x['color'] = [round(float(c), 4) for c in pr.get('Eyelash_Color', [0, 0, 0])[:3]]
        x['lashNum'] = int(round(float(pr.get('EyelashMapNum', [2.0])[0])))
    elif alb:
        if mtype in ('PL_Hair', 'PL_NPC_eye'):
            x['albedo'] = tex_out('rgba', alb, force=force)
        else:
            am = bound(t, 'AlphaMap') if cut and float(pr.get('uv1or2_AlphaMap', [0.0])[0]) < 0.5 else None
            # THE FACE: the whole 2 x 2 atlas (extras.atlas); the page blends its four faces (docs/render/piece.js)
            x['albedo'] = tex_out('albedo', alb, alpha=am, force=force)
            if face:
                x['atlas'] = 4
            cut = cut and bool(am)
    else:
        cut = False
    if mtype == 'PL_Hair':
        x['color'] = [round(float(c), 4) for c in pr.get('Hair_Color', [1, 1, 1])[:3]]
    if mtype == 'PL_NPC_eye':
        cut = False
        mk = bound(t, 'Mask')
        if mk:
            x['mask'] = tex_out('albedo', mk, force=force)
        x['color'] = [round(float(c), 4) for c in pr.get('Eye_Color', [1, 1, 1])[:3]]
        x['eyeScale'] = round(float(pr.get('eye_Scale', [1.0])[0]), 4)
    # THE FACE'S NORMAL ATLAS goes out still packed (extras.faceNormal): the shader blends its four faces by Age and
    # Muscle Definition and then unpacks the blend (docs/render/piece.js faceMaterial)
    if nrm and face:
        x['faceNormal'] = tex_out('facenrm', nrm, force=force)
    elif nrm:
        x['normal'] = tex_out(normal_kind(mtype, pr, nrm), nrm, force=force)
    cmm = bound(t, 'UserColorchangeMap')
    if cmm and 'S_col_R' in pr:
        x['cmm'] = tex_out('albedo', cmm, force=force)
        # how much of the mask each region covers (the mean of its red and of its green)
        st = np.asarray(Image.open(os.path.join(DOCS, x['cmm'].replace('/', os.sep))).convert('RGB').resize((64, 64), Image.BOX))
        x['cover'] = [round(float(st[..., 0].mean()) / 255, 4), round(float(st[..., 1].mean()) / 255, 4)]
        x['scol'] = [[round(float(c), 4) for c in pr['S_col_R'][:3]],
                     [round(float(c), 4) for c in pr.get('S_col_G', [1, 1, 1])[:3]]]
    # SKIN: the skin shaders' constant and Adjuatment_color multiply the colour map (extras.skin = that colour's
    # Adjuatment_color); a material that holds Skin_U / Skin_V takes the hunter's Skin Tone too (extras.skinUV). NPC_Skin
    # (teeth, the character head pieces' own skin) holds neither Skin_U nor a tone map, and what the master material
    # falls back on is in no file read: no tone is applied there (INFERRED -- their Adjuatment_color, 1 / 0.87 / 0.86 on
    # most, undoes the constant's tint, which says the tone is white for them).
    if mtype in SKIN_TYPES:
        x['skin'] = [round(float(c), 4) for c in pr.get('Adjuatment_color', [1, 1, 1])[:3]]
    if 'Skin_U' in pr:
        x['skinUV'] = [round(float(pr['Skin_U'][0]), 4), round(float(pr.get('Skin_V', [0.0])[0]), 4)]
    if cut:
        mat['alphaMode'] = 'MASK'
        mat['alphaCutoff'] = round(float(pr.get('Nuki', [0.5])[0]), 4)
    mat['extras'] = x
    return mat, mtype, cut


# ---- models -----------------------------------------------------------------------------------------------------------

_GID = {}


def init(gid):
    _GID.update(gid)


def bone_names(job):
    key, rec = job
    try:
        return key, [b['name'] for b in Mesh(raw_path(rec['mesh']) + '.' + MESH_VER).bones]
    except Exception as e:  # noqa: BLE001
        return key, 'FAIL %s: %s' % (type(e).__name__, e)


def convert(job):
    key, rec, glb_rel, variant, force = job
    try:
        return key, build(rec, os.path.join(DOCS, glb_rel.replace('/', os.sep)), variant, force), glb_rel
    except Exception as e:  # noqa: BLE001
        import traceback
        return key, 'FAIL %s: %s\n%s' % (type(e).__name__, e, traceback.format_exc(limit=3)), glb_rel


def build(rec, glb_path, variant, force):
    m = Mesh(raw_path(rec['mesh']) + '.' + MESH_VER)
    mdf_path = raw_path(rec['mdf2']) + '.' + MDF_VER if rec.get('mdf2') else None
    mats = {r['name']: r for r in mdf2.read(open(mdf_path, 'rb').read())} if mdf_path and os.path.exists(mdf_path) else {}
    nb = len(m.bones)
    g = Gltf('rise-armor-viewer build_viewer.py')
    root = g.node(name='model', children=[])
    g.js['scenes'] = [{'nodes': [root]}]
    skin, joints = None, []
    if nb:
        bone_node, leaf_node = {}, {}
        for i, b in enumerate(m.bones):
            gid = _GID[b['name']]
            bone_node[i] = g.node(name='%d:%d' % (i, gid), **bone_trs(m.local[i]))
            leaf_node[i] = g.node(name='%d:%d_s' % (i, gid))
            g.js['nodes'][bone_node[i]]['children'] = [leaf_node[i]]
            joints.append({'gid': gid, 'leaf': True})
        for i, b in enumerate(m.bones):
            parent = bone_node[b['parent']] if b['parent'] >= 0 else root
            g.js['nodes'][parent]['children'].append(bone_node[i])
        skin = g.add('skins', {'joints': [leaf_node[i] for i in range(nb)],
                               'inverseBindMatrices': g.accessor(m.inv_bind.astype(np.float32).reshape(nb, 16),
                                                                 'MAT4', 5126), 'skeleton': root})
    gl_mat, used, dyes = {}, [], []
    gl_type, scalp = {}, None
    texs = set()
    tris = 0
    subs = [s for gr in m.lods[0]['groups'] for s in gr['subs']]
    # THE BLEND SHAPES (tools/mesh.py blend_shapes), as glTF morph targets on the submeshes they cover. A HAIRSTYLE has
    # five: how a helm presses it down (its first vertices; a tail or an ornament beyond them has none), weighted by
    # the worn helm (armor.json helmHair). THE FACE has 56: the creator's face sliders and its 30 face types (its skin
    # and eyelashes, not its teeth or eyes). Positions only: the shapes' normals are not read.
    shapes = m.blend_shapes()
    s_first, s_end = (shapes[1], shapes[1] + shapes[2].shape[1]) if shapes else (0, 0)
    for k, sm in enumerate(subs):
        v = m.vertices(sm)
        ix = m.indices(sm)
        if 'weights' in v:               # triangles made only of unweighted vertices are not drawn (convert.py's rule)
            dead = v['weights'].sum(1) == 0
            if dead.any():
                tri = ix.reshape(-1, 3)
                ix = tri[~dead[tri].all(1)].reshape(-1)
        if not len(ix):
            continue
        ix = ix.astype(np.uint16) if sm.nv <= 65535 else ix.astype(np.uint32)
        mname = m.materials[sm.material]
        if sm.material not in gl_mat:
            info = mats.get(mname) or {'name': mname, 'textures': {}, 'props': {}, 'flags': 0, 'mmtr': None}
            mat, mtype, cut = material(info, variant, force)
            gl_mat[sm.material] = g.add('materials', mat)
            gl_type[sm.material] = mtype
            # THE SCALP (below): a hairstyle's own colour map, the first of its hair materials'
            if mtype == 'PL_Hair' and scalp is None and 'albedo' in mat['extras']:
                scalp = mat['extras']['albedo']
            texs.update(v for v in mat['extras'].values() if isinstance(v, str) and v.startswith('tex/'))
            if 'cover' in mat['extras']:
                dyes.append((mat['extras'].pop('cover'), mat['extras']['scol']))
            used.append((mtype, info['flags'], tuple(sorted(s for s, p in info['textures'].items()
                                                              if p and 'null' not in p.lower())), cut))
        attrs = {'POSITION': g.accessor(v['pos'].astype(np.float32), 'VEC3', 5126, 34962, minmax=True)}
        if 'nrm' in v:
            n = v['nrm']
            n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-8)
            attrs['NORMAL'] = g.accessor(n.astype(np.float32), 'VEC3', 5126, 34962)
            tg = v['tan'][:, :3]
            tg = tg / np.maximum(np.linalg.norm(tg, axis=1, keepdims=True), 1e-8)
            sgn = np.where(v['tan'][:, 3:4] < 0, -1.0, 1.0)
            attrs['TANGENT'] = g.accessor(np.concatenate([tg, sgn], 1).astype(np.float32), 'VEC4', 5126, 34962)
        if 'uv' in v:
            attrs['TEXCOORD_0'] = g.accessor(v['uv'], 'VEC2', 5126, 34962)
        # THE FACE'S SECOND UV SET (READ, 2026-12-08): the face shader samples its hairline map (haegiwa_ALBA) through
        # it and lays Hair_Color x the map over the skin by the map's alpha. The set is two islands, the left and
        # right sides of the scalp from the forehead round the ear to the nape, in the lower right quarter of the
        # square (0.56-0.97, 0.61-0.99); the rest of the face is one point. Every hairstyle's own colour map
        # (<hair>_ALBA) holds a painted scalp in exactly that quarter (62 of 62: 56-83 % of the islands covered), and
        # the face file binds a black null there. INFERRED: the game binds the worn hairstyle's colour map -- which
        # is what keeps the bare scalp from showing where a helm presses the hair flat (docs/render/piece.js).
        if 'uv2' in v and gl_type.get(sm.material, '').startswith('PL_EditFace'):
            attrs['TEXCOORD_1'] = g.accessor(v['uv2'], 'VEC2', 5126, 34962)
        if skin is not None and 'joints' in v:
            j, w, _, _ = merge_influences(v['joints'], v['weights'])
            ct = 5121 if nb <= 256 else 5123
            jt = np.uint8 if ct == 5121 else np.uint16
            attrs['JOINTS_0'] = g.accessor(j[:, :4].astype(jt), 'VEC4', ct, 34962)
            attrs['WEIGHTS_0'] = g.accessor(w[:, :4], 'VEC4', 5126, 34962)
            if j.shape[1] == 8:
                attrs['JOINTS_1'] = g.accessor(j[:, 4:].astype(jt), 'VEC4', ct, 34962)
                attrs['WEIGHTS_1'] = g.accessor(w[:, 4:], 'VEC4', 5126, 34962)
        prim = {'attributes': attrs, 'material': gl_mat[sm.material],
                'indices': g.accessor(ix, 'SCALAR', 5123 if ix.dtype == np.uint16 else 5125, 34963)}
        name = 'g%03d_m%03d' % (sm.group, k)
        gmesh = {'name': name, 'primitives': [prim]}
        if s_first <= sm.vfirst < s_end:
            assert sm.vfirst + sm.nv <= s_end, 'a submesh only partly covered by the shapes'
            a = sm.vfirst - s_first
            prim['targets'] = [{'POSITION': g.accessor(np.ascontiguousarray(d[a:a + sm.nv]), 'VEC3', 5126,
                                                       34962, minmax=True)} for d in shapes[2]]
            gmesh['weights'] = [0.0] * len(shapes[0])
            gmesh['extras'] = {'targetNames': shapes[0]}
        node = {'name': name, 'mesh': g.add('meshes', gmesh),
                'extras': {'group': sm.group, 'material': mname}}
        if skin is not None:
            node['skin'] = skin
        g.js['nodes'][root]['children'].append(g.node(**node))
        tris += len(ix) // 3
    os.makedirs(os.path.dirname(glb_path), exist_ok=True)
    g.write(glb_path)
    out = {'tris': tris, 'joints': joints, 'used': used, 'groups': sorted({s.group for s in subs}), 'tex': sorted(texs)}
    if shapes is not None:
        out['shapes'] = shapes[0]
    if scalp:
        out['scalp'] = scalp
    if dyes:
        # the piece's dye: the widest coverage of each region over its materials, and the colours of the material whose
        # red region is the widest (a piece's materials hold the same two colours in every file looked at)
        out['dye'] = [max(d[0][0] for d in dyes), max(d[0][1] for d in dyes)]
        out['scol'] = max(dyes, key=lambda d: d[0][0])[1]
    return out


# ---- main -------------------------------------------------------------------------------------------------------------

ABOUT = {
    'source': "Monster Hunter Rise: Sunbreak (Steam), the game's own files, read by Rise-Extract's own tools",
    'armor': "one record per armour piece of ArmorBaseData (id = its index in its slot + 1; name: A_<Slot>_Name; rar: "
             "the record's rarity + 1; f / m: the model each gender draws, by the record's sex field), then the layered "
             "records (PlOverwearBaseData, lay: true) that draw a model no armour record draws, named by the armour "
             "they relate to. `model` is the model FOLDER, INFERRED from the record's model id (no table in the pak). "
             "unplaced: true (rar 0, 'Model plNNN') = a model folder of the event block whose armour is not worked "
             "out; the records that would name it are left out (stats: held back).",
    'pieces': "LOD 0 of each prefab's mesh; joints[i].gid = the place of skin joint i's bone NAME in `bones`",
    'presets': "the character creator's 30 Character Types x 5 Face Types (data/Define/Charamake/CharamakePlayerPresetData): colours as its Hue / Saturation / Contrast sliders; makeup = Makeup 1-3, each [Type, Vertical Position, Horizontal Position, Vertical Size, Horizontal Size, Color, Glossy, Metallic, Transparent, Luminous]; the field names are INFERRED from the creator's menu order (build_viewer.py read_presets). defaults.hair = the first one's Hair Color.",
    'face': "the character creator's face rows (build_viewer.py read_face). types[g] = that body type's 15 Character "
            "Types: the face mesh's blend shape (the face glb's morph target of that index) and its preset "
            "(INFERRED: the face's own .user lists the 30 in the creator's order). sliders = the creator's 27 "
            "sliders in menu order, a preset record's `sl` in the same order; plus / minus = the face's two shapes "
            "for a positive / negative value (matched by name, INFERRED; weight = the value's size), none = a row "
            "the game moves by bones, not drawn. limits[preset] = each slider's [low, high] (the preset file's "
            "own pairs; INFERRED to be that Character Type's slider limits). skin = the Skin Tone map (a preset's "
            "skin [X, Y] over 255 = Skin_U / Skin_V, INFERRED; how the shader samples and applies it is READ: "
            "docs/render/piece.js); skinUV / age / muscle = the face material's own Skin_U / Skin_V, "
            "Face_age_Blend, Face_Muscle_Blend; lash = the Eyelash Length words for 1, 2, 3. maps = the eyebrow "
            "(its two sets one over the other: R cover, G shade), beard and makeup maps as the files hold them; "
            "brows = how many Brow Shapes draw, beards / paints = the Facial Hair Shape / Makeup Type numbers "
            "that draw (1 = none); mat = the face material's own numbers. Where each lands on the face is READ "
            "from the shader; how a creator row becomes a number is INFERRED (build_viewer.py read_face).",
    'chars': "face: the one hunter face (player/mod/face/pl_face000) with each gender's atlas; hair: the 62 hairstyle "
             "prefabs, the same list for both (m_hair in file order, then f_hair: the order of the helms' hair "
             "records, INFERRED). A hairstyle's pieces record has shapes (its five blend shapes' names, the glb's "
             "morph targets), groups (its mesh groups: 0 the hair the shapes cover, 1 a tail or ornament) and scalp "
             "(its own colour map: its lower right quarter is the scalp painted with hair, which the face's shader "
             "lays over the head through the face's second UV set -- READ; that the game binds it is INFERRED).",
    'faceChange': "helm model -> the face drawn in place of the hunter's under it (PlayerUserDataFaceChangeEquip's six "
                  "model ids by the model-id rule; face id 12 + n = the prefab face_nn_0n, INFERRED): pieces "
                  "face_nn_00 .. 05, the character head pieces' own faces.",
    'helmFace': "helm model -> the bools of its file's FaceInfo as bits (only where one is set): bit 0 = the head is "
                "not drawn under this helm, neither the face nor the hair (INFERRED: 98 helms and masks that close over "
                "the whole head); bit 1 is NOT READ (three mascot heads). build_viewer.py read_helm_hair.",
    'helmHair': "per helm model, one entry per hairstyle of chars.hair (the HairInfo records of the helm's own .user "
                "file, a snow.player.PlayerUserDataPartsHelm): 0 = the hairstyle as it is, else [bits, n, w1..w5]: w = "
                "the weights of the hairstyle's five shapes (INFERRED), bit 0 = the hairstyle is not drawn (INFERRED); "
                "bit 1 and n are NOT READ and not acted on (n very likely makes the hair fit a helm that closes over "
                "the crown, by a rule not read; neither is a switch for a hairstyle's tail, its mesh group 1, which "
                "has no field of its own). build_viewer.py read_helm_hair.",
    'inner': "pl501, the model drawn under an empty chest, arms, waist or legs slot (INFERRED: worn by no record)",
    'materials': "extras.mdf.type = the master material; albedo / normal / cmm / mask = its maps in docs/tex (normal: "
                 "either of the game's two packings as an ordinary tangent normal map; the face's faceNormal is its "
                 "atlas still packed); scol = S_col_R, S_col_G (the piece's own two colours, linear); color = "
                 "Hair_Color / Eye_Color / Eyelash_Color; skin = a skin material's Adjuatment_color. How the game's "
                 "shaders combine them is READ from the compiled shaders (docs/render/piece.js).",
}


def main(argv):
    from multiprocessing import Pool
    force = '--force' in argv
    only = [a for a in argv if not a.startswith('--')]
    t0 = time.time()
    models = json.load(open(os.path.join(NOTES, 'player_models.json')))
    models = {k: v for k, v in models.items() if 'mesh' in v}

    # what to build: every armour prefab, every hairstyle, the face once per gender
    jobs = []
    for key, rec in sorted(models.items()):
        if key.startswith('face'):
            # the six faces that come with a head piece (read_face_change); the hunter's own face is built below
            if key.startswith('face_nn_'):
                jobs.append((key, rec, 'models/face/%s.glb' % key, None))
            continue
        g = key[0]
        jobs.append((key, rec, 'models/%s/%s.glb' % (g, key), None))
    for g in GENDERS:
        jobs.append(('face_' + g, models['face_base'], 'models/%s/face_%s.glb' % (g, g), g))
    with Pool(6) as pool:
        names = dict(pool.imap_unordered(bone_names, [(k, r) for k, r, _, _ in jobs], chunksize=16))
    bad = {k: v for k, v in names.items() if isinstance(v, str)}
    if bad:
        print('meshes not read: %d' % len(bad), list(bad.items())[:3])
    allnames = sorted({n for v in names.values() if not isinstance(v, str) for n in v} - set(CORE_BONES))
    bones = CORE_BONES + allnames
    gid = {n: i for i, n in enumerate(bones)}
    print('%d models, %d bone names, %.0f s' % (len(jobs), len(bones), time.time() - t0), flush=True)

    todo = [j + (force,) for j in jobs if j[0] not in bad and (not only or any(j[0].startswith(o) for o in only))]
    pieces, fails, used = {}, [], Counter()
    groups = Counter()
    texs = set()
    with Pool(6, initializer=init, initargs=(gid,)) as pool:
        for i, (key, res, glb_rel) in enumerate(pool.imap_unordered(convert, todo, chunksize=4)):
            if isinstance(res, str):
                fails.append((key, res))
                print(key, res, flush=True)
                continue
            pieces[key] = {'glb': glb_rel, 'tris': res['tris'], 'joints': res['joints']}
            for f_ in ('dye', 'scol', 'shapes'):   # shapes: the blend shapes' names = the glb's morph targets, in order
                if f_ in res:
                    pieces[key][f_] = res[f_]
            if key[1:].startswith('_hair') and 'scalp' in res:
                pieces[key]['scalp'] = res['scalp']      # the map that paints the scalp under this hairstyle
            if key[1:].startswith('_hair'):
                pieces[key]['groups'] = res['groups']
            for u in res['used']:
                used[u] += 1
            texs.update(res['tex'])
            groups[tuple(res['groups'])] += 1
            if i % 200 == 0:
                print(i, key, '%.0f s' % (time.time() - t0), flush=True)
    print('built %d, failed %d, %.0f s' % (len(pieces), len(fails), time.time() - t0), flush=True)
    if only:
        return
    with open(os.path.join(NOTES, 'player_materials.txt'), 'w', encoding='utf-8') as f:
        f.write('count\tmaster material\tflags\tcut\ttexture slots bound\n')
        for (mtype, flags, slots, cut), n in sorted(used.items(), key=lambda kv: (kv[0][0], -kv[1])):
            f.write('%d\t%s\t%x\t%s\t%s\n' % (n, mtype, flags, cut, ' '.join(slots)))
        f.write('\nmesh groups (LOD 0) -> models\n')
        for gset, n in groups.most_common():
            f.write('%d\t%s\n' % (n, list(gset)))
        f.write('\nfailures\n' + '\n'.join('%s\t%s' % kv for kv in fails) + '\n')

    armor, stats = build_armor(pieces)
    chars, inner = {}, {}
    # THE HAIRSTYLES: one list for both body types, the male files then the female ones -- the order of each helm's
    # hair records (read_helm_hair, INFERRED). The creator's own order is not read.
    hairs = sorted(k for k in pieces if k.startswith('m_hair')) + sorted(k for k in pieces if k.startswith('f_hair'))
    helm_hair, helm_face, helm_skipped = read_helm_hair(models, hairs)
    helm_hair = {k: v for k, v in helm_hair.items() if k in pieces}
    helm_face = {k: v for k, v in helm_face.items() if k in pieces}
    face_change = {k: v for k, v in sorted(read_face_change(models).items()) if k in pieces and v in pieces}
    stats['helm hair'] = {'helms read': len(helm_hair), 'hairstyles': len(hairs), 'helms that take the head away': sum(1 for v in helm_face.values() if v & 1),
                          'left out (another record count)': helm_skipped}
    for g in GENDERS:
        chars[g] = {'face': ['face_' + g], 'eyes': [], 'hair': hairs}
        inner[g] = {s: ['%s_pl%03d_%s' % (g, INNER, s)] for s in SLOTS[1:] if '%s_pl%03d_%s' % (g, INNER, s) in pieces}
    # the material files' own colours, for the Hunter panel's Default (sRGB hex of the linear values)
    def hexof(c):
        f = lambda v: v * 12.92 if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055
        return '#' + ''.join('%02x' % int(round(min(1.0, max(0.0, f(float(v)))) * 255)) for v in c[:3])
    fm = {r['name']: r for r in mdf2.read(open(raw_path(models['face_base']['mdf2']) + '.' + MDF_VER, 'rb').read())}
    hm = mdf2.read(open(raw_path(models['f_hair000']['mdf2']) + '.' + MDF_VER, 'rb').read())[0]
    presets, limits = read_presets()
    first = presets[0][0]
    face = read_face(pieces['face_m']['shapes'], fm['Face'], limits, force)
    # THE MAPS NO MODEL NAMES ANY MORE (a full build that read every model): removed, so a changed rule leaves nothing
    texs.update([face['skin']] + list(face['maps'].values()))
    # the weapons' maps are named by another build (scripts/build_weapons.py -> notes/weapon_tex.txt): kept
    wt = os.path.join(NOTES, 'weapon_tex.txt')
    if os.path.exists(wt):
        texs.update(l.strip() for l in open(wt, encoding='utf-8') if l.strip())
    if not fails and len(texs) > 1000:
        stale = [n for n in os.listdir(TEX) if 'tex/' + n not in texs]
        for n in stale:
            os.remove(os.path.join(TEX, n))
        print('docs/tex: %d maps named, %d removed' % (len(texs), len(stale)), flush=True)
    # THE DEFAULT COLOURS: the creator's first preset (Character Type 1, Face Type 1). Its eye colour IS the face
    # material's own Eye_Color (READ: hsv (10, 25, 17) -> 0.17 0.135 0.1275, the file's value, taken as linear), which
    # is what says this record is the one the game starts from and that a creator colour is a linear value. The hair
    # materials' own Hair_Color is white in every file, so the hair takes the same record's Hair Color (INFERRED).
    defaults = {'eye': hexof(fm['EyeR']['props']['Eye_Color']), 'hair': hexof(hsv_rgb(first['hair'])),
                'hairFile': hexof(hm['props']['Hair_Color']), 'lash': hexof(fm['EyelashR']['props']['Eyelash_Color'])}
    assert max(hsv_rgb(first['lashColor'])) == 0 and max(fm['EyelashR']['props']['Eyelash_Color'][:3]) == 0, (
        "the first preset's Eyelash Color is no longer the lash material's own")
    assert max(abs(x - y) for x, y in zip(hsv_rgb(first['eyeR']), fm['EyeR']['props']['Eye_Color'][:3])) < 0.006, (
        "the first preset is no longer the face material's eye colour")
    data = {'version': 1, 'generated': time.strftime('%Y-%m-%d'), '_about': dict(ABOUT, stats=stats),
            'genders': GENDERS, 'slots': SLOTS, 'armor': armor, 'pieces': pieces, 'chars': chars, 'inner': inner,
            'aim': {'head': gid['Head_00'], 'chest': gid['Spine_01']}, 'bones': bones, 'defaults': defaults,
            'presets': presets, 'face': face, 'helmHair': helm_hair, 'helmFace': helm_face, 'faceChange': face_change,
            'poses': build_poses.poses(bones, pieces, force=force)}     # the hunter's motions (scripts/build_poses.py)
    with open(os.path.join(DOCS, 'armor.json'), 'w', encoding='utf-8') as f:
        json.dump(data, f, separators=(',', ':'), ensure_ascii=False)
    print('armor.json:', {s: len(v) for s, v in armor.items()}, 'pieces', len(pieces))
    print(json.dumps(stats, indent=1))


if __name__ == '__main__':
    main(sys.argv[1:])
