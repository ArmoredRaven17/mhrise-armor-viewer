// The MH Rise Armor Viewer, a basic first version (Raven, 2026-12-07: "Using the MHGU Armor Viewer as a basis, I would
// like an Armor Viewer"). One figure: a hunter in MH Rise: Sunbreak's own armour pieces, face and hairstyle, in the
// game's own motions (the hub's motion lists, 2026-12-07). The colour rules are the game's own shaders' (READ 2026-12-08:
// render/piece.js); its lighting, gloss and metal are not, so it draws under generic lighting. The face takes the
// character creator's own rows (the Hunter panel's tabs, 2026-12-08), its eyebrows, facial hair and makeup among them. Not read
// yet, so not offered: weapons, the Guild Card -- their panels are hidden or say so.
//
// Forked from the MHW Armor Viewer's app.js (2026-12-07) on THE SHARED VIEWER BASE (docs/base; the plan:
// C:\Coding Repos\VIEWER-BASE-PLAN.md): the render core and the UI -- Hunter Slots, Armor Pieces, Hunter, the Lighting,
// Camera and Effects panels, the camera bar, capture and Save / Open -- are the base's. This file is MH Rise's: its data
// (docs/adapter.js maps it for the base), the innerwear under an empty slot, the session and set shapes. The weapon,
// stance and pose code of the MHFU / MHW apps is kept (it runs on empty lists) for the day those are read.
//
// Data (scripts/build_viewer.py, from Rise-Extract\raw; see armor.json `_about`):
//   armor.json      the game's armour table (names, the model each gender draws, rarity), every piece (its glb, the
//                   bone of each skin joint, its dye mask's cover and own colours), the face, the hairstyles, the innerwear
//   models/<g>      one glb per piece, each skinned to the player skeleton by bone name
import * as THREE from 'three';
import { createStage } from './base/render/stage.js';
import { createFx } from './base/render/fx.js';
import { initAssets, loadJson, loader, bust, poseCache } from './base/render/assets.js';
import { setBiasUnitsPerStep } from './base/render/material.js';
import { PoseDriver } from './base/render/pose.js';
import { playerBone, gidBonesOf } from './base/render/skeleton.js';
import { createFloorGrid } from './base/render/grid.js';
import { loadPiece, releasePiece, restoreBind, dyeShow, SKIN_K, bindFaceMaps, bindScalp } from './render/piece.js?v=7';
import * as adapter from './adapter.js?v=6';
import { createLightingPanel } from './base/ui/lighting-panel.js';
import { createEffectsPanel } from './base/ui/effects-panel.js';
import { createGuildPanel } from './base/ui/guild-panel.js';
import { createArmorPanel } from './base/ui/armor-panel.js';
import { createHunterPanel } from './base/ui/hunter-panel.js';
import { createWeaponPanel, orderClasses } from './base/ui/weapon-panel.js';
import { createPigment } from './base/ui/pigment.js';
import { createColourRows } from './base/ui/colour-rows.js';
import { createSaveOpen } from './base/ui/save-open.js';
import { createAnimationPanel } from './base/ui/animation-panel.js';
import { createCameraBar } from './base/ui/camera-bar.js';
import { createCapture } from './base/ui/capture.js';
import { createCameraPanel } from './base/ui/camera-panel.js';

// the game this viewer shows, for the shared base (docs/game.js)
const GAME = window.VIEWER_GAME;
// the Weapon panel's class rows (game.weaponRows: no weapons in this version)
const weaponPanel = createWeaponPanel(GAME, {});
// the adapter (docs/adapter.js) reads the app's objects through these, lazily: set before anything asks it
adapter.setApp({ get DATA(){ return DATA; }, get WEAPONS(){ return WEAPONS; }, get state(){ return state; }, worn: slot => worn(slot),
                 hairHex: () => colourNow('hair') });

// the page's test hooks; base/ui/capture.js hangs its own on it when it is built, so it exists from the start
window.__view = {};
const errEl = document.getElementById('err');
const errors = [];
window.__errors = errors;
function noteError(msg){ errors.push(String(msg)); errEl.textContent = String(msg); }
addEventListener('error', e => noteError('ERROR: ' + e.message));
addEventListener('unhandledrejection', e => noteError('ERROR: ' + ((e.reason && e.reason.message) || e.reason)));

const DATA = await loadJson('armor.json');
// NO WEAPONS in this version: the MHFU app's weapon code runs on empty lists (its panel is hidden below)
const WEAPONS = { classes: [], weapons: {}, models: {} };
const SLOTS = DATA.slots;                            // helm, body, arm, wst, leg

const MARGIN = 1.25;
const viewport = document.getElementById('viewport');
const stage = createStage(viewport, { margin: MARGIN });
const { renderer, scene, camera, controls, world } = stage;
const head = stage.lights.head;     // the headlight; the render loop keeps it on the camera
initAssets(renderer);
// post-processing (base/render/fx.js), switched in only when an effect is on: with every effect off the frame is the
// plain renderer.render
const fx = createFx(renderer, scene);
const SCENE = null;                  // GU's dev scene runs (?scene=); this app has none

let restoring = true;                // the boot fires the same handlers; nothing saves until it is done

// ---- Lighting and Effects: the shared base's panels ------------------------------------------------------------------
const lightPanel = createLightingPanel(GAME, { stage, scene, camera: () => camera, onChange: () => saveState() });
let fxFocusLive = 0, fxFocusTick = 0;
const fxPanel = createEffectsPanel(GAME, { fx: () => fx, focusLive: () => fxFocusLive, onChange: () => saveState() });

// ---- the camera bar's icons ------------------------------------------------------------------------------------------
const ICON = {
  orbit:  '<circle cx="12" cy="12" r="3.2"/><ellipse cx="12" cy="12" rx="9.6" ry="4.3" transform="rotate(-30 12 12)"/>',
  pan:    '<path d="M12 3.5v17M3.5 12h17M12 3.5 9.6 6M12 3.5 14.4 6M12 20.5 9.6 18M12 20.5 14.4 18M3.5 12 6 9.6M3.5 12 6 14.4M20.5 12 18 9.6M20.5 12 18 14.4"/>',
  camera: '<path d="M3.5 8.6h3.2L8.2 6.5h7.6l1.5 2.1h3.2v10.4H3.5V8.6Z"/><circle cx="12" cy="13.6" r="3.3"/>',
  rec:    '<circle cx="12" cy="12" r="5.6" fill="currentColor" stroke="none"/>',
  stop:   '<rect x="7" y="7" width="10" height="10" rx="1.6" fill="currentColor" stroke="none"/>',
  check:  '<path d="m5 12.6 4.6 4.6L19 7.4"/>',
  eye:    '<path d="M2.5 12c2.4-4 5.6-6 9.5-6s7.1 2 9.5 6c-2.4 4-5.6 6-9.5 6s-7.1-2-9.5-6Z"/><circle cx="12" cy="12" r="3"/>'
};
function setIcon(btn, key){ btn.querySelector('svg').innerHTML = ICON[key]; }
function setLabel(btn, label, tip){ btn.setAttribute('aria-label', label); btn.title = label + ': ' + tip; }

// ---- pose ----------------------------------------------------------------------------------------------------------------
// The game's own motions (armor.json poses: the hub's motion lists, scripts/build_poses.py), played on an off-screen proxy and copied to every piece
// by bone id each frame (base/render/pose.js), as the MHFU and GU Armor Viewers play theirs.
//   THE PROXY is the gender's RIG (poses/rig_<g>.glb: the gender's base skeleton, player/mod/<g>/bone/<g>_shadow.mesh,
// which carries every bone the motions drive), its nodes named "<id>:<id>" with an "_s" leaf, as every piece's are. No mesh is skinned to
// all of it, so the base's skin-indexed lookup is handed a mesh-free skinned rig over its leaves (the MHFU app's way).
//   THE CLIPS are one file per motion list, shared by both genders (the two bodies list their bones in a different
// order, so the files name bones by id): the list's animations are bound to the rig of the gender shown, by name.
//   THE TRAVEL is on the clips' node "reference" (LMT bone 0xFFFFFFFF), held at the origin so the hunter stays in frame
// (the base's holdReference, as the MHW Monster Viewer); the base's own anchors (the root bone's x / z, the lowest bone
// on the rest ground) run as they do for GU's motions.
const leafGid = name => {                 // three.js names "20:20_s" "2020_s": the halves are the bone id
  const m = /^(\d+)_s$/.exec(name || ''), d = m && m[1];
  return d && d.length % 2 === 0 && d.slice(0, d.length / 2) === d.slice(d.length / 2) ? +d.slice(0, d.length / 2) : null;
};
class RisePoseDriver extends PoseDriver {
  async play(entry, opt){
    const key = entry.file + '#' + entry.rig;
    if (!poseCache.get(key)){
      let rig = poseCache.get('rig:' + entry.rig);
      if (!rig){
        const g = await loader.loadAsync(bust(entry.rig));
        const leaves = [];
        g.scene.traverse(o => { const k = leafGid(o.name); if (k !== null) leaves.push([k, o]); });
        leaves.sort((a, b) => a[0] - b[0]);
        const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
        g.scene.add(mesh); g.scene.updateMatrixWorld(true);
        mesh.bind(new THREE.Skeleton(leaves.map(x => x[1])));
        rig = { scene: g.scene, joints: leaves.map(x => ({ gid: x[0], leaf: true })), bind: [] };
        g.scene.traverse(o => rig.bind.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
        poseCache.set('rig:' + entry.rig, rig);
      }
      let anim = poseCache.get('anim:' + entry.file);
      if (!anim){ anim = await loader.loadAsync(bust(entry.file)); poseCache.set('anim:' + entry.file, anim); }
      poseCache.set(key, { scene: rig.scene, animations: anim.animations, userData: { bind: rig.bind, joints: rig.joints } });
    }
    const g = poseCache.get(key);
    return super.play(Object.assign({}, entry, { file: key }),
                      Object.assign({ holdReference: true }, opt, { joints: g.userData.joints }));
  }
}
const pose = new RisePoseDriver({ frame: world, onError: msg => noteError(msg) });
const mounted = {};                       // helm/body/arm/wst/leg/face/hair -> root
function activeMounts(){ return Object.values(mounted); }

// ---- the camera (base/ui/camera-panel.js) ----------------------------------------------------------------------------
const camPanel = createCameraPanel(GAME, {
  get SCENE(){ return SCENE; },
  get activeMounts(){ return activeMounts; },
  get camera(){ return camera; },
  get controls(){ return controls; },
  get figure(){ return 'hunter'; },
  get figureBounds(){ return figureBounds; },
  get fitPlanes(){ return fitPlanes; },
  get fitRenderer(){ return fitRenderer; },
  get fx(){ return fx; },
  get fxPanel(){ return fxPanel; },
  get head(){ return head; },
  get paintSpin(){ return camBar.paintSpin; },
  get playerBone(){ return playerBone; },
  get pose(){ return pose; },
  get renderer(){ return renderer; },
  get restoring(){ return restoring; },
  get saveState(){ return saveState; },
  get setIcon(){ return setIcon; },
  get setLabel(){ return setLabel; },
  get viewport(){ return viewport; },
  get world(){ return world; },
});
const { FLY_SPEED, applyCameraState, applyLens, cameraState, figureCenter, fly, focalOfSlider, focusDistance, leaveFly,
        lensCamera, lensEdit, lensFileState, paintCamMode, paintFlySpeed, paintOrbitLock, setCamMode, setFaceLock,
        setFlySpeed, setFocal, setFov, speedOfSlider, stepFly, viewDistance } = camPanel;

function fitRenderer(){
  stage.fit();
  const sz = renderer.getSize(new THREE.Vector2());
  fx.setSize(sz.x, sz.y, renderer.getPixelRatio(), camPanel.lensState);
}
// THE ONE RENDER ENTRY for the loop, the Screenshot button and the recorder: the composer when an effect is on, the
// plain render through the lens's camera otherwise
const _aniso = new THREE.Vector2(1, 1);
function renderFrame(t){
  camPanel.frameNo++;
  const cam = lensCamera();
  plateUpdate(cam);
  const dof = fxPanel.state.dof;
  const following = fx.active && dof.on && dof.follow;
  const focus = following ? focusDistance(t !== undefined) : dof.focus;
  fxFocusLive = focus;
  _aniso.set(camPanel.lensState.type === 'anamorphic' ? 1 / camPanel.lensState.squeeze : 1, 1);
  fx.feed({ time: t === undefined ? performance.now() / 1000 : t,
            mask: document.documentElement.classList.contains('chroma'), aspect: camera.aspect,
            focus, near: cam.near, far: cam.far, ortho: !!cam.isOrthographicCamera, aniso: _aniso });
  if (following && ((++fxFocusTick) % 15) === 0) fxPanel.paintFocusLive();
  if (fx.active) fx.render(cam); else renderer.render(scene, cam);
}

// ---- framing ------------------------------------------------------------------------------------------------------------
// Under a clip a skinned mesh keeps its rest bounds, so the pose driver's own bounds -- the union of the whole loop --
// and its body centre win where it has them.
function figureBounds(){
  const objs = activeMounts();
  if (!objs.length) return null;
  const box = new THREE.Box3();
  if (pose.bounds && !pose.bounds.isEmpty()) box.copy(pose.bounds);
  else objs.forEach(o => box.expandByObject(o));
  if (box.isEmpty()) return null;
  const size = box.getSize(new THREE.Vector3());
  const c = box.getCenter(new THREE.Vector3());
  if (pose.center) c.copy(pose.center);
  return { box, size, c };
}
function frameAll(){
  if (camPanel.camMode === 'fly') leaveFly({ keepTarget: true });   // Fit to View is an orbit view
  const fb = figureBounds();
  if (!fb) return;
  const { box, size, c } = fb;
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const reachY = Math.max(box.max.y - c.y, c.y - box.min.y) * 2;
  const reachX = Math.max(box.max.x - c.x, c.x - box.min.x) * 2;
  const dist = Math.max((Math.max(size.y, reachY) * 0.5) / Math.tan(vFov / 2),
                        (Math.max(size.x, reachX) * 0.5) / Math.tan(vFov / 2) / camera.aspect) * MARGIN + size.z * 0.5;
  controls.target.copy(c);
  camera.position.copy(c).add(new THREE.Vector3(0, 0, dist));
  fitPlanes(dist);
  camera.updateProjectionMatrix(); controls.update();
}
document.getElementById('fitBtn').onclick = () => frameAll();
// The clip planes follow the camera's distance every frame (GU's)
function fitPlanes(dist){
  if (!(dist > 0)) dist = viewDistance();
  const near = Math.min(dist / 4, Math.max(1e-4, dist * dist / 4194));
  const far = Math.max(50, dist * 20);
  if (Math.abs(near - camera.near) > near * 0.02 || Math.abs(far - camera.far) > far * 0.02){
    camera.near = near; camera.far = far; camera.updateProjectionMatrix();
  }
}
// the base material's depth-bias steps (no MH Rise material uses them: kept so the base's materials draw as in the other
// viewers)
const BIAS_STEP_M = 0.0005;
function updateDepthBias(){
  const dist = viewDistance();
  let lsb;
  if (camPanel.lensState.type === 'ortho'){ const rc = lensCamera(); lsb = (rc.far - rc.near) / 16777216; }
  else lsb = dist * dist / camera.near / 16777216;
  if (lsb > 0) setBiasUnitsPerStep(BIAS_STEP_M / lsb);
}

// ---- the floor grid (base/render/grid.js), a camera bar toggle -----------------------------------------------------
// The floor is where the figure's soles are: the lowest point of its meshes as they stand (GU's rule)
const floorAt = { key: null, y: 0, centre: new THREE.Vector3(), reach: 1 };
function figureFloor(){
  const roots = activeMounts();
  const clip = pose.action ? pose.action.getClip() : null;
  const key = [pose.ground, clip ? clip.uuid : ''].concat(roots.map(r => r.uuid)).join('|');
  if (key === floorAt.key) return floorAt;
  const box = new THREE.Box3(), v = new THREE.Vector3();
  for (const root of roots) root.traverse(o => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
    for (let p = o; p; p = p.parent) if (!p.visible) return;
    const n = o.geometry.attributes.position.count;
    for (let i = 0; i < n; i += 2){ o.getVertexPosition(i, v); box.expandByPoint(v.applyMatrix4(o.matrixWorld)); }
  });
  if (box.isEmpty()) return floorAt;
  floorAt.key = key;
  floorAt.y = box.min.y;
  box.getCenter(floorAt.centre);
  floorAt.reach = 0.5 * Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  return floorAt;
}
const floorGrid = createFloorGrid({ scene, floor: () => figureFloor().y,
                                    centre: out => out.copy(figureFloor().centre), reach: () => figureFloor().reach });

