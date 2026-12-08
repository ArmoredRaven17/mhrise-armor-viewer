// THIS VIEWER'S DATA, MAPPED FOR THE SHARED BASE (docs/base; the plan: C:\\Coding Repos\\VIEWER-BASE-PLAN.md). The base's
// modules never read armor.json themselves: what they need comes through here. Each function reads the app's live
// objects through `app`, set once at the top of the page (setApp): DATA (armor.json), state (the hunter on screen),
// worn(slot) (the armour record worn there, or null). Forked from the MHW Armor Viewer's adapter (2026-12-07).
let app = null;
export function setApp(a){ app = a; }

// THE ARMOUR'S PIGMENT. A piece's materials bind a colour mask (UserColorchangeMap, *_CMM: red and green) and hold two
// colours of their own, S_col_R and S_col_G (READ: each piece's .mdf2; armor.json pieces[].scol, linear). The piece is
// painted pale under the mask and takes those colours through it (docs/render/piece.js). The player's ONE pigment per
// piece drives the RED region (INFERRED: which region the game's pigment changes is not read; the character creator's
// Clothing Color has "Color (1)" and "Color (2)" for the innerwear's two). A row's Default is the piece's own S_col_R.
// pieces[].dye = how much of the mask each region covers.
const toSRGB = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
export const linHex = c => '#' + [0, 1, 2].map(i =>
  Math.round(Math.min(1, Math.max(0, toSRGB(c[i]))) * 255).toString(16).padStart(2, '0')).join('');
export function dyeInfo(slot){
  const r = app.worn(slot);
  if (!r) return null;
  const piece = app.DATA.pieces[r[app.state.g]];
  const cov = (piece && piece.dye) || [0, 0];
  return { rec: r, cover: cov[0] || 0, def: (piece && piece.scol && piece.scol[0]) || null };
}
export function defaultPigHex(slot){
  const d = dyeInfo(slot);
  return d && d.cover > 0 && d.def ? linHex(d.def) : null;
}
export function dyeable(slot){
  const d = dyeInfo(slot);
  if (!d) return { can: false, reason: 'Nothing is worn in this slot' };
  if (!(d.cover > 0)) return { can: false, reason: "This piece's color mask has no red region to dye" };
  return { can: true };
}
export function colourSeries(){ return null; }

// ---- THE ARMOR LISTS (base/ui/armor-panel.js) ----
// One item per LOOK this gender draws: a model, named by every record that draws it (a Low Rank piece, its High Rank S
// and its layered copy usually), valued by the first record's id, grouped by that record's rarity (the table's rarity
// + 1). The Type filter has no meaning in MH Rise (no Blademaster / Gunner pieces); the app hides it.
// UNPLACED MODELS (armor.json unplaced: true): the event / DLC model folders whose armour is not worked out (the game
// files hold no model table and this block is out of order), listed by folder so they can be seen; the armour that
// draws each is missing from the lists above until it is identified.
const UNPLACED = 'Unplaced models (armor not identified)';
const LABEL_NAMES = 4;
const itemLabel = names => (names.length <= LABEL_NAMES ? names.join(' / ')
  : names.slice(0, LABEL_NAMES).join(' / ') + ' (+' + (names.length - LABEL_NAMES) + ' more)');
export function armorOptions(slot){
  const g = app.state.g;
  const groups = new Map();
  for (const r of app.DATA.armor[slot]){
    if (!r[g]) continue;
    if (!groups.has(r[g])) groups.set(r[g], { id: r.id, model: r[g], rare: r.rar, ids: [], names: [] });
    const e = groups.get(r[g]);
    e.ids.push(r.id);
    if (e.names.indexOf(r.name) < 0) e.names.push(r.name);
  }
  const out = [];
  for (const e of groups.values())
    out.push({ value: String(e.id), label: itemLabel(e.names), model: e.model, ids: e.ids, rare: e.rare,
               group: e.rare ? 'Rarity ' + e.rare : UNPLACED });
  // the unplaced models (rar 0) go last
  return out.sort((a, b) => (a.rare || 99) - (b.rare || 99) || a.ids[0] - b.ids[0]);
}
export function armorSpecials(){ return []; }
export function legacyModel(slot, v){
  const id = +v;
  if (!Number.isInteger(id) || id <= 0) return null;
  const r = app.DATA.armor[slot].find(x => x.id === id);
  return r ? r[app.state.g] || null : null;
}
export function tokenOfRecord(slot, id){
  if (!id) return 'none';                    // 0: nothing (armor.json ids are record index + 1)
  const o = armorOptions(slot).find(x => x.ids.indexOf(id) >= 0);
  return o ? o.value : 'none';
}

