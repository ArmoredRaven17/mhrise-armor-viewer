r"""The hunter's weapons -> docs\models\w\*.glb, docs\poses\plw_*.glb, docs\weapons.json   (started 2026-12-08)

    python ..\tools\extract_weapon.py        # the weapon prefabs' files -> ..\raw, ..\notes\weapon_models.json
    python scripts\build_weapons.py          # everything (the maps are cached: --force re-encodes them)
    python scripts\build_weapons.py GreatSword/G_Swd050   # only those models (weapons.json not written)

READ from the game's files:
- THE CLASSES and their order: Message/System/WeaponTypeMessage (WeaponType_Name_01 .. 14). Which file folder is which
  class is by the words (GreatSword = "Great Sword", ShortSword = "Sword & Shield", SlashAxe = "Switch Axe",
  ChargeAxe = "Charge Blade", Horn = "Hunting Horn").
- THE WEAPONS: data/Define/Player/Weapon/<Class>/<Class>BaseData.user.2, one snow.equip.<Class>BaseUserData.Param per
  weapon, a fixed size per class (156 - 620 bytes; the build checks the size and each record's class tag). Its first
  four fields: id (class tag << 20 | index), sort, rare, model (class tag << 20 | model id). The rest (attack,
  sharpness, slots ...) is not read. NAMES: <Class>_Name.msg / _Name_MR.msg, W_<Class>_<index>_Name. A record with no
  name is left out (stats: unnamed).
- A WEAPON'S PARTS: one prefab per part, player/prefab/weapon/<Class>/<Part>NNN.pfb (tools/extract_weapon.py), with
  its mesh and material file. PARTS has each class's parts, the main one first.
- WHERE A PART SITS ON THE HUNTER: the prefab's own records (RSZ type d78d62e6: vec3 position, vec3 angles, the
  hunter joint's name), referenced in order by the part's controller object: two single joints (R_Weapon_00 and
  L_Weapon_00 on nearly every part), ONE with an offset on a body joint (Spine_01, Spine_00, R_Arm_00, R_Arm_02),
  a list of NINE, a float, one more (often empty), and on some parts one or two beyond.
  The angles are radians, turned Z then X then Y (matrix Ry Rx Rz) -- CHECKED: the Great Sword's draw clip
  (plw_GreatSword_100_002) starts with R_Weapon_00 at exactly the third record's place on Spine_01 (position
  -0.47 0.51 -0.24, the rotation within 0.0004).
INFERRED (what would make each READ is the controller's code, in the packed exe):
- MODEL ID -> PREFAB: no table in the pak. A class's model ids are an ordinal into its prefab numbers, in order
  (id k of the ids the table uses = the k-th prefab). The counts match in all 14 classes (74 = 74 .. 80 = 80) and the
  build asserts it, so a game update that adds a model fails loudly.
- THE THIRD RECORD IS THE SHEATHED CARRY (the check above; it is the only record on a body joint in most parts) and
  THE FIRST OF THE NINE IS THE DRAWN HOLD (the main part on L_Weapon_00, a shield or right blade on R_Weapon_00, a
  scabbard or quiver staying on the back). What picks among the nine is not read.
- THE FLOAT IS THE SHEATHED SCALE (0.8 on a great sword or a long sword and its scabbard, 0.9 on a lance, 1 on a
  sword and shield or dual blades: the big weapons shrink on the back).
NOT READ, NOT DRAWN: the weapons' own motions (player/mot/wpg_*: a switch axe changing form, a bow opening), the
gimmick files (weapon/<Class>/Gimmick), the chains, the kinsects, layered weapons (<Class>OverwearBaseData), the
WE_Standerd shader (drawn as its colour and normal maps: no emissive, no fur).
"""
import collections, json, math, os, re, struct, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_viewer as bv
import build_poses as bp
import numpy as np
import msg, rsz, mot
import convert_anim as ca
from mesh import Mesh

NOTES, DOCS, raw_path = bv.NOTES, bv.DOCS, bv.raw_path