// ---- the camera bar and the Camera panel's controls (base/ui/camera-bar.js) ----------------------------------------
const camBar = createCameraBar(GAME, {
  get FLY_SPEED(){ return FLY_SPEED; },
  get SCENE(){ return SCENE; },
  get applyLens(){ return applyLens; },
  get camPanel(){ return camPanel; },
  get controls(){ return controls; },
  get floorGrid(){ return floorGrid; },
  get focalOfSlider(){ return focalOfSlider; },
  get fxPanel(){ return fxPanel; },
  get lensEdit(){ return lensEdit; },
  get paintCamMode(){ return paintCamMode; },
  get saveState(){ return saveState; },
  get setCamMode(){ return setCamMode; },
  get setFaceLock(){ return setFaceLock; },
  get setFlySpeed(){ return setFlySpeed; },
  get setFocal(){ return setFocal; },
  get setLabel(){ return setLabel; },
  get speedOfSlider(){ return speedOfSlider; },
});
// no pointer lock (a touch device): the first-person camera is not offered
if (!('requestPointerLock' in document.body)){
  document.getElementById('flyBtn').hidden = true;
  document.querySelector('#camMode option[value=fly]').disabled = true;
}

// ---- what is worn -------------------------------------------------------------------------------------------------------
const LS_KEY = 'mhrise-armor-viewer';
const clone = o => JSON.parse(JSON.stringify(o));
const hexRGB = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const isHex = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

// THE WEAPON CLASSES: weapons.json's (each model's class is the game's, BOOT 0x089785A8), in GU's Guild Card order, each
// with its motion pack (the class's own list, wNN: armor.json poses, labelled by class) -- the Stance list and the
// stances file
const packOf = name => { const P = (DATA.poses.f || []).find(x => x.label === name); return P ? P.id : null; };
const W_CLASSES = orderClasses(WEAPONS.classes.filter(n => (WEAPONS.weapons[n] || []).length).map(n => ({ name: n, key: packOf(n) })),
                               adapter.classNameOf);
const wClass = name => W_CLASSES.find(c => c.name === name) || null;

