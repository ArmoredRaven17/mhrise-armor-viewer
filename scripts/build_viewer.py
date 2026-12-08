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
              file read here and is given to the female face by its name. The atlas is 2 x 2 faces (the shader blends
              them by Face_Muscle_Blend / Face_age_Blend, not read): the FIRST (top left) colour map is the one drawn,
              and the atlas's normal map is not bound at all (material()).
            * how the shaders combine their maps (the dye mask and S_col_R / S_col_G, the eye's Mask and Eye_Color, the
              hair's Hair_Color, the skin map): docs/render/piece.js, each rule marked there.

OUTPUT
  docs/armor.json   { armor: {slot: [{id, name, rar, model, f, m, lay?}]}, pieces: {key: {glb, tris, joints}},
                      chars: {f|m: {face, eyes, hair}}, inner, aim, bones, poses, _about }
  docs/models/<g>/<key>.glb   LOD 0 of one model. Bone nodes are named "<index>:<gid>" with a "<index>:<gid>_s" leaf the
                    skin binds (the shared base's contract, docs/base/render/skeleton.js); gid = the bone NAME's place in
                    armor.json `bones` (the game joins models by bone name). Mesh nodes g<group>_m<k>, extras {group,
                    material}. No images inside: each material's extras name its maps in docs/tex.
  docs/tex/<hash>.webp        one per (map, use): albedo (RGB, or RGBA where the material is cut), normal (the game's
                    A = x, G = y packing rewritten as an ordinary tangent normal map), cmm (the dye mask, R and G).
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
            im.save(tmp, 'WEBP', lossless=True, method=4)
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
    if kind == 'normal':                 # x in A, y in G (Rise-Extract\CLAUDE.md) -> (x, -y, z)
        a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255.0
        x, y = a[..., 3] * 2 - 1, a[..., 1] * 2 - 1
        z = np.sqrt(np.clip(1 - x * x - y * y, 0, 1))
        out = np.stack([x, -y, z], -1) * 0.5 + 0.5
        return save_webp(Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGB'), name, force)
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
    elif alb:
        if mtype in ('PL_Hair', 'PL_NPC_eye'):
            x['albedo'] = tex_out('rgba', alb, force=force)
        else:
            am = bound(t, 'AlphaMap') if cut and float(pr.get('uv1or2_AlphaMap', [0.0])[0]) < 0.5 else None
            x['albedo'] = tex_out('albedo', alb, alpha=am, quad=face, force=force)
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
    # THE FACE'S NORMAL MAP IS NOT BOUND (2026-12-07): its atlas is four sculpted reliefs (heavy brows and folds in
    # every quadrant) that the shader blends by Face_Muscle_Blend / Face_age_Blend; that blend is not read, and the
    # first quadrant alone drew a dark, lined face. The face is shaded by its mesh normals.
    if nrm and not face:
        x['normal'] = tex_out('normal', nrm, force=force)
    cmm = bound(t, 'UserColorchangeMap')
    if cmm and 'S_col_R' in pr:
        x['cmm'] = tex_out('albedo', cmm, force=force)
        # how much of the mask each region covers (the mean of its red and of its green)
        st = np.asarray(Image.open(os.path.join(DOCS, x['cmm'].replace('/', os.sep))).convert('RGB').resize((64, 64), Image.BOX))
        x['cover'] = [round(float(st[..., 0].mean()) / 255, 4), round(float(st[..., 1].mean()) / 255, 4)]
        x['scol'] = [[round(float(c), 4) for c in pr['S_col_R'][:3]],
                     [round(float(c), 4) for c in pr.get('S_col_G', [1, 1, 1])[:3]]]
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
    tris = 0
    subs = [s for gr in m.lods[0]['groups'] for s in gr['subs']]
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
        node = {'name': name, 'mesh': g.add('meshes', {'name': name, 'primitives': [prim]}),
                'extras': {'group': sm.group, 'material': mname}}
        if skin is not None:
            node['skin'] = skin
        g.js['nodes'][root]['children'].append(g.node(**node))
        tris += len(ix) // 3
    os.makedirs(os.path.dirname(glb_path), exist_ok=True)
    g.write(glb_path)
    out = {'tris': tris, 'joints': joints, 'used': used, 'groups': sorted({s.group for s in subs})}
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
    'chars': "face: the one hunter face (player/mod/face/pl_face000) with each gender's atlas; hair: the gender's "
             "hairstyle prefabs in file order",
    'inner': "pl501, the model drawn under an empty chest, arms, waist or legs slot (INFERRED: worn by no record)",
    'materials': "extras.mdf.type = the master material; albedo / normal / cmm / mask = its maps in docs/tex; scol = "
                 "S_col_R, S_col_G (the piece's own two colours, linear); color = Hair_Color / Eye_Color / "
                 "Eyelash_Color. How the game's shaders combine them is not read (docs/render/piece.js).",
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
    with Pool(6, initializer=init, initargs=(gid,)) as pool:
        for i, (key, res, glb_rel) in enumerate(pool.imap_unordered(convert, todo, chunksize=4)):
            if isinstance(res, str):
                fails.append((key, res))
                print(key, res, flush=True)
                continue
            pieces[key] = {'glb': glb_rel, 'tris': res['tris'], 'joints': res['joints']}
            for f_ in ('dye', 'scol'):
                if f_ in res:
                    pieces[key][f_] = res[f_]
            for u in res['used']:
                used[u] += 1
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
    for g in GENDERS:
        chars[g] = {'face': ['face_' + g], 'eyes': [], 'hair': sorted(k for k in pieces if k.startswith(g + '_hair'))}
        inner[g] = {s: ['%s_pl%03d_%s' % (g, INNER, s)] for s in SLOTS[1:] if '%s_pl%03d_%s' % (g, INNER, s) in pieces}
    # the material files' own colours, for the Hunter panel's Default (sRGB hex of the linear values)
    def hexof(c):
        f = lambda v: v * 12.92 if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055
        return '#' + ''.join('%02x' % int(round(min(1.0, max(0.0, f(float(v)))) * 255)) for v in c[:3])
    fm = {r['name']: r for r in mdf2.read(open(raw_path(models['face_base']['mdf2']) + '.' + MDF_VER, 'rb').read())}
    hm = mdf2.read(open(raw_path(models['f_hair000']['mdf2']) + '.' + MDF_VER, 'rb').read())[0]
    defaults = {'eye': hexof(fm['EyeR']['props']['Eye_Color']), 'hair': hexof(hm['props']['Hair_Color'])}
    data = {'version': 1, 'generated': time.strftime('%Y-%m-%d'), '_about': dict(ABOUT, stats=stats),
            'genders': GENDERS, 'slots': SLOTS, 'armor': armor, 'pieces': pieces, 'chars': chars, 'inner': inner,
            'aim': {'head': gid['Head_00'], 'chest': gid['Spine_01']}, 'bones': bones, 'defaults': defaults,
            'poses': {'f': [], 'm': []}}
    with open(os.path.join(DOCS, 'armor.json'), 'w', encoding='utf-8') as f:
        json.dump(data, f, separators=(',', ':'), ensure_ascii=False)
    print('armor.json:', {s: len(v) for s, v in armor.items()}, 'pieces', len(pieces))
    print(json.dumps(stats, indent=1))


if __name__ == '__main__':
    main(sys.argv[1:])