# file folder, the game's word (checked against WeaponTypeMessage below), the parts' prefab prefixes (main first)
PARTS = [('GreatSword', 'Great Sword', ['G_Swd']), ('LongSword', 'Long Sword', ['LS_Swd', 'LS_Saya']),
         ('ShortSword', 'Sword & Shield', ['SS_Swd', 'SS_Sld']), ('DualBlades', 'Dual Blades', ['DB_L', 'DB_R']),
         ('Lance', 'Lance', ['L_Lan', 'L_Sld']), ('GunLance', 'Gunlance', ['GL_Lan', 'GL_Sld']),
         ('Hammer', 'Hammer', ['Ham']), ('Horn', 'Hunting Horn', ['Hrn']), ('SlashAxe', 'Switch Axe', ['S_Axe']),
         ('ChargeAxe', 'Charge Blade', ['CA_Swd', 'CA_Sld']), ('InsectGlaive', 'Insect Glaive', ['I_Gla']),
         ('LightBowgun', 'Light Bowgun', ['L_Bg']), ('HeavyBowgun', 'Heavy Bowgun', ['H_Bg']),
         ('Bow', 'Bow', ['B_Bow', 'B_Ydt'])]
SLOT = 0xd78d62e6          # the placement record's type hash (its class name is not recovered)
NAME = re.compile(r'^[A-Za-z][A-Za-z0-9_]*$')


def read_classes():
    b = bv_read('Message/System/WeaponTypeMessage.msg.539100710')
    t = msg.table(b)
    words = [t['WeaponType_Name_%02d' % i] for i in range(1, 15)]
    assert words == [p[1] for p in PARTS], words
    return words


def bv_read(rel):
    return ca.read_cached(rel)


def read_base(cls):
    """-> [(index, sort, rare, model id)] in file order"""
    b = open(raw_path('data/Define/Player/Weapon/%s/%sBaseData.user.2' % (cls, cls)), 'rb').read()
    r = rsz.user(b)
    n = len(r.types) - 2                      # the records and the list that holds them
    assert len({h for h, _ in r.types[1:-1]}) == 1 and r.types[1][0] == rsz.type_hash('snow.equip.%sBaseUserData.Param' % cls), cls
    d = b[r.data:]
    stride, rest = divmod(len(d) - 4 - 4 * n, n)
    assert rest == 0, (cls, len(d), n)
    tag = struct.unpack_from('<I', d, 0)[0] >> 20
    out = []
    for i in range(n):
        wid, sort, rare, model = struct.unpack_from('<4I', d, i * stride)
        assert wid >> 20 == tag and model >> 20 == tag and rare < 16, (cls, i, hex(wid), hex(model), rare)
        out.append((wid & 0xFFFFF, sort, rare, model & 0xFFFFF))
    return out


def names_of(cls):
    t = {}
    for suf in ('', '_MR'):
        t.update(msg.table(open(raw_path('data/Define/Player/Weapon/%s/%s_Name%s.msg.539100710' % (cls, cls, suf)), 'rb').read()))
    return t