// A slot holds an ARMOUR RECORD id (armor.json: the record index + 1; 0 = nothing). A PIGMENT ROW is the shared base's
// (its colour for the worn piece's dye-able region, or 'default' = the game's own). cloth: the innerwear an empty slot shows (0 alpha, 1 beta).
// THE POSE: { list, clip } ('' = Bind Pose).
// THE WEAPON: the MHFU app's shape, kept empty.
const PIG_DEFAULT = { helm: 'default', body: 'default', arm: 'default', wst: 'default', leg: 'default' };
// THE COLOURS (col): one per Hunter panel colour row, null = Default (the material file's own colour) or '#rrggbb'.
// brow, facial, mk1-3: Brow Color, Facial Hair Color, each Makeup's Color -- their Default is the loaded preset's own
const COLOUR_PARTS = ['hair', 'eyeR', 'eyeL', 'lash', 'brow', 'facial', 'mk1', 'mk2', 'mk3'];
const FACE_COLOURS = ['brow', 'facial', 'mk1', 'mk2', 'mk3'];
// THE FACE (armor.json face; scripts/build_viewer.py read_face has what is READ and INFERRED). `chara` holds the
// character creator's values for the hunter's face, null = the body type's first Character Type as its first preset
// has it:
//   ct, ft   Character Type (a place in the body type's 15) and Face Type (0-4: that type's five presets)
//   sl       the creator's 27 sliders in menu order. The 13 with a face shape are drawn; the others (the brows, eyes
//            and mouth the game moves by bones) are carried as the preset has them
//   skin     Skin Tone [X, Y], a place on the skin tone map        age, muscle   Age, Muscle Definition
//   lash     Eyelash Length 1-3
//   brow     Brow Shape, facial: Facial Hair Shape (the creator's numbers as a preset holds them)
//   makeup   Makeup 1-3, each [Type, Vertical Position, Horizontal Position, Vertical Size, Horizontal Size, Glossy,
//            Metallic, Transparent, Luminous]. Glossy and Metallic are carried, not drawn (the viewer binds no gloss
//            or metal on any material). Their colours are Hunter panel rows (COLOUR_PARTS).
const FACE = DATA.face || null;
const clampN = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function presetChara(g, ct, ft){
  const types = FACE.types[g];
  ct = Number.isInteger(ct) && ct >= 0 && ct < types.length ? ct : 0;
  ft = [0, 1, 2, 3, 4].includes(ft) ? ft : 0;
  const r = DATA.presets[types[ct].preset][ft];
  return { ct, ft, sl: r.sl.slice(), skin: r.skin.slice(), age: r.age, muscle: r.muscle, lash: r.lash,
           brow: r.brow, facial: r.facial, makeup: r.makeup.map(m => [m[0], m[1], m[2], m[3], m[4], m[6], m[7], m[8], m[9]]) };
}
// the creator's colour (Hue 0-360, Saturation and Contrast 0-100) as the '#rrggbb' of its linear value, the build's way
// (scripts/build_viewer.py hsv_rgb, hexof: INFERRED there)
function hsvHex(c){
  const h = (c[0] % 360) / 60, s = c[1] / 100, v = c[2] / 100;
  const f = n => { const k = (n + h) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  const enc = x => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
  return '#' + [f(5), f(3), f(1)].map(x => Math.round(clampN(enc(x), 0, 1) * 255).toString(16).padStart(2, '0')).join('');
}
// a saved face, every field type-guarded onto its preset
function charaOf(c, g){
  if (!FACE || !c || typeof c !== 'object') return null;
  const o = presetChara(g, c.ct, c.ft);
  if (Array.isArray(c.sl) && c.sl.length === o.sl.length && c.sl.every(Number.isFinite)) o.sl = c.sl.map(v => clampN(v, -2, 2));
  if (Array.isArray(c.skin) && c.skin.length === 2 && c.skin.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) o.skin = c.skin.slice();
  if (Number.isFinite(c.age)) o.age = clampN(c.age, -1, 1);
  if (Number.isFinite(c.muscle)) o.muscle = clampN(c.muscle, 0, 1);
  if ([1, 2, 3].includes(c.lash)) o.lash = c.lash;
  if (Number.isInteger(c.brow) && c.brow >= 0 && c.brow <= 32) o.brow = c.brow;
  if (Number.isInteger(c.facial) && c.facial >= 1 && c.facial <= 28) o.facial = c.facial;
  if (Array.isArray(c.makeup) && c.makeup.length === 3 && c.makeup.every(m => Array.isArray(m) && m.length === 9 && m.every(Number.isFinite)))
    o.makeup = c.makeup.map(m => [clampN(m[0] | 0, 1, 72), clampN(m[1], 0, 1), clampN(m[2], 0, 1), clampN(m[3], 0.25, 2), clampN(m[4], 0.25, 2),
                                  clampN(m[5], 0, 1), clampN(m[6], 0, 1), clampN(m[7], 0, 1), clampN(m[8], 0, 1)]);
  return o;
}
const DEFAULTS = { g: 'f', type: 'all', helm: 0, body: 0, arm: 0, wst: 0, leg: 0, face: 0,
                   hair: adapter.defaultHair('f'),    // a place in the one list of 62 hairstyles (adapter.js)
                   hl: 62,              // that list's mark: a save without it held a per-gender place (hunterOf)
                   cloth: 0,
                   col: { hair: null, eyeR: null, eyeL: null, lash: null, brow: null, facial: null, mk1: null, mk2: null, mk3: null },
                   chara: null,         // the face's creator values (above); null = the first preset of the body type
                   pig: clone(PIG_DEFAULT), pigDev: [null, null, null, null, null],
                   pose: adapter.defaultPose(),   // the equipment preview's loop (adapter.js)
                   weapon: { cls: '', model: '', drawn: false, stance: '', attach: '' } };
function pigRowOf(v){
  if (v && typeof v === 'object' && typeof v.on === 'boolean' && isHex(v.hex)) return { on: v.on, hex: v.hex.toLowerCase() };
  return 'default';
}
// A hunter, every field type-guarded onto the defaults: what a save or a slot wrote is never trusted as it stands
function hunterOf(h){
  const o = clone(DEFAULTS);
  if (!h || typeof h !== 'object') return o;
  if (h.g === 'f' || h.g === 'm') o.g = h.g;
  for (const k of SLOTS) if (Number.isInteger(h[k]) && h[k] >= 0) o[k] = h[k];
  for (const k of ['face', 'hair']) if (Number.isInteger(h[k]) && h[k] >= 0) o[k] = h[k];
  // a save from before the hairstyles were one list: its place was in its own gender's files
  if (h.hl !== DEFAULTS.hl && Number.isInteger(h.hair)) o.hair = h.hair + adapter.hairShift(o.g);
  o.chara = charaOf(h.chara, o.g);
  if (h.col && typeof h.col === 'object') for (const k of COLOUR_PARTS) if (isHex(h.col[k])) o.col[k] = h.col[k].toLowerCase();
  if (h.pig && typeof h.pig === 'object') for (const s of SLOTS) o.pig[s] = pigRowOf(h.pig[s]);
  if (h.pose && typeof h.pose === 'object' && typeof h.pose.list === 'string' && typeof h.pose.clip === 'string')
    o.pose = { list: h.pose.list, clip: h.pose.clip };
  const w = h.weapon;
  if (w && typeof w === 'object'){
    if (typeof w.cls === 'string' && (w.cls === '' || wClass(w.cls)))
      o.weapon = { cls: w.cls, model: typeof w.model === 'string' ? w.model : '', drawn: w.drawn === true,
                   stance: typeof w.stance === 'string' ? w.stance : '',
                   attach: attachOf(w) };
  }
  return o;
}
// THE ATTACHMENT (one at a time): '' none, 'barrel' (flag 0x20: the Light Bowgun's Long Barrel, the Heavy's Power
// Barrel), 'silencer' (Light, 0x10), 'shield' (Heavy, 0x80). An earlier build of this port held checkboxes (`parts`, its
// barrel once called `scope`): the first one set, in that order, is kept.
function attachOf(w){
  if (['', 'barrel', 'silencer', 'shield'].includes(w.attach)) return w.attach;
  const p = w.parts && typeof w.parts === 'object' ? w.parts : {};
  return p.barrel === true || p.scope === true ? 'barrel' : p.silencer === true ? 'silencer' : p.shield === true ? 'shield' : '';
}
const state = clone(DEFAULTS);
let SAVED = null;
try { SAVED = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (_) {}
if (!SAVED || typeof SAVED !== 'object') SAVED = null;
const savedAny = (() => { try { return localStorage.getItem(LS_KEY) !== null; } catch (_) { return false; } })();
if (SAVED) Object.assign(state, hunterOf(SAVED));
let savedChain = SAVED && Array.isArray(SAVED.chain) ? { chain: SAVED.chain, chainLoop: !!SAVED.chainLoop } : null;

const recById = Object.fromEntries(SLOTS.map(s => [s, new Map(DATA.armor[s].map(r => [r.id, r]))]));
// the record worn in a slot (0: none)
const worn = slot => (state[slot] ? recById[slot].get(state[slot]) || null : null);

// The model a slot draws: the worn record's model for this gender. With nothing worn: the head draws no armour (the
// hairstyle shows); the chest, arms, waist and legs draw the innerwear the Hunter panel picks (armor.json inner: which
// one the game draws is not read).
// A DEBUG OVERRIDE (window.__view.dev({ slot: piece key })): a model outside the lists, to look at it -- how the models
// the armour table cannot place were identified (Rise-Extract\CLAUDE.md). Never saved, cleared by dev().
const devModel = {};
async function devWear(m){
  for (const k of Object.keys(devModel)) delete devModel[k];
  Object.assign(devModel, m || {});
  await refresh();
}
function modelFor(slot){
  if (devModel[slot] !== undefined) return devModel[slot];
  const r = worn(slot);
  if (r) return r[state.g] || null;
  if (slot === 'helm') return null;
  const inner = DATA.inner && DATA.inner[state.g] && DATA.inner[state.g][slot];
  return (inner && inner[state.cloth]) || null;
}
const pieceRec = slot => { const k = modelFor(slot); return k ? DATA.pieces[k] || null : null; };

// ---- the hunter's colours (base/ui/colour-rows.js; game.js colourParts) -----------------------------------------------------
// Hair Color, Pupil Color (Right) and (Left), Eyelash Color, Brow Color, Facial Hair Color and each Makeup's Color: the
// character creator's own rows and words. The shaders' rules are READ (render/piece.js):
//   hair  PL_Hair of the hairstyle: Hair_Color x the map
//   eyes  PL_NPC_eye: the iris region x Eye_Color (render/piece.js eyeMaterial)
//   face  PL_EditFace: the brows, facial hair and three makeup layers (applyChara below)
// A row's state is the base's: null (or 'default') = Default, or a '#rrggbb'. DEFAULT IS THE LOADED CHARACTER TYPE / FACE
// TYPE'S OWN COLOUR (armor.json presets; defaultColourOf). A creator colour is taken as a linear value (INFERRED: the first
// preset's eye colour is the face file's Eye_Color, number for number), shown on a row as its sRGB hex.
const colourOf = part => { const v = colourRows.charColor[part]; return isHex(v) ? v.toLowerCase() : null; };
const ownColours = DATA.defaults || {};     // { hair, eye: '#rrggbb' }: the creator's first preset (build_viewer.py)
function defaultColourOf(part){
  if (FACE){
    // EVERY ROW'S DEFAULT IS THE LOADED CHARACTER TYPE / FACE TYPE'S OWN COLOUR (armor.json presets): a preset is one
    // look -- its brows and facial hair are coloured to go with its hair (the second male type is blond throughout)
    const c = charaNow(), r = DATA.presets[FACE.types[state.g][c.ct].preset][c.ft];
    const own = { hair: r.hair, eyeR: r.eyeR, eyeL: r.eyeL, lash: r.lashColor, brow: r.browColor, facial: r.facialColor };
    const v = FACE_COLOURS.includes(part) && part[0] === 'm' ? r.makeup[+part[2] - 1][5] : own[part];
    if (Array.isArray(v)) return hsvHex(v);
  }
  const v = ownColours[part === 'hair' || part === 'lash' ? part : 'eye'];
  return isHex(v) ? v : null;
}
const colourNow = part => colourOf(part) || defaultColourOf(part);
const _scalpCol = new THREE.Color();
function applyHunterColours(){
  const hair = colourOf('hair'), eye = { r: colourOf('eyeR'), l: colourOf('eyeL') }, lash = colourOf('lash');
  for (const [k, root] of Object.entries(mounted)){
    if (k === 'face' && root.userData.ownFace === false) continue;      // a head piece's own face (refresh)
    for (const mat of (root.userData.mats || [])){
      const ud = mat.userData, type = (ud.mdf || {}).type;
      if (type === 'PL_Hair' && k === 'hair'){
        // the row's own colour, else the loaded preset's (the hair files' own Hair_Color is white in every file)
        mat.color.set(hair || defaultColourOf('hair'));
      } else if (ud.face){
        // the scalp under the hair takes the hair's colour (the face shader's Hair_Color)
        _scalpCol.set(hair || defaultColourOf('hair') || '#000000');
        ud.face.scalpColor.value.set(_scalpCol.r, _scalpCol.g, _scalpCol.b, ud.face.scalp.value ? 1 : 0);
      } else if (type === 'Eyelash'){
        // Eyelash Color: the row's, else the loaded preset's, else the lash material's own Eyelash_Color (black)
        const c = lash || defaultColourOf('lash');
        if (c) mat.color.set(c); else if (Array.isArray(ud.color)) mat.color.setRGB(ud.color[0], ud.color[1], ud.color[2]);
      } else if (ud.eye){
        // Pupil Color: the row's, else the loaded preset's, else the face material's own Eye_Color
        const c = eye[ud.eye.side] || defaultColourOf(ud.eye.side === 'l' ? 'eyeL' : 'eyeR');
        if (c) ud.eye.colour.value.set(c); else ud.eye.colour.value.setRGB(ud.eye.own[0], ud.eye.own[1], ud.eye.own[2]);
      }
    }
  }
}
const colourRows = createColourRows(GAME, {
  openPalette: (...a) => pigPanel.openCharacter(...a),
  get saveState(){ return saveState; },
  scene,
  defaultColour: part => defaultColourOf(part),
  applyColours: () => { applyHunterColours(); applyChara(); if (armourReady) applyArmourColours(); },
});
colourRows.buildColorLists();
// the rows' state as the hunter holds it, and back onto the rows
function colourState(){
  state.col = Object.fromEntries(COLOUR_PARTS.map(k => [k, colourOf(k)]));
}
function paintColourRows(){
  for (const k of COLOUR_PARTS){ colourRows.charColor[k] = state.col[k]; colourRows.paintRow(k); }
}

// ---- pigment (base/ui/pigment.js) -------------------------------------------------------------------------------------------
// A row colours the worn piece's dye-able region (docs/adapter.js dyeable / defaultPigHex; applyArmourColours below).
const rowPig = {};
const slotPigment = {};
let colourQueued = false;
function queueColours(){
  if (colourQueued) return;
  colourQueued = true;
  queueMicrotask(() => { colourQueued = false; applyAllColours(); });
}
for (const sl of SLOTS) Object.defineProperty(slotPigment, sl, {
  enumerable: true, get: () => rowPig[sl] || null, set: v => { rowPig[sl] = v || null; queueColours(); } });
function pigmentOf(){ return null; }
const rgb255 = h => isHex(h) ? hexRGB(h) : null;
const pigPanel = createPigment(GAME, {
  SLOTS, slotPigment, rgb255,
  get saveState(){ return saveState; },
  DEVIANTS: [],
  deviant: { on: false, a: '#000000', b: '#000000', anim: 'fade' },
  deviantMix: () => 0,
  defaultPigHex: slot => adapter.defaultPigHex(slot),
  dyeable: slot => adapter.dyeable(slot),
  dyeableNoneReason: 'Nothing is worn: the innerwear shows',
  pigmentColours: () => adapter.pigmentColours(),
  pigmentSections: () => adapter.pigmentSections(),
});
const { followDefaultPig, paintDyeable, pigOnDef, readSlotPigments, applyPigDef } = pigPanel;
var armourReady = true;   // hoisted: the hunter's colour rows are built first and must not reach the rows before this
const PIG_NONE = pigPanel.PIG_NONE;
// the rows, as the hunter's state holds them
function pigStateOfRows(){
  const o = {};
  for (const sl of SLOTS) o[sl] = pigOnDef.has(sl) ? 'default'
    : { on: document.getElementById('pgOn_' + sl).checked, hex: document.getElementById('pg_' + sl).value.toLowerCase() };
  return o;
}
// the hunter's rows onto the panel: Default rows take the worn piece's own colour (and follow the armour from here)
function applyPigRows(pig, pigDev){
  applyPigDef(SLOTS.filter(sl => pig[sl] === 'default'));
  for (const sl of SLOTS){
    const v = pig[sl], cb = document.getElementById('pgOn_' + sl), col = document.getElementById('pg_' + sl);
    if (v === 'default'){ const h = adapter.defaultPigHex(sl); cb.checked = !!h; col.value = h || PIG_NONE; }
    else { cb.checked = v.on; col.value = v.hex; }
  }
  document.getElementById('pgOn_all').checked = false; document.getElementById('pg_all').value = PIG_NONE;
  pigPanel.applySlotDev(pigDev || [null, null, null, null, null]);
  readSlotPigments(); paintDyeable();
}
// THE DYE MASK (the Pigment panel's tick): every piece with a colour mask in grey, the region a pigment changes in
// magenta (render/piece.js dyeShow)
const maskCb = document.getElementById('maskdbg');
maskCb.checked = false;
if (maskCb.closest('label')) maskCb.closest('label').title = "The piece's color mask: the red region (the one a pigment changes here) and the green region";
maskCb.addEventListener('change', () => { dyeShow.value = maskCb.checked ? 1 : 0; });
// THE ARMOUR'S COLOURS onto each worn piece (render/piece.js dyeMaterial). Each material starts on its own two colours
// (S_col_R, S_col_G); the slot's pigment row, off Default, replaces the RED region's (INFERRED: docs/adapter.js). The
// innerwear (nothing worn) keeps its own.
const _pig = new THREE.Color();
function applyArmourColours(){
  for (const sl of SLOTS){
    const root = mounted[sl], rec = worn(sl);
    if (!root || !root.userData.mats) continue;
    const pick = rec && !pigOnDef.has(sl) ? rowPig[sl] : null;
    if (pick) _pig.setRGB(pick[0] / 255, pick[1] / 255, pick[2] / 255, THREE.SRGBColorSpace);
    for (const m of root.userData.mats){
      const u = m.userData.dye, own = m.userData.scol;
      if (!u || !own) continue;
      if (pick) u.uDyeA.value.set(_pig.r, _pig.g, _pig.b); else u.uDyeA.value.set(own[0][0], own[0][1], own[0][2]);
    }
  }
}
// the hunter's colours and the armour's onto whatever is mounted (the rows' applyColours runs both)
function applyAllColours(){ colourRows.applyCharColors(performance.now() / 1000); }

// ---- mounting -----------------------------------------------------------------------------------------------------------
// Each slot loads on its own ticket: a fast scroll through a list fires faster than models load, and a load that comes
// back stale drops its result instead of mounting it.
const shown = {};                         // the piece record each slot is showing
const ticket = {};
function unmount(k){
  if (mounted[k]){ world.remove(mounted[k]); releasePiece(mounted[k]); delete mounted[k]; delete shown[k]; }
}
async function mountOne(k, rec){
  const t = ticket[k] = (ticket[k] || 0) + 1;
  if (shown[k] === rec && mounted[k]) return;
  if (!rec){ unmount(k); return; }
  const root = await loadPiece(rec, { wire: camBar.wireOn });
  if (t !== ticket[k]){ releasePiece(root); return; }
  unmount(k);
  root.userData.slot = k;
  world.add(root); mounted[k] = root; shown[k] = rec;
}

// ONE SKELETON FOR EVERY MODEL. The armour pieces and the face share one bind frame (Root at the hips; both genders'
// bones stand in the same places); the hairstyles are authored in another, with Neck_00 at the origin (READ from the
// files: a hairstyle's Head_00 is at 0, 0.128, 0.035 against the body's 0, 0.509, -0.02, and its Root is left at the
// origin too, so the Root does not place it). The game joins models by bone name, so each model here is placed so that
// one bone it shares with the body lands on the body's: the HEAD bone for the face, the hairstyle and the helm (what
// they hang on), else its first shared bone (parent-first) -- a rigid move of the model's root, identity for the armour
// itself. The body is the first mounted of chest, legs, arms, waist, head; with none, the face.
const _am = new THREE.Matrix4(), _ap = new THREE.Matrix4(), _ai = new THREE.Matrix4();
const HEAD_GID = (DATA.aim && DATA.aim.head) != null ? DATA.aim.head : GAME.aimJoints.head;
function alignMounts(){
  const ref = ['body', 'leg', 'arm', 'wst', 'helm', 'face'].map(k => mounted[k]).find(Boolean);
  if (!ref) return;
  ref.position.set(0, 0, 0); ref.quaternion.identity(); ref.scale.set(1, 1, 1);
  ref.updateMatrixWorld(true);
  const refBones = new Map(gidBonesOf(ref).map(b => [b.gid, b.node]));
  for (const root of Object.values(mounted)){
    if (root === ref) continue;
    root.position.set(0, 0, 0); root.quaternion.identity(); root.scale.set(1, 1, 1);
    root.updateMatrixWorld(true);
    const own = gidBonesOf(root);
    const b = (refBones.has(HEAD_GID) && own.find(x => x.gid === HEAD_GID)) || own.find(x => refBones.has(x.gid));
    if (!b) continue;
    // world move M = body bone x inverse(piece bone), as the root's local transform under its parent
    _am.copy(refBones.get(b.gid).matrixWorld).multiply(_ai.copy(b.node.matrixWorld).invert());
    _ap.copy(root.parent.matrixWorld);
    _am.premultiply(_ai.copy(_ap).invert()).multiply(_ap);
    _am.decompose(root.position, root.quaternion, root.scale);
    root.updateMatrixWorld(true);
  }
}

// THE HEAD UNDER A HELM, AS THE GAME'S FILES HAVE IT (Raven, 2026-12-08: "we should be dynaically adjusting them per helm
// as the game does"; "We replicate the game"). A helm's own .user file is a snow.player.PlayerUserDataPartsHelm:
//   1 its FaceInfo, for the helm as a whole (adapter.js helmFace): the first bool takes the HEAD away, face and hair
//     both -- the helms and masks that close over the whole head (INFERRED: 98 files, 41 of which hide no hairstyle
//     or only some in their hair records, and drawn by those the hair stands through the helm on every side);
//   2 a HairInfo per hairstyle (adapter.js helmHair): whether the hairstyle is drawn, and the weights of its five
//     blend shapes -- the helm pressing it flat at the front, the top, the middle, underneath (the glb's morph
//     targets). Both readings are INFERRED (scripts/build_viewer.py read_helm_hair);
//   3 the head under the hair is painted in the hair's colour by the face's own shader, from the hairstyle's colour
//     map (refresh: THE SCALP; render/piece.js), so no bare skin shows where the hair is pressed flat or hidden.
// NOT ACTED ON: HairInfo's int and second bool (not read: what they do is in the game's code). The int is on the
// helms that close over the crown, for the fuller hairstyles, and very likely makes the hair fit there by a rule not
// read -- so some of those still stand through their helm's top here. A TAIL OR ORNAMENT (the hairstyle's mesh
// group 1) has no field of its own in the file: it is drawn wherever its hairstyle is.
// THE HELM DRIVES IT, AND NOTHING ELSE: the Hunter panel's Hair Under Helm and Head Under Helm rows are gone (Raven,
// 2026-12-08: "remove the options to hide the head and hair. I want the helms themselves to drive that."); a saved
// hunter's old hairUnder / headUnder are not read.
// window.__view.hairDev({ hide, weights }) overrides the rule, to look at one (cleared by hairDev()).
let hairDevRule = null;
function hairRule(){
  if (hairDevRule) return hairDevRule;
  const helm = modelFor('helm');
  if (!helm) return null;
  // no hair where the helm's FaceInfo takes the whole head away (above), whatever its hair records hold
  if (adapter.helmFace(helm).head) return { hide: true, weights: [] };
  return adapter.helmHair(helm, state.hair);
}
function applyHairShapes(rule){
  const root = mounted.hair, w = (rule && rule.weights) || [];
  if (!root) return;
  root.traverse(o => {
    const inf = o.morphTargetInfluences;
    if (inf) for (let i = 0; i < inf.length; i++) inf[i] = w[i] || 0;
  });
}

// THE FACE AS THE CREATOR SETS IT (state.chara; armor.json face). On the face model: its Character Type's blend shape
// at 1 and each drawn slider's shape at the value's size -- the _Plus shape for a positive value, the _Minus for a
// negative (INFERRED: the pairs' names and the sliders' limits, which reach +-1.2; how the game weights a shape is in
// no file read); Eyelash Length as the band of the lash map the lashes show; and the face material's own numbers
// (render/piece.js faceMaterial has what the shader does with each, READ). HOW A ROW BECOMES A NUMBER IS INFERRED
// (scripts/build_viewer.py read_face has the reasons): Age and Muscle Definition as they are (the Age ROW shows it turned over); Brow Shape 1-16 the
// first set of the eyebrow map, 17 and up the second; Facial Hair Shape and a Makeup's Type as the map's number;
// a Makeup's positions as the offsets, its sizes x PAINT_SIZE, Transparent as the colour's alpha, Luminous as the
// light it gives off.
// On every model: THE SKIN TONE. READ (the skin shaders): the tone map is sampled at max(u, 0.1) x 0.99 each way and
// multiplies the colour map with SKIN_K and the material's Adjuatment_color. INFERRED: u, v = the creator's X, Y / 255.
function charaNow(){ return state.chara || (FACE ? presetChara(state.g, 0, 0) : null); }
// A MAKEUP'S SCALE AT A SIZE OF 1.0 (INFERRED, by the fit; Raven, 2026-12-08: "Make Up 1 is likely meant to color the
// lips, but it colors the surrounding area"). The face file's own A_PaintMapScale is 3, and at 3 every design is half
// as large again as the face: laid over the colour map by the shader's rule, at 2 the eyeliner runs along the eyelid
// at the eye's own width, the lip designs cover the lips, and the full-face mask's eye holes, nose and mouth sit on
// the face's (every preset's eye and lip rows hold sizes of 1.0). So the creator sets the scale, as it sets the offsets.
const PAINT_SIZE = 2;
let skinPal = null;                       // the skin tone map's pixels, once loaded
const _tone = new THREE.Color(), _fc = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1);
// where on the tone map the shader reads for a Skin Tone (0-1 each way), and that texel
const skinAt = v => Math.max(v / 255, 0.1) * 0.99;
function skinTexel(skin){
  if (!skinPal) return null;
  const px = (v, n) => clampN(Math.floor(skinAt(v) * n), 0, n - 1);
  const i = (px(skin[1], skinPal.height) * skinPal.width + px(skin[0], skinPal.width)) * 4, d = skinPal.data;
  return [d[i], d[i + 1], d[i + 2]];
}
function skinHex(skin){
  const t = skinTexel(skin);
  return t ? '#' + t.map(v => v.toString(16).padStart(2, '0')).join('') : null;
}
function applyChara(){
  const c = charaNow();
  if (!c) return;
  const face = mounted.face;
  if (face && face.userData.ownFace !== false){
    const type = FACE.types[state.g][c.ct];
    face.traverse(o => {
      const inf = o.morphTargetInfluences;
      if (!inf) return;
      inf.fill(0);
      if (type && type.shape < inf.length) inf[type.shape] = 1;
      FACE.sliders.forEach((s, i) => {
        const v = c.sl[i] || 0;
        if (s.plus != null && v) inf[v > 0 ? s.plus : s.minus] = Math.abs(v);
      });
    });
    const M = FACE.mat, lin = part => _fc.set(colourNow(part) || '#000000');
    for (const mat of face.userData.mats || []){
      const f = mat.userData.face, lash = mat.userData.lash;
      if (f){
        f.age.value = c.age; f.muscle.value = c.muscle;
        f.brow.value.set(c.brow > 16 ? c.brow - 16 : c.brow, M.browScale, c.brow > 16 ? 1 : 0, 0);
        let k = lin('brow'); f.browColor.value.set(k.r, k.g, k.b, M.browColor[3]);
        f.beard.value = c.facial;
        k = lin('facial'); f.beardColor.value.set(k.r, k.g, k.b, M.beardColor[3]);
        c.makeup.forEach((m, i) => {
          f.paint.value[i].set(m[0], PAINT_SIZE * m[4], PAINT_SIZE * m[3], 0);
          f.paintOff.value[i].set(m[2], m[1], m[8], 0);
          k = lin('mk' + (i + 1)); f.paintCol.value[i].set(k.r, k.g, k.b, m[7]);
        });
      }
      // the lash map's bands are long, medium, short from the top and the mesh's UVs lie on the band of the material's
      // own EyelashMapNum (2): Eyelash Length 1 / 2 / 3 slides the map by a third each way
      if (lash && mat.map) mat.map.offset.y = (lash.num - c.lash) / 3;
    }
  }
  const t = skinTexel(c.skin);
  const tone = t ? _tone.setRGB(t[0] / 255, t[1] / 255, t[2] / 255, THREE.SRGBColorSpace) : WHITE;
  for (const [k, root] of Object.entries(mounted)){
    for (const mat of root.userData.mats || []){
      const sk = mat.userData.skin, f = mat.userData.face;
      // the hunter's own face takes the tone inside its shader, under the makeup (render/piece.js)
      if (f && !(k === 'face' && root.userData.ownFace === false)) f.skin.value.copy(tone);
      if (!sk) continue;
      const w = sk.tone ? tone : WHITE;
      mat.color.setRGB(SKIN_K[0] * sk.adjust[0] * w.r, SKIN_K[1] * sk.adjust[1] * w.g, SKIN_K[2] * sk.adjust[2] * w.b);
    }
  }
}
let loads = 0;
function setLoading(on){
  loads = Math.max(0, loads + (on ? 1 : -1));
  document.getElementById('loading').hidden = loads === 0;
}
async function refresh(){
  setLoading(true);
  try {
    const chars = DATA.chars[state.g];
    const jobs = SLOTS.map(slot => mountOne(slot, pieceRec(slot)));
    // THE FACE UNDER A HELM. A head piece of the game's table of six (the "Fiorayne Face" kind) comes with a face of
    // its own, drawn in place of the hunter's (adapter.js faceFor). Otherwise the helm's own FaceInfo says whether
    // the head is drawn at all (adapter.js helmFace; hairRule takes the hair by the same flag).
    const helmKey = modelFor('helm');
    const otherFace = adapter.faceFor(helmKey);
    const headOff = !!helmKey && adapter.helmFace(helmKey).head;
    const faceRec = otherFace ? DATA.pieces[otherFace] : headOff ? null : DATA.pieces[chars.face[adapter.faceModel()]];
    jobs.push(mountOne('face', faceRec || null));
    // THE HAIRSTYLE UNDER A HELM (hairRule below): not drawn where the helm's record says so
    const rule = hairRule();
    jobs.push(mountOne('hair', rule && rule.hide ? null : DATA.pieces[chars.hair[state.hair]] || null));
    jobs.push(refreshWeapon());
    await Promise.all(jobs);
    // a head piece's own face keeps its own eyes, lashes and skin: none of the creator's rows are the hunter's there
    if (mounted.face){
      mounted.face.userData.ownFace = !otherFace;
      // the eyebrow, facial hair and makeup maps, once per face material
      if (FACE) await Promise.all((mounted.face.userData.mats || []).filter(m => m.userData.face && !m.userData.face.maps.brow.value)
        .map(m => bindFaceMaps(m, FACE.maps)));
      // THE SCALP: the hunter's hairstyle paints the head under it, drawn or not (render/piece.js bindScalp) -- what
      // shows where a helm presses the hair flat, and under a helm that hides it, is hair-coloured, as in the game
      const scalp = (DATA.pieces[chars.hair[state.hair]] || {}).scalp || null;
      await Promise.all((mounted.face.userData.mats || []).filter(m => m.userData.face).map(m => bindScalp(m, scalp)));
    }
    applyHairShapes(rule);
    applyChara();
    alignMounts();
    applyAllColours();
    if (camBar.wireOn) camBar.paintWire();
  } catch (e) { noteError(e && e.message || e); }
  finally { setLoading(false); }
  saveState();
}

// ---- the Armor Pieces panel (base/ui/armor-panel.js) --------------------------------------------------------------------
const filterEl = document.getElementById('filter');
const slotSel = Object.fromEntries(SLOTS.map(s => [s, document.querySelector('select[data-slot="' + s + '"]')]));
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
function selectToken(sel, slot, v){
  sel.value = v;
  if (sel.value !== v && v){
    sel.insertAdjacentHTML('afterbegin', '<option value="' + esc(v) + '">' + esc(armorPanel.labelOf(slot, v)) + '</option>');
    sel.value = v;
  }
}
// what follows a new piece in a slot: its Default pigment, the rows it allows
function onPieceChange(slot){
  if (pigOnDef.has(slot)) followDefaultPig(slot);
  paintDyeable();
  applyAllColours();
  saveState();
}
const armorPanel = createArmorPanel(GAME, {
  get SAVED(){ return { hunterType: state.type }; },
  SLOTS,
  get gender(){ return state.g; },
  get saveState(){ return saveState; },
  selectToken,
  setSlot: async (slot, v) => { state[slot] = v === 'none' ? 0 : (+v || 0); await refresh(); },
  onPieceChange,
  armorOptions: (slot, type) => adapter.armorOptions(slot, type),
  armorSpecials: slot => adapter.armorSpecials(slot),
  legacyModel: (slot, v, any) => adapter.legacyModel(slot, v, any),
});
// NO TYPE FILTER: MH Rise has no Blademaster / Gunner pieces (docs/adapter.js armorOptions), so the row is hidden, and so is
// Settings -> "Treat Head Armors as Blademaster/Gunner"
document.getElementById('htype').closest('.field').hidden = true;
// the five selects from the hunter's records, then the panel's lists around them
function paintArmorSelects(){
  document.getElementById('htype').value = state.type;
  armorPanel.hunterType = state.type;
  for (const slot of SLOTS){
    const tok = adapter.tokenOfRecord(slot, state[slot]);
    if (tok === 'none') state[slot] = 0;                 // a record this gender cannot wear
    slotSel[slot].innerHTML = '<option value="' + tok + '"></option>';
    slotSel[slot].value = tok;
  }
  armorPanel.rebuildSelects(filterEl.value);
}

// ---- the Hunter panel (base/ui/hunter-panel.js) -------------------------------------------------------------------------
const poseSel = document.getElementById('pose');
const hunterPanel = createHunterPanel(GAME, {
  openPalette: (...a) => pigPanel.openCharacter(...a),
  charStyles: part => adapter.charStyles(part),
  paintCount: () => adapter.paintCount(),
  clothingOptions: () => adapter.clothingOptions(),
  get clothingDefault(){ return String(state.cloth); },
  poseOptions: () => adapter.poseOptions(),
  facePaint: null,
  get gender(){ return state.g; },
  get saveState(){ return saveState; },
  setGender: g => setGender(g),
  refreshChar: async () => {
    state.hair = +document.getElementById('hairStyle').value || 0;
    await refresh();
  },
  applyFacePaint(){}, setBody(){},
  setClothing: async () => {},
  onPoseChange: v => onPoseChange(v),
});
// ---- the creator's face rows (armor.json face), built into the Hunter panel's tabs (buildHunterTabs, below) ----------------
// Character Type and Face Type load that preset's face (its sliders, Skin Tone, Age, Muscle Definition, Eyelash Length,
// Brow Shape, Facial Hair Shape and the three Makeups), as picking one does in the creator (INFERRED); its Hairstyle
// number is not understood. Every colour row's Default -- hair, pupils, eyelashes, brows, facial hair, the Makeups --
// is the loaded preset's own (defaultColourOf). A Makeup is picked from the map's own designs, None first (Raven,
// 2026-12-08: "Make up and markings also should be optional and selectioon based"), and its Color row sits with it
// ("Move make up color selections to where Makeup options are selected": the base's row, moved under its Type).
// A slider runs between its Character Type's own limits (INFERRED: the preset file's pairs); a Makeup's position and
// size rows run over the viewer's own ranges (the creator's limits for them are not read).
const MK = [0, 1, 2];
const pad2 = n => String(n).padStart(2, '0');
const numLabel = n => (n === 1 ? 'None' : 'Type ' + pad2(n - 1));
// WHERE A MAKEUP DESIGN USUALLY SITS: the [Vertical, Horizontal] Position the creator's presets most often hold for its
// Type (the eye designs 0.71, the lip designs 0.3 ...), else the face file's own offsets (the middle of the face).
// The viewer's own help: picking a design in an empty Makeup puts it there, since an empty row's positions are 0, 0.
const MK_AT = (() => {
  const c = {};
  for (const p of DATA.presets || []) for (const r of p) for (const m of r.makeup){
    if (m[0] === 1) continue;
    const o = c[m[0]] || (c[m[0]] = {}), k = m[1] + ',' + m[2];
    o[k] = (o[k] || 0) + 1;
  }
  return Object.fromEntries(Object.entries(c).map(([n, o]) => [n, Object.entries(o).sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number)]));
})();
const mkAt = n => MK_AT[n] || (FACE ? FACE.mat.paintOffset.slice().reverse() : [0.5, 0.5]);
// A DESIGN'S PICTURE: its cell of the makeup map (six by six; the red channel's designs are numbers 1-36, the blue
// channel's 37-72: render/piece.js), light on dark. '' until the map has loaded.
let paintPix = null;
const thumbs = new Map();
function paintThumb(n){
  if (!paintPix || n === 1) return '';
  if (thumbs.has(n)) return thumbs.get(n);
  const N = 44, cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const cx = cv.getContext('2d'), out = cx.createImageData(N, N);
  const k = (n - 1) % 36, ch = n > 36 ? 2 : 0, W = paintPix.width, H = paintPix.height;
  // the picture is the design's own square of its cell (most designs fill a small part of theirs), with a margin
  const x0 = Math.ceil((k % 6) / 6 * W), y0 = Math.ceil(Math.floor(k / 6) / 6 * H), cw = Math.floor(W / 6), chh = Math.floor(H / 6);
  let l = cw, r = -1, t = chh, b = -1;
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++)
    if (paintPix.data[((y0 + y) * W + x0 + x) * 4 + ch] > 24){ if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
  if (r < 0){ l = t = 0; r = cw - 1; b = chh - 1; }
  const side = Math.min(Math.min(cw, chh), Math.max(r - l, b - t) * 1.25 + 8);
  const bx = Math.min(Math.max((l + r) / 2 - side / 2, 0), cw - side), by = Math.min(Math.max((t + b) / 2 - side / 2, 0), chh - side);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++){
    const sx = Math.min(W - 1, Math.floor(x0 + bx + (x + 0.5) / N * side)), sy = Math.min(H - 1, Math.floor(y0 + by + (y + 0.5) / N * side));
    const v = 34 + paintPix.data[(sy * W + sx) * 4 + ch] * 221 / 255, o = (y * N + x) * 4;
    out.data[o] = out.data[o + 1] = out.data[o + 2] = v; out.data[o + 3] = 255;
  }
  cx.putImageData(out, 0, 0);
  const url = cv.toDataURL();
  thumbs.set(n, url);
  return url;
}
const MK_TILE = 'display:block;width:100%;aspect-ratio:1;border-radius:4px;background:#222 center/cover no-repeat;';
// a Makeup's grid of designs: None, then every number of the map that draws (and the hunter's own, if it draws nothing)
function paintMakeupGrid(i){
  const grid = document.getElementById('mk' + i + 'Grid');
  if (!grid || grid.style.display === 'none') return;
  const now = charaNow().makeup[i][0];
  const list = [1].concat(FACE.paints.filter(n => n !== 1));
  if (!list.includes(now)) list.push(now);
  grid.innerHTML = list.map(n => '<button type="button" data-n="' + n + '" title="' + numLabel(n) + (n !== 1 && !FACE.paints.includes(n) ? ' (draws nothing)' : '') +
    '" aria-pressed="' + (n === now) + '" style="padding:2px;border-radius:6px;cursor:pointer;background:transparent;color:inherit;border:2px solid ' +
    (n === now ? 'currentColor' : 'transparent') + '"><span style="' + MK_TILE + (n === 1 ? 'display:grid;place-items:center;font-size:10px' : "background-image:url('" + paintThumb(n) + "')") +
    '">' + (n === 1 ? 'None' : '') + '</span></button>').join('');
}
// a select's options from the numbers that draw, the hunter's own value kept even when it is not one of them
function fillNums(id, list, v, label){
  const el = document.getElementById(id);
  const all = list.includes(v) ? list : list.concat([v]).sort((a, b) => a - b);
  el.innerHTML = all.map(n => '<option value="' + n + '">' + label(n) + (list.includes(n) ? '' : ' (draws nothing)') + '</option>').join('');
  el.value = String(v);
}
// THE HUNTER PANEL'S TABS (Raven, 2026-12-08: "a tabbed panel. This is to break up the Hunter panel and allow us to
// integrate face panel content"). The base builds the Hunter panel as one column of rows (base/ui/hunter-tab.js, from
// game.js hunterRows); here its body becomes a strip of tabs with a pane each, and the creator's face rows -- the old
// Face panel, which is gone -- are built into the same panes. WHICH TAB HOLDS WHAT is game.js hunterTabs: the
// creator's own menu, in its order. A base row is moved by its input's id (the base wires its controls by id, so a
// moved row works as it did); a row no tab names stays in the first pane; a tab with nothing in it is not shown. The
// open tab is a view preference of its own (localStorage, like the base's), not part of a hunter.
const hunterBody = (el => el && el.closest('.panel-body'))(document.getElementById('genderSel'));
const HUNTER_TABS = GAME.hunterTabs || [];
const HUNTER_TAB_KEY = GAME.storagePrefix + '-hunter-tab';
let faceBuilt = false;
const FACE_ROWS = FACE ? FACE.sliders.map((s, i) => ({ s, i })).filter(r => r.s.plus != null) : [];
// THE AGE ROW'S WORDS (Raven, 2026-12-08: "Change Age to use old and young"): the row's ends, and its value as a
// word and how far toward it, in place of a signed number. They are Raven's words, not the game's: the creator's
// menu holds only the row's name (READ: CharaMake_Menu Me_037 "Age").
const AGE_ENDS = ['Young', 'Old'];
function buildHunterTabs(){
  if (!FACE || !hunterBody || !HUNTER_TABS.length) return;
  const W = FACE.words, esc_ = t => String(t).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const val = id => '<span id="' + id + 'V" style="float:right;font-variant-numeric:tabular-nums"></span>';
  // ends: a word under each end of the slider, where a row has them
  const range = (id, label, min, max, step, title, ends) => '<div class="field"><label for="' + id + '">' + esc_(label) + val(id) +
    '</label><input type="range" id="' + id + '" min="' + min + '" max="' + max + '" step="' + step + '" title="' + esc_(title) + '">' +
    (ends ? '<div class="range-ends" aria-hidden="true"><span>' + esc_(ends[0]) + '</span><span>' + esc_(ends[1]) + '</span></div>' : '') + '</div>';
  // THE BLOCKS a tab can name ('@' + a name, game.js hunterTabs): the creator's rows that are this page's own
  const sliderRows = g => FACE_ROWS.filter(r => r.s.group === g).map(r =>
    range('fs' + r.i, r.s.label, -1, 1, 0.01, "The character creator's " + r.s.label)).join('');
  // a Makeup: the creator's rows and words; its Color is a base row, moved under its Type below
  const makeup = i => {
    const id = 'mk' + i, name = W.makeup[i];
    return '<div class="field"><label for="' + id + 'Pick">' + esc_(W.type) + '</label>' +
      '<button type="button" id="' + id + 'Pick" class="btn" aria-expanded="false" title="' + esc_(name) + ': pick one of the game\'s makeup and marking designs, or None" style="display:flex;align-items:center;gap:8px;width:100%;text-align:left">' +
      '<span id="' + id + 'Thumb" style="' + MK_TILE + 'width:30px;flex:none"></span><span id="' + id + 'Name" style="flex:1"></span><span aria-hidden="true">&#9662;</span></button>' +
      '<div id="' + id + 'Grid" style="display:none;grid-template-columns:repeat(6,1fr);gap:2px;margin-top:6px;max-height:232px;overflow-y:auto"></div></div>' +
      '<div id="' + id + 'Rows" class="htab-pane">' +
      range(id + 'V', W.v, 0, 1, 0.01, name + ': up the face (0.71 sits on the eyes, 0.3 on the lips)') +
      range(id + 'H', W.h, 0, 1, 0.01, name + ': across the face (0.5 is the middle)') +
      range(id + 'VS', W.vs, 0.5, 1.5, 0.01, name + ': its height (the range is the viewer\'s own)') +
      range(id + 'HS', W.hs, 0.5, 1.5, 0.01, name + ': its width (the range is the viewer\'s own)') +
      range(id + 'T', W.transparent, 0, 1, 0.01, name + ': how solid its color is (1 in most of the creator\'s presets)') +
      range(id + 'L', W.luminous, 0, 1, 0.01, name + ': the light it gives off') + '</div>';
  };
  const blocks = {
    types: '<div class="field"><label for="faceCType">' + esc_(W.ctype) + '</label><select id="faceCType" title="The character creator\'s Character Type: one of the face\'s own shapes for this body type. Picking one loads its preset"></select></div>' +
      '<div class="field"><label for="faceFType">' + esc_(W.ftype) + '</label><select id="faceFType" title="The character creator\'s Face Type: the Character Type\'s five presets. Picking one loads its face">' +
      [0, 1, 2, 3, 4].map(k => '<option value="' + k + '">Type ' + (k + 1) + '</option>').join('') + '</select></div>',
    skin: '<div class="field"><label>' + esc_(W.skin) + '</label><div id="skinPal" style="position:relative;touch-action:none;cursor:crosshair" title="The character creator\'s Skin Tone palette: click or drag">' +
      '<img src="' + esc_(bust(FACE.skin)) + '" alt="" draggable="false" style="display:block;width:100%;height:110px;border-radius:4px">' +
      '<span id="skinDot" style="position:absolute;width:10px;height:10px;margin:-6px 0 0 -6px;border:2px solid #fff;border-radius:50%;box-shadow:0 0 0 1px #000;pointer-events:none"></span></div></div>' +
      range('skinX', W.x, 0, 255, 1, 'Skin Tone: across the palette') + range('skinY', W.y, 0, 255, 1, 'Skin Tone: down the palette') +
      range('faceAge', W.age, -1, 1, 0.01, "The character creator's Age: toward Young the face's smoother painted skin, toward Old its lined one (the game's own blend)", AGE_ENDS) +
      range('faceMuscle', W.muscle, 0, 1, 0.01, "The character creator's Muscle Definition: the face's harder-cut painted skin, at half the value (the game's own blend)"),
    revert: '<div class="row"><button id="faceRevert" class="btn tiny" title="Load this Character Type and Face Type\'s preset again">Revert to Default</button></div>',
  };
  const block = n => n.startsWith('sliders ') ? sliderRows(n.slice(8)) : n.startsWith('makeup ') ? makeup(+n.slice(7)) : blocks[n] || '';
  const baseRows = [...hunterBody.children];
  const panes = HUNTER_TABS.map((t, k) => {
    const pane = document.createElement('div');
    pane.className = 'htab-pane'; pane.id = 'htabPane' + k; pane.hidden = true;
    pane.setAttribute('role', 'tabpanel'); pane.setAttribute('aria-labelledby', 'htab' + k);
    for (const r of t.rows){
      if (r[0] === '@'){ pane.insertAdjacentHTML('beforeend', block(r.slice(1))); continue; }
      const el = document.getElementById(r), row = el && (el.closest('.field') || el.closest('.chk'));
      if (row && row.parentNode === hunterBody) pane.appendChild(row);
    }
    return pane;
  });
  const strip = document.createElement('div');
  strip.className = 'htabs'; strip.setAttribute('role', 'tablist'); strip.setAttribute('aria-label', 'Hunter');
  strip.innerHTML = HUNTER_TABS.map((t, k) => '<button type="button" class="htab" role="tab" id="htab' + k + '" aria-controls="htabPane' + k +
    '"' + (t.title ? ' title="' + esc_(t.title) + '"' : '') + '>' + esc_(t.label) + '</button>').join('');
  hunterBody.append(strip, ...panes);
  // EACH MAKEUP'S COLOR ROW sits with its Type (Raven, 2026-12-08: "Move make up color selections to where Makeup
  // options are selected"): the base builds the row (game.js hunterRows), and it is moved here, under the creator's
  // own word for it. An empty Makeup hides it with its other rows.
  for (const i of MK){
    const sel = document.getElementById('mk' + (i + 1) + 'Color'), field = sel && sel.closest('.field');
    const rows = document.getElementById('mk' + i + 'Rows');
    if (!field || !rows) continue;
    const lab = field.querySelector('label');
    if (lab) for (const n of lab.childNodes) if (n.nodeType === 3 && n.textContent.trim()){ n.textContent = W.color; break; }
    rows.prepend(field);
  }
  for (const el of baseRows) if (el.parentNode === hunterBody) panes[0].appendChild(el);
  const tabs = [...strip.children];
  tabs.forEach((b, k) => { b.hidden = !panes[k].children.length; });
  const showTab = (k, focus) => {
    tabs.forEach((b, i) => {
      b.setAttribute('aria-selected', String(i === k)); b.tabIndex = i === k ? 0 : -1;
      panes[i].hidden = i !== k;
    });
    if (focus) tabs[k].focus();
    try { localStorage.setItem(HUNTER_TAB_KEY, String(k)); } catch (_) {}
    // a Makeup's grid is only painted while it can be seen
    for (const i of MK) paintMakeupGrid(i);
  };
  strip.addEventListener('click', e => { const b = e.target.closest('.htab'); if (b) showTab(tabs.indexOf(b)); });
  // the tab strip's own keys: the arrows, Home and End move along the tabs that are shown
  strip.addEventListener('keydown', e => {
    const live = tabs.map((b, i) => i).filter(i => !tabs[i].hidden), at = live.indexOf(tabs.indexOf(document.activeElement));
    const to = { ArrowRight: live[(at + 1) % live.length], ArrowLeft: live[(at - 1 + live.length) % live.length], Home: live[0], End: live[live.length - 1] }[e.key];
    if (at < 0 || to == null) return;
    e.preventDefault(); showTab(to, true);
  });
  let open = 0;
  try { open = +localStorage.getItem(HUNTER_TAB_KEY) || 0; } catch (_) {}
  showTab(tabs[open] && !tabs[open].hidden ? open : tabs.findIndex(b => !b.hidden));
  faceBuilt = true;
  const edit = f => { state.chara = charaNow(); f(state.chara); applyChara(); paintFaceValues(); saveState(); };
  const load = (ct, ft) => { state.chara = presetChara(state.g, ct, ft); paintColourRows(); applyHunterColours(); applyChara(); paintFaceRows(); saveState(); };
  document.getElementById('faceCType').addEventListener('change', e => load(+e.target.value, charaNow().ft));
  document.getElementById('faceFType').addEventListener('change', e => load(charaNow().ct, +e.target.value));
  document.getElementById('faceRevert').addEventListener('click', () => load(charaNow().ct, charaNow().ft));
  for (const r of FACE_ROWS)
    document.getElementById('fs' + r.i).addEventListener('input', e => edit(c => { c.sl[r.i] = +e.target.value; }));
  document.getElementById('skinX').addEventListener('input', e => edit(c => { c.skin[0] = +e.target.value | 0; }));
  document.getElementById('skinY').addEventListener('input', e => edit(c => { c.skin[1] = +e.target.value | 0; }));
  // THE AGE SLIDER RUNS AGAINST THE STORED VALUE (Raven, 2026-12-08: "flip the Age slider, -1.00 is Old, +1.00 is
  // Young"): older to the right. c.age stays the game's own number, the one a preset holds and the face's shader
  // blends by (above 0 the smoother skin), so presets and saved hunters are untouched; only the row is turned over.
  document.getElementById('faceAge').addEventListener('input', e => edit(c => { c.age = 0 - e.target.value; }));
  document.getElementById('faceMuscle').addEventListener('input', e => edit(c => { c.muscle = +e.target.value; }));
  const pal = document.getElementById('skinPal');
  const pick = e => {
    const b = pal.getBoundingClientRect();
    edit(c => { c.skin = [Math.round(clampN((e.clientX - b.left) / b.width, 0, 1) * 255), Math.round(clampN((e.clientY - b.top) / b.height, 0, 1) * 255)]; });
  };
  pal.addEventListener('pointerdown', e => { pal.setPointerCapture(e.pointerId); pick(e); });
  pal.addEventListener('pointermove', e => { if (pal.hasPointerCapture(e.pointerId)) pick(e); });
  document.getElementById('lashLen').addEventListener('change', e => edit(c => { c.lash = [1, 2, 3].includes(+e.target.value) ? +e.target.value : 2; }));
  document.getElementById('browShape').addEventListener('change', e => edit(c => { c.brow = +e.target.value | 0; }));
  document.getElementById('facialShape').addEventListener('change', e => edit(c => { c.facial = Math.max(1, +e.target.value | 0); }));
  for (const i of MK){
    // the picker: open / close the grid; a design picked in an empty Makeup, or in one still at its last design's
    // usual place, goes to its own usual place (MK_AT)
    const pick = document.getElementById('mk' + i + 'Pick'), grid = document.getElementById('mk' + i + 'Grid');
    pick.addEventListener('click', () => {
      const open = grid.style.display === 'none';
      grid.style.display = open ? 'grid' : 'none';
      pick.setAttribute('aria-expanded', String(open));
      paintMakeupGrid(i);
    });
    grid.addEventListener('click', e => {
      const b = e.target.closest('button[data-n]');
      if (!b) return;
      const n = Math.max(1, +b.dataset.n | 0);
      edit(c => {
        const m = c.makeup[i], was = mkAt(m[0]);
        if (n !== 1 && (m[0] === 1 || (m[1] === was[0] && m[2] === was[1]))){ const at = mkAt(n); m[1] = at[0]; m[2] = at[1]; }
        m[0] = n;
      });
    });
    [['V', 1], ['H', 2], ['VS', 3], ['HS', 4], ['T', 7], ['L', 8]].forEach(([s, k]) =>
      document.getElementById('mk' + i + s).addEventListener('input', e => edit(c => { c.makeup[i][k] = +e.target.value; })));
  }
}
function paintFaceValues(){
  const c = charaNow();
  if (!c || !faceBuilt) return;
  const put = (id, v, text) => { const el = document.getElementById(id); el.value = String(v); document.getElementById(id + 'V').textContent = text; };
  for (const r of FACE_ROWS) put('fs' + r.i, c.sl[r.i], (+c.sl[r.i]).toFixed(2));
  put('skinX', c.skin[0], String(c.skin[0])); put('skinY', c.skin[1], String(c.skin[1]));
  const old = 0 - c.age, mid = Math.abs(old) < 0.005;
  put('faceAge', old, mid ? '0.00' : AGE_ENDS[old > 0 ? 1 : 0] + ' ' + Math.abs(old).toFixed(2));
  put('faceMuscle', c.muscle, c.muscle.toFixed(2));
  // the dot sits where the shader reads the map: it never reads the first tenth each way
  const dot = document.getElementById('skinDot');
  dot.style.left = (skinAt(c.skin[0]) * 100) + '%'; dot.style.top = (skinAt(c.skin[1]) * 100) + '%';
  dot.style.background = skinHex(c.skin) || 'transparent';
  document.getElementById('lashLen').value = String(c.lash);
  document.getElementById('browShape').value = String(c.brow);
  document.getElementById('facialShape').value = String(c.facial);
  for (const i of MK){
    const m = c.makeup[i];
    const th = document.getElementById('mk' + i + 'Thumb'), url = paintThumb(m[0]);
    th.style.backgroundImage = url ? "url('" + url + "')" : 'none';
    document.getElementById('mk' + i + 'Name').textContent = numLabel(m[0]) + (m[0] !== 1 && !FACE.paints.includes(m[0]) ? ' (draws nothing)' : '');
    // an empty Makeup shows no rows: there is nothing for them to move
    document.getElementById('mk' + i + 'Rows').hidden = m[0] === 1;
    paintMakeupGrid(i);
    [['V', 1], ['H', 2], ['VS', 3], ['HS', 4], ['T', 7], ['L', 8]].forEach(([s, k]) => put('mk' + i + s, m[k], (+m[k]).toFixed(2)));
  }
}
// the selects and each slider's limits for the hunter's body type and Character Type, then the values
function paintFaceRows(){
  const c = charaNow();
  if (!c || !faceBuilt) return;
  const types = FACE.types[state.g];
  const ct = document.getElementById('faceCType');
  ct.innerHTML = types.map((t, i) => '<option value="' + i + '">Type ' + pad2(i + 1) + '</option>').join('');
  ct.value = String(c.ct);
  document.getElementById('faceFType').value = String(c.ft);
  const lim = FACE.limits[types[c.ct].preset];
  for (const r of FACE_ROWS){
    const el = document.getElementById('fs' + r.i), l = lim[r.i] || [-1, 1], v = c.sl[r.i];
    // a saved value outside the limits widens its own row, never moves
    el.min = String(Math.min(l[0], v)); el.max = String(Math.max(l[1], v));
    el.disabled = !(+el.max > +el.min);
    el.closest('.field').classList.toggle('off', el.disabled);
  }
  // Brow Shape: the eyebrow map's designs (1-16 its first set, then its second); Facial Hair Shape and each Makeup's
  // Type: the numbers of their maps that hold a design (1 = the empty first cell)
  fillNums('browShape', Array.from({ length: FACE.brows }, (_, k) => k + 1), c.brow, n => 'Type ' + pad2(n));
  fillNums('facialShape', FACE.beards, c.facial, numLabel);
  for (const i of MK){
    for (const [s, k] of [['VS', 3], ['HS', 4]]){
      const el = document.getElementById('mk' + i + s), v = c.makeup[i][k];
      el.min = String(Math.min(0.5, v)); el.max = String(Math.max(1.5, v));
    }
  }
  paintFaceValues();
}
buildHunterTabs();
// the makeup map's pixels, for the pickers' pictures
if (FACE && FACE.maps && FACE.maps.paint){
  const im = new Image();
  im.onload = () => {
    const cv = document.createElement('canvas');
    cv.width = im.naturalWidth; cv.height = im.naturalHeight;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(im, 0, 0);
    paintPix = cx.getImageData(0, 0, cv.width, cv.height);
    paintFaceValues();
  };
  im.onerror = () => noteError('the makeup map did not load');
  im.src = bust(FACE.maps.paint);
}
// the skin tone map's pixels (the Skin Tone is one of them)
if (FACE && FACE.skin){
  const im = new Image();
  im.onload = () => {
    const cv = document.createElement('canvas');
    cv.width = im.naturalWidth; cv.height = im.naturalHeight;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(im, 0, 0);
    skinPal = cx.getImageData(0, 0, cv.width, cv.height);
    applyChara(); paintFaceRows();
  };
  im.onerror = () => noteError('the skin tone map did not load');
  im.src = bust(FACE.skin);
}
// the Hunter panel's selects from the hunter's state
function paintHunterRows(){
  document.getElementById('genderSel').value = state.g;
  hunterPanel.buildStyleLists();
  const chars = DATA.chars[state.g];
  state.hair = Math.min(state.hair, chars.hair.length - 1);
  document.getElementById('hairStyle').value = String(state.hair);
  paintFaceRows();
  paintColourRows();
  rebuildPoseList();
  // a build without motions has only Bind Pose: the row is not shown
  poseSel.closest('.field').hidden = adapter.poseOptions().length === 0;
}
// THE HUNTER'S POSE (the Hunter panel's Pose select, GU's): every list's whole-body motions (adapter.js poseOptions);
// "Bind Pose" stops the clip
function poseIndex(){
  const i = adapter.poseOptions().findIndex(p => p.list === state.pose.list && p.clip === state.pose.clip);
  return i >= 0 ? 'g:' + i : '';
}
function rebuildPoseList(){
  poseSel.innerHTML = '<option value="">Bind Pose</option>';
  hunterPanel.buildPoseList();
  poseSel.value = poseIndex();
  if (!poseSel.value) state.pose.clip = '';
}
function poseFromSelect(){
  const v = poseSel.value;
  const p = /^g:\d+$/.test(v) ? adapter.poseOptions()[+v.slice(2)] : null;
  if (p){ state.pose.list = p.list; state.pose.clip = p.clip; } else state.pose.clip = '';
}
async function onPoseChange(){
  if (!animPanel.chainDriving) animPanel.chainStop();
  sheatheForPose();
  poseFromSelect();
  await playPose(); saveState();
}
async function setGender(g){
  if (g !== 'f' && g !== 'm') return;
  // the other body type's Character Types are other faces with other limits: its preset of the same two places
  if (state.chara && g !== state.g) state.chara = presetChara(g, state.chara.ct, state.chara.ft);
  state.g = g;
  // a record the other body cannot wear comes off (paintArmorSelects); the face and hair keep their index
  paintArmorSelects(); paintHunterRows(); buildStanceList();
  await refresh();
  for (const sl of SLOTS) if (pigOnDef.has(sl)) followDefaultPig(sl);
  paintDyeable();
  await playPose();
}