// ---- THE HUNTER PANEL'S LISTS (base/ui/hunter-panel.js) ----
// THE HAIRSTYLES: the game's 62 hairstyle models, one list for both body types (armor.json chars.hair: the m_hair
// files, then the f_hair ones -- the order of each helm's hair records, INFERRED; scripts/build_viewer.py
// read_helm_hair), labelled Type NN by their place: the creator shows them as pictures and its own order is not read.
// The face is the game's one hunter face (no list).
const pad2 = n => String(n).padStart(2, '0');
export function faceModel(){ return 0; }
export function charStyles(part){
  if (part === 'face') return [];
  return (app.DATA.chars[app.state.g][part] || []).map((e, i) => ({ label: 'Type ' + pad2(i + 1), rec: e }));
}
// a new hunter's hairstyle: the first of its own body type's files (the viewer's own choice: which one the creator
// opens on is not read)
export function defaultHair(g){
  const i = ((app.DATA.chars[g] || {}).hair || []).findIndex(k => k.startsWith(g + '_hair'));
  return i < 0 ? 0 : i;
}
// how many hairstyles came before a body type's own in the list (an earlier build's saves held a per-gender index)
export const hairShift = g => defaultHair(g);
// HOW A HELM WEARS A HAIRSTYLE (armor.json helmHair: the HairInfo records of the helm's own .user file, one per
// hairstyle; the build's read_helm_hair has what is READ and INFERRED). -> null: the helm holds no record (the
// hairstyle as it is), else
//   hide     the hairstyle is not drawn under this helm (the record's first bool, INFERRED)
//   weights  the hairstyle's five shapes' weights: the helm pressing it down (INFERRED)
//   bits, n  the record's two bools and its int. The second bool and the int are NOT READ and nothing here acts on
//            them (the int very likely makes the hair fit a helm that closes over the crown, by a rule not read;
//            neither is a switch for a hairstyle's tail, its mesh group 1)
export function helmHair(helmKey, hairIndex){
  const list = helmKey && app.DATA.helmHair && app.DATA.helmHair[helmKey];
  if (!list || hairIndex >= list.length) return null;
  const r = list[hairIndex] || [0, -1];
  return { hide: !!(r[0] & 1), weights: [0, 1, 2, 3, 4].map(i => r[2 + i] || 0), bits: r[0], n: r[1] };
}
// WHAT A HELM DOES WITH THE HEAD (armor.json helmFace: the FaceInfo of the same file, two bools for the helm as a whole)
//   head     the head is not drawn under this helm, neither the face nor the hair (the first bool, INFERRED: the helms
//            and masks that close over the whole head)
//   bits     both bools; the second is NOT READ (three mascot heads) and nothing here acts on it
export function helmFace(helmKey){
  const b = (helmKey && app.DATA.helmFace && app.DATA.helmFace[helmKey]) || 0;
  return { head: !!(b & 1), bits: b };
}
// A HEAD PIECE THAT COMES WITH A FACE (armor.json faceChange: the game's own table of six, the "Fiorayne Face" kind):
// -> the key of the face drawn in place of the hunter's under it, or null (scripts/build_viewer.py read_face_change)
export const faceFor = helmKey => (helmKey && (app.DATA.faceChange || {})[helmKey]) || null;
export function paintCount(){ return 0; }
export function clothingOptions(){ return [{ value: '0', label: 'Innerwear' }]; }
// THE POSE LIST: every clip of the hunter's own motion lists (armor.json poses: the hub's motion bank, the equipment
// preview, the save select and the character creator; scripts/build_poses.py), grouped by list. The game shows no
// names for them here: a list is its file's own word (Field, Lobby, Emotion, DLC 1 ...) and a clip its number in it.
export function poseOptions(){
  const out = [];
  for (const p of (app.DATA.poses && app.DATA.poses[app.state.g]) || []){
    if (p.weapon) continue;            // a weapon class's own list: the Weapon panel's Stance list (app.js)
    for (const c of p.clips) out.push({ label: c.label || c.clip, group: p.label, src: p.id, clip: c.clip, dur: c.dur, list: p.id });
  }
  return out;
}
// a new hunter's pose: the equipment preview's first loop (READ: the list is the one playerPreview.pfb names; that its
// first clip is the one the preview opens on is INFERRED)
export function defaultPose(){
  const p = ((app.DATA.poses && app.DATA.poses.f) || [])[0];       // the lists are the same for both genders
  return p && p.clips.length ? { list: p.id, clip: p.clips[0].clip } : { list: '', clip: '' };
}

// THE COLOUR SELECTOR'S SWATCHES: the game's own pigment list is not read, so there is none
export function pigmentSections(){ return []; }
export function pigmentColours(){ return []; }

export const classNameOf = c => (typeof c === 'string' ? c : c.name);