def quat(angles):
    """the record's angles -> a quaternion (x, y, z, w) for a column-vector matrix Ry Rx Rz (the module docstring)"""
    x, y, z = angles
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    m = ry @ rx @ rz
    w = math.sqrt(max(0.0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
    if w > 1e-6:
        q = [(m[2, 1] - m[1, 2]) / (4 * w), (m[0, 2] - m[2, 0]) / (4 * w), (m[1, 0] - m[0, 1]) / (4 * w), w]
    else:
        i = int(np.argmax([m[0, 0], m[1, 1], m[2, 2]]))
        j, k = (i + 1) % 3, (i + 2) % 3
        s = math.sqrt(max(0.0, 1 + m[i, i] - m[j, j] - m[k, k])) * 2
        q = [0.0, 0.0, 0.0, (m[k, j] - m[j, k]) / s]
        q[i], q[j], q[k] = s / 4, (m[j, i] + m[i, j]) / s, (m[k, i] + m[i, k]) / s
    return [round(float(v), 5) + 0.0 for v in q]


def _rec(b, o):
    if o + 36 > len(b):
        return None
    v = struct.unpack_from('<8f', b, o)
    if not all(math.isfinite(x) and abs(x) < 100 for x in v):
        return None
    ln = struct.unpack_from('<I', b, o + 32)[0]
    if not 1 <= ln <= 40 or o + 36 + 2 * ln > len(b):
        return None
    try:
        name = b[o + 36:o + 36 + 2 * ln].decode('utf-16-le')
    except UnicodeDecodeError:
        return None
    if not name.endswith('\0') or (name[:-1] and not NAME.match(name[:-1])):
        return None
    return [name[:-1], [round(x, 4) + 0.0 for x in v[:3]], quat(v[4:7])], o + 36 + 2 * ln


def read_slots(b):
    """a weapon prefab -> {hand: [rec, rec], sheath: rec, states: [rec x 9], scale, alt: rec, more: [rec ..]} where
    rec = [joint name, position, quaternion]; None where the prefab has no placement records (a kinsect)"""
    r = rsz.Rsz(b, b.find(b'RSZ\0'))
    hs = [h for h, _ in r.types[1:]]
    n = hs.count(SLOT)
    if not n:
        return None
    a = hs.index(SLOT) + 1
    run = 0
    while a - 1 + run < len(hs) and hs[a - 1 + run] == SLOT:
        run += 1
    assert run >= 13, run
    # the controller's references, in its field order: three, a list of nine, a float, flags, one more
    pat = struct.pack('<13I', a, a + 1, a + 2, 9, *range(a + 3, a + 12))
    p = b.find(pat, r.data)
    assert p > 0 and b.find(pat, p + 4) < 0, 'the controller object is not where it is on the others'
    scale = struct.unpack_from('<f', b, p + 52)[0]
    assert struct.unpack_from('<I', b, p + 60)[0] == a + 12 and 0.3 < scale < 2.0, scale
    # the records are instances a .. a + run - 1, one after another. Where they are all of the prefab's (every class
    # but the Insect Glaive, whose fourteenth comes after another object), they end where the controller begins: a
    # bool, then p. On the glaive the run is taken where its records read as records and the first names a joint.
    o = r.data + (-r.data % 16)
    while o < p:
        recs, q = [], o
        for _ in range(run):
            x = _rec(b, q)
            if not x:
                break
            recs.append(x[0])
            q = x[1] + (-x[1] % 16)
        if len(recs) == run and recs[0][0] and recs[1][0] and recs[2][0]:
            end = x[1] + 1
            if end + (-end % 4) == p or run < n:
                return {'hand': recs[:2], 'sheath': recs[2], 'states': recs[3:12], 'scale': round(scale, 4), 'alt': recs[12],
                        'more': recs[13:]}
        o += 16
    raise AssertionError('no run of %d placement records ends at the controller' % run)


_material = bv.material


def material(info, variant, force):
    """a weapon's material: its colour and normal maps. The colour-change mask (UserColorchangeMap, on 84 weapon
    materials) is NOT bound: build_viewer.py would draw it as the armour's dye, by PL_Default's arithmetic, and
    WE_Standerd's own is not read."""
    t = {k: v for k, v in info['textures'].items() if k != 'UserColorchangeMap'}
    return _material(dict(info, textures=t), variant, force)


bv.material = material


def convert(job):
    key, rec, glb_rel, force = job
    try:
        m = Mesh(raw_path(rec['mesh']) + '.' + bv.MESH_VER)
        bv._GID.clear()
        bv._GID.update({bn['name']: i for i, bn in enumerate(m.bones)})     # a weapon's bones are its own
        res = bv.build(rec, os.path.join(DOCS, glb_rel.replace('/', os.sep)), None, force)
        res['bones'] = [bn['name'] for bn in m.bones]
        return key, res, glb_rel
    except Exception as e:  # noqa: BLE001
        import traceback
        return key, 'FAIL %s: %s\n%s' % (type(e).__name__, e, traceback.format_exc(limit=3)), glb_rel


def rest_joints(names):
    """each named hunter joint's place under its parent in the rig's rest pose, per gender: where a worn piece lacks
    the joint, the page hangs it from the parent it does have. -> {g: {name: [parent name, position, quaternion]}}"""
    out = {}
    for g in 'fm':
        me = bp.rig_mesh(g)
        bn = [b['name'] for b in me.bones]
        out[g] = {}
        todo = [n for n in names if n in bn]
        while todo:
            n = todo.pop()
            i = bn.index(n)
            p = me.bones[i]['parent']
            if n in out[g] or p < 0:
                continue
            trs = bv.bone_trs(me.local[i])
            out[g][n] = [bn[p], [round(float(v), 5) for v in trs.get('translation', [0, 0, 0])],
                         [round(float(v), 5) for v in trs.get('rotation', [0, 0, 0, 1])]]
            todo.append(bn[p])
    return out


def weapon_lists(bones, pieces, force, log=print):
    """the classes' own motion lists (player/mot/plw_<Class>_100.motlist), built as the hub's are (build_poses.py)"""
    gid = {n: i for i, n in enumerate(bones)}
    skinned = {j['gid'] for p in pieces.values() for j in p.get('joints', [])}
    me = bp.rig_mesh('f')
    cache_path = os.path.join(bp.OUT, 'weapon_lists.json')
    cache = json.load(open(cache_path, encoding='utf-8')) if os.path.exists(cache_path) and not force else {}
    if cache.get('bones') != bones:
        cache = {'bones': bones, 'lists': {}}
    out = {}
    for cls, word, _ in PARTS:
        stem = 'plw_%s_100' % cls
        rec = cache['lists'].get(stem)
        glb = os.path.join(bp.OUT, stem + '.glb')
        if not rec or not os.path.exists(glb):
            t0 = time.time()
            ml = mot.Motlist(ca.read_cached('player/mot/%s.motlist.528' % stem))
            clips, dropped = bp.build_list(me, gid, skinned, ml, stem, glb)
            rec = cache['lists'][stem] = {'clips': clips, 'dropped': dropped}
            log('  poses %-24s %4d clips, %d tracks on bones the rig lacks  %.1fs' % (stem, len(clips), dropped, time.time() - t0))
        out[cls] = {'id': stem, 'label': word, 'file': 'poses/%s.glb' % stem, 'clips': rec['clips']}
    json.dump(cache, open(cache_path, 'w', encoding='utf-8'))
    return out


ABOUT = {
    'source': "Monster Hunter Rise: Sunbreak (Steam), the game's own files, read by Rise-Extract's own tools "
              "(scripts/build_weapons.py has what is READ and what is INFERRED)",
    'classes': "the game's 14 weapon types in its own order and words (WeaponTypeMessage); key = the file folder, parts "
               "= the prefab prefixes of a weapon's parts (main first), pose = the class's own motion list",
    'weapons': "per class key, one record per named weapon of <Class>BaseData in the table's own sort order: name, "
               "model (the prefab number its model id stands for: INFERRED, an ordinal), rar (rare + 1)",
    'models': "per class key and prefab number, per part prefix: glb, tris, and where the part sits on the hunter, "
              "from the part's prefab -- hand (its two single joints), sheath (INFERRED: the sheathed carry), states "
              "(its list of nine; INFERRED: the first is the drawn hold), scale (INFERRED: the sheathed scale), alt and "
              "more (not understood). A place = [hunter joint name, position, quaternion] under that joint.",
    'rest': "per gender, each joint a place names and its parents: [parent, position, quaternion] in the rig's rest pose",
    'poses': "per class key, the class's motion list (player/mot/plw_<Class>_100), as armor.json poses' lists",
}


def main(argv):
    from multiprocessing import Pool
    force = '--force' in argv
    only = [a for a in argv if not a.startswith('--')]
    t0 = time.time()
    models = json.load(open(os.path.join(NOTES, 'weapon_models.json')))
    words = read_classes()
    prefix_cls = {p: cls for cls, _, parts in PARTS for p in parts}
    jobs = []
    for key, rec in sorted(models.items()):
        cls, part = key.split('/')
        if prefix_cls.get(re.sub(r'\d+$', '', part)) != cls or 'mesh' not in rec:
            continue                           # the kinsects (IG_Insect): not in this version
        if only and not any(key.startswith(o) for o in only):
            continue
        jobs.append((key, rec, 'models/w/%s.glb' % part, force))
    built, fails, used, texs = {}, [], collections.Counter(), set()
    with Pool(6) as pool:
        for i, (key, res, glb_rel) in enumerate(pool.imap_unordered(convert, jobs, chunksize=4)):
            if isinstance(res, str):
                fails.append((key, res))
                print(key, res, flush=True)
                continue
            built[key] = {'glb': glb_rel, 'tris': res['tris'], 'bones': res['bones']}
            for u in res['used']:
                used[u] += 1
            texs.update(res['tex'])
            if i % 200 == 0:
                print(i, key, '%.0f s' % (time.time() - t0), flush=True)
    print('built %d, failed %d, %.0f s' % (len(built), len(fails), time.time() - t0), flush=True)
    if only:
        return
    assert not fails, fails[:3]
    with open(os.path.join(NOTES, 'weapon_materials.txt'), 'w', encoding='utf-8') as f:
        f.write('count\tmaster material\tflags\tcut\ttexture slots bound\n')
        for (mtype, flags, slots, cut), n in sorted(used.items(), key=lambda kv: (kv[0][0], -kv[1])):
            f.write('%d\t%s\t%x\t%s\t%s\n' % (n, mtype, flags, cut, ' '.join(slots)))
    # the maps the weapons name: build_viewer.py keeps them when it clears docs/tex of maps no model names
    with open(os.path.join(NOTES, 'weapon_tex.txt'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(sorted(texs)) + '\n')

    classes, weapons, out_models, stats = [], {}, {}, {}
    joints = set()
    scales = collections.defaultdict(collections.Counter)
    for (cls, word, parts), w in zip(PARTS, words):
        base = read_base(cls)
        names = names_of(cls)
        nums = sorted(int(k.split('/')[1][len(parts[0]):]) for k in built if k.startswith('%s/%s' % (cls, parts[0]))
                      and k.split('/')[1][len(parts[0]):].isdigit())
        ids = sorted({m for _, _, _, m in base})
        assert len(ids) == len(nums), '%s: %d model ids in the table, %d %s prefabs' % (cls, len(ids), len(nums), parts[0])
        num_of = dict(zip(ids, nums))
        recs, unnamed = [], 0
        for idx, sort, rare, model in sorted(base, key=lambda r: r[1]):
            name = bv.text_name(names.get('W_%s_%03d_Name' % (cls, idx), ''))
            if not name:
                unnamed += 1
                continue
            recs.append({'name': name, 'model': '%03d' % num_of[model], 'rar': rare + 1})
        weapons[cls] = recs
        out_models[cls] = {}
        for num in nums:
            entry = {}
            for part in parts:
                key = '%s/%s%03d' % (cls, part, num)
                if key not in built:
                    continue
                sl = read_slots(open(raw_path(models[key]['prefab'] + '.17'), 'rb').read())
                entry[part] = dict({'glb': built[key]['glb'], 'tris': built[key]['tris']}, **sl)
                scales[part][sl['scale']] += 1
                for r in sl['hand'] + [sl['sheath']] + sl['states'] + [sl['alt']] + sl['more']:
                    if r[0]:
                        joints.add(r[0])
            out_models[cls]['%03d' % num] = entry
        classes.append({'key': cls, 'name': w, 'parts': parts})
        stats[cls] = {'weapons': len(recs), 'unnamed (left out)': unnamed, 'models': len(nums),
                      'models with every part': sum(1 for e in out_models[cls].values() if len(e) == len(parts))}
    armor = json.load(open(os.path.join(DOCS, 'armor.json'), encoding='utf-8'))
    missing = sorted(j for j in joints if j not in armor['bones'])
    assert not missing, 'joints the hunter has no bone for: %s' % missing
    poses = weapon_lists(armor['bones'], armor['pieces'], force)
    for c in classes:
        c['pose'] = poses[c['key']]['id']
    stats['sheathed scale by part'] = {p: {str(k): v for k, v in sorted(c.items())} for p, c in sorted(scales.items())}
    data = {'version': 1, 'generated': time.strftime('%Y-%m-%d'), '_about': dict(ABOUT, stats=stats), 'classes': classes,
            'weapons': weapons, 'models': out_models, 'rest': rest_joints(sorted(joints)), 'poses': poses}
    with open(os.path.join(DOCS, 'weapons.json'), 'w', encoding='utf-8') as f:
        json.dump(data, f, separators=(',', ':'), ensure_ascii=False)
    print(json.dumps(stats, indent=1))
    print('weapons.json: %d classes, %d weapons, %d models, %d maps, %.0f s' % (
        len(classes), sum(len(v) for v in weapons.values()), sum(len(v) for v in out_models.values()), len(texs), time.time() - t0))


if __name__ == '__main__':
    main(sys.argv[1:])