// ---- pose playing -----------------------------------------------------------------------------------------------------
// the gender's motion packs
function poseSet(){
  const lists = DATA.poses && DATA.poses[state.g];
  return lists ? { lists } : null;
}
function restoreAllBind(){ for (const root of Object.values(mounted)) restoreBind(root); }
// WHAT PLAYS (the MHGU viewer's applyWeaponState): a drawn weapon plays its Stance -- a clip of the class's own pack --
// and a sheathed one, or none, the hunter's Pose; the Pose keeps its choice while a stance plays, so sheathing returns to
// it, and picking a pose sheathes the weapon.
function nowPlaying(){
  const w = state.weapon, c = wClass(w.cls);
  if (c && w.model && w.drawn && w.stance) return { list: c.key, clip: w.stance, stance: true };
  return { list: state.pose.list, clip: state.pose.clip, stance: false };
}
// THE LOOP: the game's own flag on each clip (armor.json poses clips[].loop) where the Loop button has not been pressed:
// a stance the game loops repeats, the others play once and hold; the Common pack's clips repeat (the base's rule for a
// hunter pose). The Animation panel's Loop overrides it (pose.clipLoop, below).
function clipMeta(list, clip){
  const P = poseSet(), l = P && P.lists.find(x => x.id === list);
  return (l && l.clips.find(c => c.clip === clip)) || null;
}
let poseTicket = 0;
async function playPose(){
  const t = ++poseTicket;
  const P = poseSet(), now = nowPlaying();
  const l = P && P.lists.find(x => x.id === now.list);
  if (!P || !l || !now.clip || !l.clips.some(c => c.clip === now.clip)){ pose.stop(); restoreAllBind(); return; }
  const meta = clipMeta(now.list, now.clip);
  await pose.play(Object.assign({ file: l.file, rig: l.rig, clip: now.clip, loop: !!(meta && meta.loop) },
                                now.stance ? { stance: true } : {}));
  if (t !== poseTicket) return;
}
function sheatheForPose(){
  if (!state.weapon.cls || !state.weapon.drawn) return;
  state.weapon.drawn = false; weaponDrawnSel.value = '0'; buildStanceList();
}

