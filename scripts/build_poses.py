"""The hunter's motions -> docs/poses (one glb per motion list + a rig per gender) and armor.json `poses`.

    python scripts/build_poses.py            # every list below; patches docs/armor.json `poses` in place
    python scripts/build_poses.py --force    # also rewrite the lists already in docs/poses
build_viewer.py calls poses() itself after it writes the bones, so a full build needs no second step.

WHAT IS READ
  * WHICH LISTS: the hub hunter's own motion bank. player/prefab/playerLobbyBase.pfb and playerLobbyFemale.pfb both name
    player/mot/plc_Lobby_bank.motbank (one bank for both genders), whose entries are the lists below with their bank
    ids. Added: plc_Equipment_016 (named by playerPreview.pfb / playerPreviewFemale.pfb: the equipment preview),
    plc_SaveFile_017 and plc_Edit_014 (the save select and the character creator; by their names).
  * THE RIG: player/mod/<g>/bone/<g>_shadow.mesh, the skeleton each gender's player prefab loads (the same .pfb): 79
    bones, the motion lists' own 79 less four twist helpers under another name. Every armour piece is a part of it.
    The two genders differ in a few offsets (the shoulders), which is why each has its own rig and one set of clips
    serves both: a clip's tracks are rotations for all but 11 bones (Root, Cog, the IK targets, the weapon bones).
  * THE CLIPS: tools\\mot.py's tracks, written as stored (full local transforms, keys LINEAR between them, the mot's
    own frame rate). A track on a bone that neither is skinned by any model nor has such a bone below it (the camera,
    the IK targets, LookAt) is left out.
INFERRED
  * a clip loops when its name ends in _Loop (the lists' own naming; no flag is read).
  * the hunter's height: every mesh is modelled with Cog (the hips) at the origin; a clip's Cog track lifts it to
    1.04 m. The page keeps the feet where the bind pose stands (the base's ground lock).
NOT READ: the joint drivers (player/mod/<g>/bone/<g>_bone_drv.jcns), which turn the twist bones (*_W, *_T) in the game.
Here a twist bone keeps its place on its parent, so a turned wrist or thigh pinches where the game spreads the turn.

OUTPUT
  docs/poses/rig_<g>.glb   the rig: one node per bone, named "<gid>:<gid>" (gid = the name's place in armor.json
                           `bones`) with a "<gid>:<gid>_s" leaf, as every piece's are; a bone no model skins is
                           "x:<name>". No mesh.
  docs/poses/<list>.glb    the same nodes (the female rig's, only so the channels have targets: the page binds the
                           clips to the rig of the gender shown, by name) + one animation per mot, named by the mot.
  armor.json poses         {f|m: [{id, label, file, rig, bank, clips: [{clip, label, dur, loop}]}]}
"""
import json, os, re, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
EXTRACT = os.path.dirname(REPO)
sys.path.insert(0, os.path.join(EXTRACT, 'tools'))
import numpy as np                        # noqa: E402
import mot                                # noqa: E402
import convert_anim as ca                 # noqa: E402
from convert import Gltf, bone_trs        # noqa: E402
from mesh import Mesh                     # noqa: E402

DOCS = os.path.join(REPO, 'docs')
OUT = os.path.join(DOCS, 'poses')
BANK = 'player/mot/plc_Lobby_bank.motbank.3'
# the lists outside the hub bank, first: the equipment preview's two loops are the page's default pose
EXTRA = [('plc_Equipment_016', 16), ('plc_SaveFile_017', 17), ('plc_Edit_014', 14)]
# a list's label: its file name's own word (plc_<Word>_<bank id>)
WORDS = {'Equipment': 'Equipment Preview', 'SaveFile': 'Save Select', 'Edit': 'Character Edit', 'Common_Tree': 'Common Tree',
         'DX': 'Deluxe', 'DXv2': 'Deluxe 2'}


