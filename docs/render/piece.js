// One player model -- an armour piece, the face or a hairstyle -- on the shared base's render modules (docs/base/render).
//
// MH RISE'S SHADING IS NOT DECODED (no master material or shader is read). Each mesh is a plain three.js
// MeshStandardMaterial (metalness 0, roughness 1) with the material file's colour map and normal map; two-sided and cut
// by the material's own flags (scripts/build_viewer.py material(): INFERRED bits). The roughness / metal channels, the
// emissive, fur, film and the skin's tone map are not bound. What each master material adds here, every rule INFERRED
// from the maps and the parameter names, none read from a shader:
//   PL_Default (armour)  the colour map is painted pale under the colour mask (UserColorchangeMap: red, green) and the
//                        material's two colours S_col_R / S_col_G are multiplied in through it: dyeMaterial
//   PL_Hair              the colour map is grey strands with the cut in its alpha; multiplied by Hair_Color
//   PL_NPC_eye           the colour map is a grey iris; multiplied by Eye_Color inside the iris disc: eyeMaterial
//   Eyelash              an alpha map alone; drawn in Eyelash_Color
// Every piece is skinned to the player skeleton by bone NAME: the build names each bone node "<index>:<gid>" and
// armor.json pieces[].joints gives each skin joint's gid (the name's place in armor.json `bones`), so the base's gid
// lookups (aim, alignment) find the same bone on every piece (docs/base/render/skeleton.js).
import * as THREE from 'three';
import { loadGlb, getTexture } from '../base/render/assets.js';
import { skeletonClone } from '../base/render/skeleton.js';
import { allMats } from '../base/render/material.js';

export const pieceMats = [];

// THE EYE (PL_NPC_eye; INFERRED). eye_ALBD is a grey iris on a shaded eyeball; its alpha is 0 inside the iris disc and 1
// outside (READ from the map; the material's Mask, eye_CMM_ALB, holds the same disc in red). The pupil colour tints the
// iris: colour = albedo x mix(1, eyeColour x EYE_GAIN, disc). EYE_GAIN is the viewer's own number (the file's
// Eye_Color is dark, 0.17 0.14 0.13 linear, over an iris painted near mid grey).
const EYE_GAIN = 2.0;
const EYE_MAP = [
  '#ifdef USE_MAP',
  '  vec4 sampledDiffuseColor = texture2D( map, vMapUv );',
  '  diffuseColor.rgb *= sampledDiffuseColor.rgb * mix( vec3( 1.0 ), uEyeColor * ' + EYE_GAIN.toFixed(1) + ', 1.0 - sampledDiffuseColor.a );',
  '#endif'].join('\n');
function eyeMaterial(mat, x){
  const own = Array.isArray(x.color) ? x.color : [1, 1, 1];
  const colour = { value: new THREE.Color(own[0], own[1], own[2]) };
  // the material files name the eyes: EyeR, EyeL
  mat.userData.eye = { side: /L$/.test(mat.name) ? 'l' : 'r', colour, own };
  mat.onBeforeCompile = sh => {
    sh.uniforms.uEyeColor = colour;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uEyeColor;')
      .replace('#include <map_fragment>', EYE_MAP);
  };
  mat.customProgramCacheKey = () => 'mhrise-eye';
}

// THE ARMOUR'S TWO COLOURS (PL_Default; INFERRED): colour = albedo x mix(1, colour R, mask red) x mix(1, colour G, mask
// green). Each starts at the material's own S_col_R / S_col_G (extras.scol, linear); the page's pigment row replaces the
// red region's (docs/app.js applyArmourColours).
// THE DYE MASK view (dyeShow): the piece in dim grey, the red region red and the green region green.
export const dyeShow = { value: 0 };
const DYE_HEAD = 'uniform sampler2D uDyeMask; uniform vec3 uDyeA; uniform vec3 uDyeB; uniform float uDyeShow;';
const DYE_MAP = [
  '#include <map_fragment>',
  '#ifdef USE_MAP',
  '{',
  '  vec3 dyeBase = diffuseColor.rgb;',
  '  vec4 dyeMask = texture2D( uDyeMask, vMapUv );',
  '  vec3 dyed = dyeBase * mix( vec3( 1.0 ), uDyeA, dyeMask.r ) * mix( vec3( 1.0 ), uDyeB, dyeMask.g );',
  '  if ( uDyeShow > 0.5 ){',
  '    dyed = vec3( dot( dyeBase, vec3( 0.2126, 0.7152, 0.0722 ) ) ) * 0.3;',
  '    dyed = mix( dyed, vec3( 1.0, 0.03, 0.03 ), dyeMask.r );',
  '    dyed = mix( dyed, vec3( 0.03, 0.8, 0.05 ), dyeMask.g );',
  '  }',
  '  diffuseColor.rgb = dyed;',
  '}',
  '#endif'].join('\n');