// ---- weapon -------------------------------------------------------------------------------------------------------------
// THE WEAPON: one model per weapon (weapons.json models, weNNN), its parts each under their own root bone (the sword and
// its shield, the bow and its quiver). Where the game puts it is the class's stances file (below), from running the
// game's own weapon code over its tables; the weapon is no figure of the pose driver (its bones are its own, not the rig's).
const weaponClassSel = document.getElementById('weaponClass'), weaponModelSel = document.getElementById('weaponModel'),
      weaponDrawnSel = document.getElementById('weaponDrawn'), weaponPoseSel = document.getElementById('weaponPose');
const fieldOf = el => el.closest('.field');
// ONE ENTRY PER MODEL (the 4U viewer's rule): an upgrade line often keeps one model (Carbalite Sword, Carbalite Sword+),
// so the list is the class's models in table order, each named by every weapon that draws it
function weaponOptions(name){
  const groups = new Map();
  for (const w of WEAPONS.weapons[name] || []){
    if (!groups.has(w.model)) groups.set(w.model, { model: w.model, names: [] });
    const g = groups.get(w.model);
    if (!g.names.includes(w.name)) g.names.push(w.name);
  }
  return [...groups.values()];
}
function buildWeaponLists(){
  const w = state.weapon, c = wClass(w.cls);
  weaponClassSel.innerHTML = '<option value="">— none —</option>' +
    W_CLASSES.map(x => '<option value="' + esc(x.name) + '">' + esc(x.name) + '</option>').join('');
  weaponClassSel.value = w.cls;
  const opts = c ? weaponOptions(c.name) : [];
  if (c && !opts.some(o => o.model === w.model) && opts.length) w.model = opts[0].model;
  weaponModelSel.innerHTML = opts.map(o => '<option value="' + esc(o.model) + '" title="' + esc(o.names.join(' / ')) + '">' +
                                           esc(o.names.join(' / ')) + '</option>').join('');
  weaponModelSel.value = w.model;
  weaponDrawnSel.value = w.drawn ? '1' : '0';
  fieldOf(weaponModelSel).hidden = !c;
  fieldOf(weaponDrawnSel).hidden = !c;
  weaponPanel.paintRows(c ? c.key : '');
  if (typeof state.weapon.attach !== 'string') state.weapon.attach = '';
  paintAttachment();
  buildStanceList();
}
const weapon = { key: '', obj: null };
let weaponTicket = 0;
function unmountWeapon(){
  if (weapon.obj){ world.remove(weapon.obj); releasePiece(weapon.obj); }
  weapon.obj = null; weapon.key = '';
  dropExtras();
}
async function refreshWeapon(){
  const w = state.weapon, c = wClass(w.cls);
  const key = c && w.model ? w.model : '';
  wantStance();
  if (key === weapon.key && (key ? weapon.obj : true)) return;
  const t = ++weaponTicket;
  if (!key){ unmountWeapon(); return; }
  const rec = WEAPONS.models[key];
  if (!rec){ noteError('no weapon model ' + key); unmountWeapon(); return; }
  const obj = await loadPiece({ glb: rec.glb }, { wire: camBar.wireOn });
  if (t !== weaponTicket){ releasePiece(obj); return; }
  unmountWeapon();
  obj.visible = false;                    // until its pass places it (updateWeapon)
  world.add(obj); weapon.obj = obj; weapon.key = key;
}