def label_of(stem):
    w = re.sub(r'^pl[cw]_', '', re.sub(r'_\d+$', '', stem))
    m = re.match(r'DLCv(\d+)$', w)
    return 'DLC ' + m.group(1) if m else WORDS.get(w, w)


def clip_label(name, stem):
    """plc_Lobby_010_002_Loop in the Lobby list -> '002 Loop'; a mot another list names keeps that list's word"""
    m = re.match(r'^(pl[cw]_.+?_\d+)_(\d+)(.*)$', name)
    if not m:
        return name
    own = '' if m.group(1) == stem else label_of(m.group(1)) + ' '
    return own + m.group(2) + m.group(3).replace('_', ' ')


def rig_mesh(g):
    rel = 'player/mod/%s/bone/%s_shadow.mesh.2109148288' % (g, g)
    ca.read_cached(rel)
    return Mesh(os.path.join(ca.RAW, rel.replace('/', os.sep)))


KEEP = re.compile(r'Weapon|^Root$|^Cog$')      # kept whatever skins them: the weapon bones (for the weapons to come)


def skeleton(g, me, gid, skinned):
    """-> node index per bone; keep[i] = the bone is skinned by a model or has such a bone below it"""
    node = []
    for i, bn in enumerate(me.bones):
        k = gid.get(bn['name'])
        node.append(g.node(name='%d:%d' % (k, k) if k is not None else 'x:' + bn['name'], **bone_trs(me.local[i])))
    roots = []
    for i, bn in enumerate(me.bones):
        if bn['parent'] >= 0:
            g.js['nodes'][node[bn['parent']]].setdefault('children', []).append(node[i])
        else:
            roots.append(node[i])
    keep = [gid.get(bn['name']) in skinned or bool(KEEP.search(bn['name'])) for bn in me.bones]
    for i in range(len(me.bones) - 1, -1, -1):            # parents come before children in a mesh's bone list
        p = me.bones[i]['parent']
        if keep[i] and p >= 0:
            keep[p] = True
    for i, bn in enumerate(me.bones):
        k = gid.get(bn['name'])
        if k is not None:
            leaf = g.node(name='%d:%d_s' % (k, k))
            g.js['nodes'][node[i]].setdefault('children', []).append(leaf)
    g.js['scenes'][0]['nodes'] = roots
    return node, keep


def write_rig(gender, gid, skinned):
    me = rig_mesh(gender)
    g = Gltf('rise-armor-viewer build_poses.py')
    skeleton(g, me, gid, skinned)
    os.makedirs(OUT, exist_ok=True)
    g.write(os.path.join(OUT, 'rig_%s.glb' % gender))
    return [bn['name'] for bn in me.bones]


def build_list(me, gid, skinned, ml, stem, glb_path):
    g = Gltf('rise-armor-viewer build_poses.py')
    node, keep = skeleton(g, me, gid, skinned)
    hidx = {mot.bone_hash(bn['name']): i for i, bn in enumerate(me.bones)}
    acc = {}

    def t_acc(times, fps):
        k = (tuple(times), fps)
        if k not in acc:
            acc[k] = g.accessor(np.asarray(times, np.float32) / fps, 'SCALAR', 5126, minmax=True)
        return acc[k]

    def rot_out(v):
        v = np.asarray(v, np.float64)
        for k in range(1, len(v)):
            if np.dot(v[k], v[k - 1]) < 0:
                v[k] = -v[k]
        return g.accessor(np.round(np.clip(v, -1, 1) * 32767).astype(np.int16), 'VEC4', 5122, normalized=True)

    clips, dropped, names = [], 0, set()
    for m in ml.mots:
        fps = float(m.fps or 60)
        channels, samplers, last = [], [], 0
        for bh, tr in m.tracks():
            i = hidx.get(bh)
            if i is None:
                dropped += len(tr)
                continue
            if not keep[i]:
                continue
            for kind, path in (('r', 'rotation'), ('t', 'translation'), ('s', 'scale')):
                if kind not in tr:
                    continue
                times, vals = ca.clean_keys(tr[kind][0], tr[kind][1])
                last = max(last, times[-1])
                out = rot_out(vals) if kind == 'r' else g.accessor(np.asarray(vals, np.float32), 'VEC3', 5126)
                samplers.append({'input': t_acc(times, fps), 'output': out, 'interpolation': 'LINEAR'})
                channels.append({'sampler': len(samplers) - 1, 'target': {'node': node[i], 'path': path}})
        if not channels:
            continue
        name = m.name or 'mot%03d' % len(clips)
        while name in names:
            name += '_'
        names.add(name)
        g.add('animations', {'name': name, 'channels': channels, 'samplers': samplers})
        frames = max(m.frames, last, 1)
        clips.append({'clip': name, 'label': clip_label(name, stem), 'dur': round(frames / fps, 4) if frames > 1 else 0,
                      'loop': name.lower().rstrip('_').endswith('_loop')})
    if clips:
        os.makedirs(os.path.dirname(glb_path), exist_ok=True)
        g.write(glb_path)
    return clips, dropped