function dyeMaterial(mat, x, jobs){
  const own = x.scol;
  const u = { uDyeMask: { value: null }, uDyeA: { value: new THREE.Vector3(own[0][0], own[0][1], own[0][2]) },
              uDyeB: { value: new THREE.Vector3(own[1][0], own[1][1], own[1][2]) }, uDyeShow: dyeShow };
  mat.userData.dye = u;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + DYE_HEAD)
      .replace('#include <map_fragment>', DYE_MAP);
  };
  mat.customProgramCacheKey = () => 'mhrise-dye';
  jobs.push(getTexture(x.cmm, { linear: true }).then(t => { u.uDyeMask.value = t; }));
}

// rec: an armor.json pieces record { glb, joints }; ctx: { wire }
export async function loadPiece(rec, ctx){
  const gltf = await loadGlb(rec.glb, rec.glb);
  const root = skeletonClone(gltf.scene);
  const jobs = [], mats = [], made = new Map();
  root.traverse(o => {
    if (!(o.isMesh || o.isSkinnedMesh)) return;
    o.userData.part = o.userData.group | 0;
    o.frustumCulled = false;              // skinned: the bind-pose bounds say nothing once posed
    // one material per source material per mount (the loader's own is shared through the glb cache)
    const src = o.material;
    let mat = made.get(src);
    if (!mat){
      const x = src.userData || {};       // the material's extras: each bound map's WebP, `mdf`, the file's colours
      const type = (x.mdf || {}).type || '';
      mat = src.clone();
      mat.vertexColors = false;
      if (type === 'PL_NPC_eye') eyeMaterial(mat, x);
      else if (x.cmm && Array.isArray(x.scol)) dyeMaterial(mat, x, jobs);
      // the file's own colour: the hair's (white in every file read) and the eyelashes' (black)
      if ((type === 'PL_Hair' || type === 'Eyelash') && Array.isArray(x.color)) mat.color.setRGB(x.color[0], x.color[1], x.color[2]);
      mat.wireframe = !!(ctx && ctx.wire);
      if (x.albedo) jobs.push(getTexture(x.albedo).then(t => { mat.map = t; mat.needsUpdate = true; }));
      if (x.normal) jobs.push(getTexture(x.normal, { linear: true }).then(t => { mat.normalMap = t; mat.needsUpdate = true; }));
      made.set(src, mat);
      allMats.push(mat); pieceMats.push(mat); mats.push(mat);
    }
    o.material = mat;
  });
  await Promise.all(jobs);
  root.userData.joints = rec.joints || [];
  root.userData.mats = mats;
  // the rest pose, so "Bind Pose" can put a posed piece back (the pose driver writes the bones directly). The root itself
  // is left out: its transform is the page's placement onto the body (docs/app.js alignMounts), not a pose
  root.userData.bind = [];
  root.traverse(o => { if (o !== root) root.userData.bind.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]); });
  return root;
}

// Give a model's materials back when it leaves the scene (textures stay in the asset cache, shared between models)
export function releasePiece(root){
  if (!root) return;
  root.traverse(o => {
    if (!(o.isMesh || o.isSkinnedMesh)) return;
    const m = o.material;
    if (m){
      for (const list of [allMats, pieceMats]){ const i = list.indexOf(m); if (i >= 0) list.splice(i, 1); }
      m.dispose();
    }
  });
}

// put a model back exactly as it loaded
export function restoreBind(root){
  for (const [node, p, q, sc] of (root && root.userData.bind) || []){
    node.position.copy(p); node.quaternion.copy(q); node.scale.copy(sc);
  }
}