// ---- stances --------------------------------------------------------------------------------------------------------------
// WHERE THE GAME PUTS THE WEAPON (stances/wNN.json, one per class; C:/MHFU-Extract/tools/build_stances.py, from running
// the game's weapon placement 0x09A933C0 and carry rule 0x09A92228 over its tables in an emulator). For each variant of
// the class (models the game's weapon pass treats alike) and each clip of the class pack, a timeline of states from clip
// frame f (60 a second); `rest` is the weapon away. A state is the frame's passes -- the game draws the Long Sword's blade
// in the hand and its scabbard on the back in two passes, so it gets a second copy of the model. Per pass:
//   m  each part root (the sword, the shield; the bow, the quiver) on hunter joint `joint`:
//      world = joint's world * T(pos) R(quat) S(scale); with `place` / `axes`, turned with `joint` but placed at joint
//      `place` plus pos along joint `axes` (the sheathed Sword & Shield)
//   b  bones the pass sets (the bow's fold, a gunlance's or bowgun's working parts): local quat and scale, and pos where
//      the pass moves it off the model's own offset (null: keep it)
//   s  the meshes drawn and their materials shown; the others the game hides by zeroing their alpha
const STANCES = new Map();
function loadStance(pack){
  if (!STANCES.has(pack))
    STANCES.set(pack, loadJson('stances/' + pack + '.json').catch(e => {
      STANCES.delete(pack); noteError('stances/' + pack + '.json: ' + (e && e.message || e)); return null; }));
  return STANCES.get(pack);
}
const stanceNow = { pack: null, data: null };
function wantStance(){
  const c = wClass(state.weapon.cls), pack = c ? c.key : null;
  if (stanceNow.pack === pack) return;
  stanceNow.pack = pack; stanceNow.data = null;
  if (pack) loadStance(pack).then(d => { if (stanceNow.pack === pack) stanceNow.data = d; });
}
// the second copy of the weapon for a frame with two passes (loaded once per model, hidden when not needed)
const extras = [];
let extrasFor = null, extrasLoading = false;
function dropExtras(){
  for (const o of extras){ world.remove(o); releasePiece(o); }
  extras.length = 0; extrasFor = null;
}
async function ensureExtras(n){
  if (!weapon.obj || extrasLoading) return;
  if (extrasFor !== weapon.key) dropExtras();
  if (extras.length >= n) return;
  extrasLoading = true;
  try {
    const key = weapon.key, rec = WEAPONS.models[key];
    while (extras.length < n){
      const o = await loadPiece({ glb: rec.glb }, { wire: camBar.wireOn });
      if (weapon.key !== key){ releasePiece(o); break; }
      extrasFor = key; extras.push(o); world.add(o);
    }
  } finally { extrasLoading = false; }
}
// a mounted piece carrying the rig the pose drives (every piece carries all of it)
function hunterRig(){
  for (const k of ['leg', 'body', 'wst', 'arm', 'face', 'hair', 'helm']) if (mounted[k]) return mounted[k];
  return null;
}
// the state for this frame: the drawn stance's timeline while its clip plays, else the variant's rest
function stanceState(){
  const D = stanceNow.data;
  if (!D || !weapon.obj) return null;
  const vi = D.variants.findIndex(v => v.models.includes(weapon.key));
  if (vi < 0) return null;
  const now = nowPlaying();
  if (now.stance && pose.action && now.list === D.pack && D.clips[now.clip]){
    const tl = D.clips[now.clip][vi], f = Math.floor(pose.action.time * D.fps + 1e-4);
    let si = tl[0][1];
    for (const [f0, k] of tl){ if (f0 > f) break; si = k; }
    return D.states[si];
  }
  return D.states[D.rest[vi]];
}
const _wm = new THREE.Matrix4(), _wi = new THREE.Matrix4(), _wv = new THREE.Vector3(), _wq = new THREE.Quaternion(),
      _ws = new THREE.Vector3();