def poses(bones, pieces, force=False, log=print):
    """bones: armor.json `bones` (name by gid); pieces: armor.json `pieces` -> armor.json `poses`"""
    gid = {n: i for i, n in enumerate(bones)}
    skinned = {j['gid'] for p in pieces.values() for j in p.get('joints', [])}
    names = {g: write_rig(g, gid, skinned) for g in 'fm'}
    assert names['f'] == names['m'], 'the two rigs list different bones'
    me = rig_mesh('f')
    lists = list(EXTRA)
    for path, bank_id in bank_lists(BANK):
        stem = path.split('/')[-1].replace('.motlist', '')
        if stem not in [s for s, _ in lists]:
            lists.append((stem, bank_id))
    cache_path = os.path.join(OUT, 'lists.json')
    cache = json.load(open(cache_path, encoding='utf-8')) if os.path.exists(cache_path) and not force else {}
    if cache.get('bones') != bones:
        cache = {'bones': bones, 'lists': {}}            # the node names are the gids: a changed bone list remakes all
    out, total = [], 0
    for stem, bank_id in lists:
        rec = cache['lists'].get(stem)
        glb = os.path.join(OUT, stem + '.glb')
        if not rec or not os.path.exists(glb):
            t0 = time.time()
            ml = mot.Motlist(ca.read_cached('player/mot/%s.motlist.528' % stem))
            clips, dropped = build_list(me, gid, skinned, ml, stem, glb)
            rec = cache['lists'][stem] = {'clips': clips, 'dropped': dropped}
            log('  poses %-24s %4d clips, %d tracks on bones the rig lacks  %.1fs' % (stem, len(clips), dropped, time.time() - t0))
        if rec['clips']:
            out.append({'id': stem, 'label': label_of(stem), 'bank': bank_id, 'file': 'poses/%s.glb' % stem, 'clips': rec['clips']})
            total += len(rec['clips'])
    json.dump(cache, open(cache_path, 'w', encoding='utf-8'))
    log('  poses: %d lists, %d clips' % (len(out), total))
    return {g: [dict(l, rig='poses/rig_%s.glb' % g) for l in out] for g in 'fm'}


def bank_lists(rel):
    import struct
    b = ca.read_cached(rel)
    assert b[4:8] == b'mbnk', b[:8]
    lo = struct.unpack_from('<Q', b, 16)[0]
    n = struct.unpack_from('<I', b, 40)[0]
    return [(mot._ws(b, struct.unpack_from('<Q', b, lo + 24 * i)[0]), struct.unpack_from('<I', b, lo + 24 * i + 8)[0])
            for i in range(n)]


if __name__ == '__main__':
    p = os.path.join(DOCS, 'armor.json')
    d = json.load(open(p, encoding='utf-8'))
    d['poses'] = poses(d['bones'], d['pieces'], force='--force' in sys.argv)
    json.dump(d, open(p, 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
    print('armor.json poses written')