const nodeOf = (root, j) => root.getObjectByName(String(j) + String(j));     // three.js names "12:12" "1212"
function applyPass(obj, pass, rig){
  restoreBind(obj);
  obj.updateMatrixWorld(true);
  for (const [r, [joint, pos, q, sc, place, axes]] of Object.entries(pass.m)){
    const node = nodeOf(obj, r), bone = nodeOf(rig, joint);
    if (!node || !bone) continue;
    if (place === undefined){
      _wm.compose(_wv.fromArray(pos), _wq.fromArray(q), _ws.fromArray(sc));
      _wm.premultiply(bone.matrixWorld);
    } else {
      const P = nodeOf(rig, place), A = nodeOf(rig, axes);
      if (!P || !A) continue;
      _wm.compose(_wv.set(0, 0, 0), _wq.fromArray(q), _ws.fromArray(sc));
      _wm.premultiply(_wi.extractRotation(bone.matrixWorld));
      _wv.fromArray(pos).applyMatrix4(_wi.extractRotation(A.matrixWorld)).add(_ws.setFromMatrixPosition(P.matrixWorld));
      _wm.setPosition(_wv);
    }
    _wm.premultiply(_wi.copy(node.parent.matrixWorld).invert());
    _wm.decompose(node.position, node.quaternion, node.scale);
  }
  for (const [g, [pos, q, sc]] of Object.entries(pass.b)){
    const node = nodeOf(obj, g);
    if (!node) continue;
    if (pos) node.position.fromArray(pos);
    node.quaternion.fromArray(q); node.scale.fromArray(sc);
  }
  const extra = bowgunParts();
  obj.traverse(o => {
    if (!o.isMesh || !o.userData.fuKey) return;
    const [mi, mat] = o.userData.fuKey.split('/'), shown = pass.s[mi];
    o.visible = (!!shown && shown.includes(+mat)) || (mi === '0' && extra.includes(+mat));
  });
}
// THE BOWGUN PARTS the weapon draw shows (0x088D5918; game.js weaponRows): mesh 0's material entry 1 with the barrel (flag
// 0x20: the Light Bowgun's Long Barrel, the Heavy's Power Barrel), entry 2 with the Silencer (Light, 0x10) or the Shield
// (Heavy, 0x80). The stances' material lists come from a gun with no part fitted. Every bowgun model's mesh 0 lists
// materials 0, 1, 2 in order, so an entry is its material number.
const LBG = 'Light Bowgun', HBG = 'Heavy Bowgun';
function bowgunParts(){
  const w = state.weapon;
  if (w.cls !== LBG && w.cls !== HBG) return [];
  if (w.attach === 'barrel') return [1];
  if ((w.cls === LBG && w.attach === 'silencer') || (w.cls === HBG && w.attach === 'shield')) return [2];
  return [];
}
// THE ATTACHMENT ROW: the panel's own Attachment / Form row (base/ui/hunter-tab.js weaponForm), as GU's bowguns use it --
// None, then the class's two parts in the game's words (f0019 section 1: 420 Long Barrel, 421 Silencer; 435 Power
// Barrel, 436 Shield). The Animation panel wires its change to weapon.setForm (below).
const weaponFormSel = document.getElementById('weaponForm');
const ATTACH = { [LBG]: [['', 'None'], ['barrel', 'Long Barrel'], ['silencer', 'Silencer']],
                 [HBG]: [['', 'None'], ['barrel', 'Power Barrel'], ['shield', 'Shield']] };
function paintAttachment(){
  const opts = ATTACH[state.weapon.cls], field = document.getElementById('weaponFormField');
  field.style.display = opts ? '' : 'none';
  if (!opts) return;
  field.querySelector('label').textContent = 'Attachment';
  weaponFormSel.innerHTML = opts.map(([v, l], i) => '<option value="' + (i ? i : '') + '">' + esc(l) + '</option>').join('');
  if (!opts.some(o => o[0] === state.weapon.attach)) state.weapon.attach = '';
  const i = opts.findIndex(o => o[0] === state.weapon.attach);
  weaponFormSel.value = i > 0 ? String(i) : '';
}
function setAttachment(v){
  const opts = ATTACH[state.weapon.cls];
  state.weapon.attach = opts && v && opts[v] ? opts[v][0] : '';
}
// every frame, after the hunter's pose: the weapon where the game has it
function updateWeapon(){
  if (!weapon.obj){ for (const o of extras) o.visible = false; return; }
  const st = stanceState(), rig = hunterRig();
  if (!st || !rig){ weapon.obj.visible = false; for (const o of extras) o.visible = false; return; }
  weapon.obj.visible = true;
  rig.updateMatrixWorld(true);
  st.forEach((pass, i) => {
    const o = i ? extras[i - 1] : weapon.obj;
    if (o){ o.visible = true; applyPass(o, pass, rig); }
  });
  if (st.length > 1 + extras.length) ensureExtras(st.length - 1);
  for (let i = st.length - 1; i < extras.length; i++) if (i >= 0) extras[i].visible = false;
}

// THE STANCE (the Weapon panel's, GU's): the class's own clips, enabled while drawn; drawing with none picked takes the
// first, as GU's does. The select's values are the clips' indices (the shared Animation panel's chain picks by index); the
// hunter keeps the clip's name. The game names none of its clips: they are set:slot, as it stores them.
function stanceClips(){
  const c = wClass(state.weapon.cls), P = poseSet();
  const l = c && P && P.lists.find(x => x.id === c.key);
  return (l && l.clips) || [];
}
function buildStanceList(){
  const w = state.weapon, clips = stanceClips();
  if (w.stance && !clips.some(x => x.clip === w.stance)) w.stance = '';
  if (w.drawn && !w.stance && clips.length) w.stance = clips[0].clip;
  weaponPoseSel.innerHTML = clips.map((x, i) => '<option value="' + i + '" title="' + esc(x.clip + ', ' + x.dur.toFixed(2) + ' s') + '">' +
                                                esc('Motion ' + x.clip) + '</option>').join('');
  const i = clips.findIndex(x => x.clip === w.stance);
  weaponPoseSel.value = i >= 0 ? String(i) : (clips.length ? '0' : '');
  weaponPoseSel.disabled = !w.drawn || !clips.length;
  fieldOf(weaponPoseSel).hidden = !wClass(w.cls);
}
weaponClassSel.onchange = async () => {
  if (!animPanel.chainDriving) animPanel.chainStop();
  state.weapon.cls = weaponClassSel.value; state.weapon.stance = '';      // a new class starts on its first stance
  const opts = weaponOptions(state.weapon.cls);
  state.weapon.model = opts.length ? opts[0].model : '';
  buildWeaponLists(); await refreshWeapon(); await playPose(); saveState();
  animPanel.paintChain();                                // another class's stances go muted, this one's play
};
weaponModelSel.onchange = () => {
  state.weapon.model = weaponModelSel.value;
  buildWeaponLists(); refreshWeapon().then(saveState);
};
weaponDrawnSel.onchange = async () => { animPanel.chainStop(); await applyWeaponState(); saveState(); };
weaponPoseSel.onchange = async () => { animPanel.chainStop(); await applyWeaponState(); saveState(); };
// what the Weapon panel's Carry and Stance and the Pose select say, on screen: the Animation panel's chain and previews
// set those controls and call this (base/ui/animation-panel.js applyWeaponState)
async function applyWeaponState(){
  state.weapon.drawn = weaponDrawnSel.value === '1' && !!wClass(state.weapon.cls);
  const clips = stanceClips();
  if (weaponPoseSel.value !== '' && clips[+weaponPoseSel.value]) state.weapon.stance = clips[+weaponPoseSel.value].clip;
  poseFromSelect();
  buildStanceList();
  await playPose();
}

// ---- the Animation panel (base/ui/animation-panel.js) ----------------------------------------------------------------------
// A stance is named to the panel by its clip (a class has one pack, wNN, so a clip names it).
const stancesOfClass = () => stanceClips().map(x => ({ clip: x.clip, label: 'Motion ' + x.clip }));
const dummySel = () => ({});
const animPanel = createAnimationPanel(GAME, {
  pose,
  weapon: {
    poses: stancesOfClass,
    classJson: () => { const c = wClass(state.weapon.cls); return c ? { name: c.name } : null; },
    // GU's weapon gimmicks: MHFU has none read (no Arrow or Kinsect)
    // the panel's Attachment / Form select is MHFU's bowgun Attachment (above): its change lands here
    setForm: v => setAttachment(v), step(){}, setArrow(){}, setKinsect: async () => {}, setKinsectElement(){},
    setKinsectMotion: async () => {},
  },
  weaponClassSel, weaponPoseSel, weaponDrawnSel,
  weaponFormSel,
  arrowSel: dummySel(), kinsectSel: dummySel(), kinsectElSel: dummySel(), kinsectMotSel: dummySel(),
  applyWeaponState,
  buildPoseList: () => rebuildPoseList(),
  get saveState(){ return saveState; },
  get SAVED(){ return savedChain; },
});
// the game's loop flag per clip (above, THE LOOP), the base's hook (base/render/pose.js clipLoop): a Common clip repeats
// (the base's rule for a hunter pose, null); a stance takes its clip's flag
pose.clipLoop = entry => (entry && entry.stance === true ? !!entry.loop : null);

// ---- the panels with nothing in this version: Weapon and Guild Info (the Guild Card is not read)
for (const el of [weaponClassSel, document.getElementById('platePanel')]){
  const sec = el && (el.closest ? el.closest('section.panel') || el : el);
  if (sec) sec.hidden = true;
}

// ---- Guild Info (base/ui/guild-panel.js): MH Rise's Guild Card is not read (game.js guildInfo), so no plate and no titles ---
const HUNTERS = [];
let hunterIndex = 0, hunterBusy = false, hunterRenaming = false, hunterBoot = true;
const guildPanel = createGuildPanel(GAME, {
  get HUNTERS(){ return HUNTERS; },
  get activeMounts(){ return activeMounts; },
  get figure(){ return 'hunter'; },
  get figureCenter(){ return figureCenter; },
  get hunterIndex(){ return hunterIndex; },
  get playerBone(){ return playerBone; },
  get renderer(){ return renderer; },
  get saveState(){ return saveState; },
  get scene(){ return scene; },
  get weaponClassSel(){ return weaponClassSel; },
});
const { applyPlateFile, paintPlate, plateFileState, plateUpdate, restorePlate } = guildPanel;

// ---- Capture (base/ui/capture.js) ------------------------------------------------------------------------------------------
const capturePanel = createCapture(GAME, {
  get camPanel(){ return camPanel; },
  get camera(){ return camera; },
  get captureName(){ return captureName; },
  get fx(){ return fx; },
  get head(){ return head; },
  get lightPanel(){ return lightPanel; },
  get renderFrame(){ return renderFrame; },
  get renderer(){ return renderer; },
  get setIcon(){ return setIcon; },
  get setLabel(){ return setLabel; },
});
const { recFrame } = capturePanel;
function captureName(ext){
  const who = (HUNTERS[hunterIndex] && HUNTERS[hunterIndex].name) || 'Hunter';
  return 'MH Rise ' + who + ' ' + new Date().toISOString().slice(0, 10) + '.' + ext;
}

// ---- the session, the look and the set file -------------------------------------------------------------------------------
// The look (lighting, effects, the Camera panel and the camera bar's settings) rides beside the hunter as `look`; the
// hunter slots as `hunters` / `hunter`; the chain as its own fields.
function lookState(){
  return Object.assign(lightPanel.save(), {
    postfx: fxPanel.save(),
    camera: { fov: +camera.fov.toFixed(2), lens: lensFileState(), orbitLocked: camPanel.orbitLocked,
              spinStep: camBar.spinStep, spinRev: camBar.spinRev, damp: controls.enableDamping,
              zoomCursor: !!controls.zoomToCursor, face: camPanel.faceLock, flySpeed: +fly.speed.toFixed(3),
              wire: camBar.wireOn, cursor: camBar.hideCursor, grid: camBar.floorGridOn } });
}
// every field type-guarded: a save is whatever the last version of the app wrote
function restoreLook(o){
  if (!o || typeof o !== 'object'){ lightPanel.apply('studio'); return; }
  if ((o.lightRig && typeof o.lightRig === 'object') || typeof o.lighting === 'string') lightPanel.restore(o);
  else lightPanel.apply('studio');
  if (o.postfx && typeof o.postfx === 'object') fxPanel.restore(o.postfx);
  const c = o.camera;
  if (!c || typeof c !== 'object') return;
  if (Number.isFinite(c.fov)) setFov(c.fov);
  if (c.lens && typeof c.lens === 'object') applyLens(c.lens);
  if (typeof c.orbitLocked === 'boolean') camPanel.orbitLocked = c.orbitLocked;
  if (typeof c.spinStep === 'number') camBar.spinStep = Math.max(0, c.spinStep | 0) % camBar.SPIN_STEPS.length;
  if (typeof c.spinRev === 'boolean') camBar.spinRev = c.spinRev;
  if (typeof c.damp === 'boolean') controls.enableDamping = c.damp;
  if (typeof c.zoomCursor === 'boolean') controls.zoomToCursor = c.zoomCursor;
  document.getElementById('camDamp').checked = controls.enableDamping;
  document.getElementById('camZoomCursor').checked = !!controls.zoomToCursor;
  if (typeof c.face === 'boolean') setFaceLock(c.face);
  if (Number.isFinite(c.flySpeed)) setFlySpeed(c.flySpeed);
  if (typeof c.wire === 'boolean') camBar.wireOn = c.wire;
  if (typeof c.cursor === 'boolean') camBar.hideCursor = c.cursor;
  if (typeof c.grid === 'boolean') camBar.floorGridOn = c.grid;
  paintOrbitLock(); camBar.paintSpin(); camBar.paintWire(); camBar.paintCursor(); camBar.paintFloorGrid();
}
// the hunter on screen as a set and a slot keep it: its state, with the pigment rows read off the panel
function hunterNow(){
  state.pig = pigStateOfRows(); state.pigDev = pigPanel.slotDevState(); colourState();
  return hunterOf(state);
}
function saveState(){
  if (restoring) return;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(Object.assign({ v: 2 }, hunterNow(), { look: lookState(), plate: plateFileState() },
      hunterSaveState(), animPanel.chainSaveState())));
  } catch (_) {}
}
function currentSet(){
  return { app: 'MH Rise Armor Viewer', version: 1, hunter: hunterNow(), lighting: lightPanel.fileState(),
           effects: fxPanel.save(), view: cameraState(), plate: plateFileState() };
}
const isSet = d => !!d && typeof d === 'object' && (d.app === 'MH Rise Armor Viewer' || (d.hunter && typeof d.hunter === 'object'));
// A set onto the page: the hunter, then its lighting and effects where it has them, then its view -- or, with none or
// { view: false }, a fresh framing of the hunter
async function applySet(d, opt){
  opt = opt || {};
  if (!d || typeof d !== 'object') d = {};
  Object.assign(state, hunterOf(d.hunter));
  paintArmorSelects(); paintHunterRows(); buildWeaponLists();
  applyPigRows(state.pig, state.pigDev);
  await refresh();
  applyPigRows(state.pig, state.pigDev);   // the Default rows again, now the pieces are worn
  await playPose();
  if (d.lighting && typeof d.lighting === 'object') lightPanel.applyFile(d.lighting);
  else if ((d.lightRig && typeof d.lightRig === 'object') || typeof d.lighting === 'string') lightPanel.restore(d);
  if (d.effects && typeof d.effects === 'object') fxPanel.restore(d.effects);
  if ('plate' in d || opt.plate) applyPlateFile(d.plate);
  if (!(opt.view !== false && applyCameraState(d.view))) frameAll();
}
const saveOpen = createSaveOpen(GAME, { currentSet, isSet, applySet: d => applyLoadedSet(d) });
async function applyLoadedSet(d){
  if (hunterBusy) return;
  hunterBusy = true; setLoading(true);
  try { await applySet(d, { plate: true }); } finally { hunterBusy = false; setLoading(false); }
  saveState();
}

// ---- hunter slots ---------------------------------------------------------------------------------------------------------------
// The MHGU Armor Viewer's hunter slots (the shared base's Hunter Slots panel). A slot is a named hunter, { name, set }.
// The set is what the page shows of that hunter: what it wears, its face, hair, pigment, motion and weapon (`hunter`,
// the shape of `state`), its lighting and effects, and its view. Switching banks the hunter on screen into its slot and
// applies the other; a slot without lighting, effects or a view keeps what is on screen and frames the hunter. A first
// visit starts with two slots: the default female hunter and the default male.
const hunterList = document.getElementById('hunterList');
const escHtml = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function freeHunterName(){
  for (let n = 1; ; n++){ const nm = 'Hunter ' + n; if (!HUNTERS.some(h => h.name === nm)) return nm; }
}
{
  const savedHunters = SAVED && SAVED.hunters, savedHunter = SAVED && SAVED.hunter;
  const valid = h => h && typeof h === 'object' && typeof h.name === 'string' && h.name.trim() &&
                     (h.set === null || (h.set && typeof h.set === 'object'));
  if (Array.isArray(savedHunters) && savedHunters.some(h => valid(h) && h.set)){
    for (const h of savedHunters) if (valid(h)) HUNTERS.push({ name: h.name.trim().slice(0, 40), set: h.set, fresh: !!h.fresh });
    hunterIndex = Number.isInteger(savedHunter) && HUNTERS[savedHunter] ? savedHunter : 0;
  } else {
    HUNTERS.push({ name: 'Hunter 1', set: null });          // banked from the page once it is dressed
    if (!savedAny)                                          // a first visit: the other body, untouched
      HUNTERS.push({ name: 'Hunter 2', set: { hunter: Object.assign(clone(DEFAULTS), { g: state.g === 'f' ? 'm' : 'f' }) }, fresh: true });
  }
}
// the view the slot on screen was left with, taken before anything banks over it; the boot puts it back
const bootView = HUNTERS[hunterIndex] && HUNTERS[hunterIndex].set ? HUNTERS[hunterIndex].set.view : null;
function bankHunter(){ if (!hunterBusy && !hunterBoot && HUNTERS[hunterIndex]) HUNTERS[hunterIndex].set = currentSet(); }
// what saveState writes: the slots with the one on screen freshly banked. A hoisted function, so saveState can name it
function hunterSaveState(){
  try {
    bankHunter();
    if (!hunterRenaming) paintHunters();
    return { hunters: HUNTERS.map(h => ({ name: h.name, set: h.set, fresh: h.fresh || undefined })), hunter: hunterIndex };
  } catch (_) { return {}; }
}
function paintHunters(){
  hunterList.innerHTML = HUNTERS.map((h, i) => {
    const g = i === hunterIndex ? state.g : (h.set && h.set.hunter && h.set.hunter.g) || 'f';
    return '<li class="' + (i === hunterIndex ? 'on' : '') + '" data-k="' + i + '" title="' + (i === hunterIndex ? 'The hunter on screen' : 'Switch to this hunter') + '">' +
           '<span class="n">' + (i + 1) + '.</span><span class="lab">' + escHtml(h.name) + '</span>' +
           '<span class="tag">' + (g === 'm' ? 'Male' : 'Female') + '</span></li>';
  }).join('');
  document.getElementById('hunterDelete').disabled = HUNTERS.length < 2;
}
async function switchHunter(k, opt){
  opt = opt || {};
  if (!HUNTERS[k] || (k === hunterIndex && !opt.force) || hunterBusy) return;
  if (!opt.noBank) bankHunter();     // before the busy flag goes up: the bank skips while busy
  hunterBusy = true;
  setLoading(true);
  try {
    const to = HUNTERS[k];
    hunterIndex = k; paintHunters();
    await applySet(to.set, { plate: true });
    delete to.fresh;
  } finally { hunterBusy = false; setLoading(false); }
  paintPlate();
  saveState();
}
hunterList.onclick = e => {
  const li = e.target && e.target.closest ? e.target.closest('li') : null;
  if (!li || hunterRenaming) return;
  switchHunter(+li.dataset.k);
};
// Copy: a new hunter, a copy of the one on screen
document.getElementById('hunterCopy').onclick = () => {
  if (hunterBusy) return;
  bankHunter();
  HUNTERS.push({ name: freeHunterName(), set: currentSet() });
  hunterIndex = HUNTERS.length - 1;
  paintHunters(); saveState();
};
// New: a hunter of this gender with every Hunter option on its default (GU's): the view's own settings -- the weapon in
// hand, the lighting, the effects and the camera -- stay as they are
document.getElementById('hunterNew').onclick = async () => {
  if (hunterBusy) return;
  bankHunter();
  const hunter = Object.assign(clone(DEFAULTS), { g: state.g, weapon: clone(state.weapon) });
  HUNTERS.push({ name: freeHunterName(), set: { hunter, view: cameraState() } });
  await switchHunter(HUNTERS.length - 1, { noBank: true });
};
document.getElementById('hunterRename').onclick = () => {
  const li = hunterList.querySelector('li.on'); if (!li || hunterRenaming) return;
  const lab = li.querySelector('.lab'), h = HUNTERS[hunterIndex];
  const inp = document.createElement('input'); inp.type = 'text'; inp.maxLength = 40; inp.value = h.name;
  hunterRenaming = true;
  lab.replaceWith(inp); inp.focus(); inp.select();
  let done = false;
  const finish = keep => {
    if (done) return; done = true; hunterRenaming = false;
    const v = inp.value.trim();
    if (keep && v) h.name = v.slice(0, 40);
    paintHunters(); saveState();
  };
  inp.onkeydown = ev => { if (ev.key === 'Enter') finish(true); else if (ev.key === 'Escape') finish(false); };
  inp.onblur = () => finish(true);
};
document.getElementById('hunterDelete').onclick = async () => {
  if (HUNTERS.length < 2 || hunterBusy) return;
  const h = HUNTERS[hunterIndex];
  if (!confirm('Delete ' + h.name + '? Its look is lost.')) return;
  HUNTERS.splice(hunterIndex, 1);
  const next = Math.min(hunterIndex, HUNTERS.length - 1);
  hunterIndex = -1;
  await switchHunter(next, { noBank: true, force: true });
};
// Reset: the defaults for the hunter on screen -- its gender kept, no armour, the first face and hairstyle, the starting
// motion, the Studio lighting, no effects and a fresh framing. It replaces a slot's look, so it asks first.
document.getElementById('resetBtn').onclick = async () => {
  if (hunterBusy) return;
  const h = HUNTERS[hunterIndex];
  if (!confirm('Reset ' + (h ? h.name : 'the hunter') + ' (' + (state.g === 'm' ? 'male' : 'female') + ') to the defaults? The current look is replaced.')) return;
  filterEl.value = '';
  hunterBusy = true; setLoading(true);
  try {
    await applySet({ hunter: Object.assign(clone(DEFAULTS), { g: state.g }), lighting: { preset: 'studio' }, effects: { preset: 'off' } },
                   { view: false });
  } finally { hunterBusy = false; setLoading(false); }
  saveState();
};

// ---- the loop ---------------------------------------------------------------------------------------------------------------
// one frame's pose and weapon (the loop's, and __view.tick's: checks run with the page hidden, where the loop stops)
function stepFigure(){
  if (pose.mixer) pose.step(Object.values(mounted));
  updateWeapon();                         // the weapon follows the bones the pose just set
}
addEventListener('resize', fitRenderer);
new ResizeObserver(fitRenderer).observe(viewport);
fitRenderer();
renderer.setAnimationLoop(() => {
  stepFigure();
  pigPanel.stepDeviant(performance.now() / 1000);   // a Rainbow pigment row steps (the game's own table and blend)
  fitPlanes(); updateDepthBias();
  animPanel.paintAnim(); animPanel.stepChainHold();
  lightPanel.step();                       // the key light's orbit
  if (camPanel.camMode === 'fly') stepFly(); else controls.update();   // update() would look at the target
  lightPanel.track(); head.position.copy(camera.position);
  renderFrame();
  recFrame();
});

// ---- the boot ---------------------------------------------------------------------------------------------------------------
restoreLook(SAVED && SAVED.look);
paintCamMode(); paintFlySpeed();
paintArmorSelects(); paintHunterRows(); buildWeaponLists();
applyPigRows(state.pig, state.pigDev);
await refresh();
applyPigRows(state.pig, state.pigDev);     // the Default rows take the worn pieces' own colours
await playPose();
animPanel.paintChain();
if (SAVED && SAVED.plate) restorePlate(SAVED.plate); else paintPlate();
frameAll();
// the slot on screen comes back with the view it was left with, as the MHGU Armor Viewer's does
if (bootView) applyCameraState(bootView);
restoring = false;
hunterBoot = false;
bankHunter(); paintHunters(); saveState();   // the hunter on screen into its slot, now that it is dressed
document.dispatchEvent(new Event('viewer-ready'));   // the side panels unlock (base/ui/shell.js)

Object.assign(window.__view, { DATA, WEAPONS, state, mounted, scene, camera, controls, world, pose, refresh, frameAll,
                  hairRule, hairDev: async r => { hairDevRule = r || null; await refresh(); },
                  playPose, applyAllColours, renderer, setFocal, setFov, lookState, restoreLook, currentSet, applySet,
                  pigPanel, armorPanel, hunterPanel, animPanel, camPanel, camBar, lightPanel, fxPanel, guildPanel, saveOpen,
                  weaponPanel, slotPigment, pigmentOf, tick: stepFigure, dev: devWear, renderFrame,
  weapon: { obj: () => weapon.obj, key: () => weapon.key, extras, place: updateWeapon, refresh: refreshWeapon,
            stance: stanceState, stanceNow, playing: nowPlaying, stances: stancesOfClass },
  hunters: { list: () => HUNTERS.map((h, i) => ({ name: h.name, g: i === hunterIndex ? state.g : (h.set && h.set.hunter && h.set.hunter.g) || null,
                                                   banked: !!h.set, fresh: !!h.fresh })),
             index: () => hunterIndex, switchTo: k => switchHunter(k) },
  aimPoint: () => camPanel.aimPoint(new THREE.Vector3()).toArray(),
});
