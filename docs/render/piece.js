// One player model -- an armour piece, the face or a hairstyle -- on the shared base's render modules (docs/base/render).
//
// THE COLOUR RULES HERE ARE THE GAME'S OWN SHADERS' (READ, 2026-12-08). Each master material's compiled shaders are in
// the pak; the arithmetic below is its G-buffer pixel shader's, a line for a line (Rise-Extract\CLAUDE.md "The player
// shaders" has how they were found and read). Each mesh is still a plain three.js MeshStandardMaterial (metalness 0,
// roughness 1): the game's roughness, metal, translucency and emissive are read too and NOT bound yet, and its lighting
// is not the viewer's. Two-sided and cut by the material's own flags (scripts/build_viewer.py material(): INFERRED bits).
//   PL_Default (armour)  colour = mix( mix( map, 2 x map x S_col_R, mask red ), 2 x map x S_col_G, mask green ): dyeMaterial
//   PL_Hair              colour = map x Hair_Color (the map's alpha is the cut)
//   PL_NPC_eye           the iris is scaled about the middle by eye_Scale and tinted by Eye_Color under the Mask's red;
//                        the Mask's green, looked up by the normal, is the catchlight: eyeMaterial
//   Eyelash              an alpha map alone, drawn in Eyelash_Color; its three bands are picked by EyelashMapNum (the
//                        page slides the map: docs/app.js applyChara, Eyelash Length)
//   PL_EditFace (face)   the four faces of its atlas blended by Age and Muscle Definition, the Skin Tone, then the three
//                        makeup layers, the eyebrows and the facial hair, each from its own map: faceMaterial
//   PL_Skin / PL_Skin_Muscle / NPC_Skin
//                        colour = map x SKIN_K x the Skin Tone x Adjuatment_color (userData.skin; the page sets the
//                        material's colour, docs/app.js applyChara)
// THE NORMAL MAPS reach the page as ordinary tangent normal maps (the build unpacks the game's two packings), on the
// meshes' own tangents; the face's atlas comes still packed and is unpacked here, after the blend.
// Every piece is skinned to the player skeleton by bone NAME: the build names each bone node "<index>:<gid>" and
// armor.json pieces[].joints gives each skin joint's gid (the name's place in armor.json `bones`), so the base's gid
// lookups (aim, alignment) find the same bone on every piece (docs/base/render/skeleton.js).
import * as THREE from 'three';
import { loadGlb, getTexture as baseTexture } from '../base/render/assets.js';
import { skeletonClone } from '../base/render/skeleton.js';
import { allMats } from '../base/render/material.js';

export const pieceMats = [];

// THE TEXTURES LIVE ON THEIR OWN SITE when published (Raven, 2026-12-08: "deploy the Github Page"). A GitHub Pages site may
// hold 1 GB and docs/ is 1.34 GB with the weapons, so scripts/publish_split.py publishes the folders named in
// docs/asset-sites.json (today: tex/) as their own Pages sites and the main site's deploy leaves them out. Pages answers
// any origin, so a map is fetched from its site by URL. Served from this machine nothing is set and every file is local.
let assetSites = null;
export function setAssetSites(doc){ assetSites = doc && doc.base && doc.folders ? doc : null; }
export function assetUrl(file){
  const f = String(file), n = assetSites && !/^[a-z]+:|^\//i.test(f) ? assetSites.folders[f.split('/')[0]] : null;
  return n ? assetSites.base + n + '/' + f : f;
}
const getTexture = (file, opt) => baseTexture(assetUrl(file), opt);

// a global the fragment stages share: what a later stage adds to the light the surface gives off
const GLOW_HEAD = 'vec3 gGlow = vec3( 0.0 );';
const GLOW_ADD = '#include <emissivemap_fragment>\n  totalEmissiveRadiance += gGlow;';
// the shaders' own cell arithmetic: a number n (1 = the first cell) in a map of `cols` columns, rows `row` high --
// the column is n's remainder (keeping n's sign, as the shader's does), the row its whole part
const CELL_FN = [
  'vec2 mhCell( float n, float cols, float row ){',
  '  float k = ( n - 1.0 ) / cols, f = fract( abs( k ) );',
  '  return vec2( k >= 0.0 ? f : -f, floor( k ) * row );',
  '}',
  'float mhIn( vec2 p, vec2 hi ){ return ( p.x > 0.0 && p.x <= hi.x && p.y > 0.0 && p.y <= hi.y ) ? 1.0 : 0.0; }'].join('\n');

// THE EYE (PL_NPC_eye; READ). uv' = ( uv - 0.5 ) / ( eye_Scale x 0.3 + 0.9 ) + 0.5, nothing outside 0..1;
// colour = mix( map, map x Eye_Color, Mask red ); then the catchlight h = the Mask's green at ( n.x, -n.y ) x 0.5 + 0.5
// of the view-space vertex normal: colour = mix( colour, 1, h ), and h is also given off as light (Eye_Hilight_Color
// white, Eye_Hilight_Rate 0 in the files: the shader's term is then h itself).
const EYE_MAP = [
  '#ifdef USE_MAP',
  '{',
  '  vec2 euv = ( vMapUv - 0.5 ) / ( uEyeScale * 0.3 + 0.9 ) + 0.5;',
  '  float ein = mhIn( euv, vec2( 1.0 ) );',
  '  vec3 ealb = texture2D( map, euv ).rgb * ein;',
  '  float edisc = texture2D( uEyeMask, euv ).r * ein;',
  '  vec3 ecol = mix( ealb, ealb * uEyeColor, edisc );',
  '  vec3 evn = normalize( vNormal );',
  '  float ehi = texture2D( uEyeMask, vec2( evn.x * 0.5 + 0.5, 0.5 - evn.y * 0.5 ) ).g;',
  '  diffuseColor.rgb *= mix( ecol, vec3( 1.0 ), ehi );',
  '  gGlow = vec3( ehi );',
  '}',
  '#endif'].join('\n');
function eyeMaterial(mat, x, jobs){
  const own = Array.isArray(x.color) ? x.color : [1, 1, 1];
  const colour = { value: new THREE.Color(own[0], own[1], own[2]) };
  const u = { uEyeColor: colour, uEyeMask: { value: null }, uEyeScale: { value: Number.isFinite(x.eyeScale) ? x.eyeScale : 0 } };
  // the material files name the eyes: EyeR, EyeL
  mat.userData.eye = { side: /L$/.test(mat.name) ? 'l' : 'r', colour, own };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uEyeColor; uniform sampler2D uEyeMask; uniform float uEyeScale;\n' + GLOW_HEAD + '\n' + CELL_FN)
      .replace('#include <map_fragment>', EYE_MAP)
      .replace('#include <emissivemap_fragment>', GLOW_ADD);
  };
  mat.customProgramCacheKey = () => 'mhrise-eye-2';
  if (x.mask) jobs.push(getTexture(x.mask).then(t => { u.uEyeMask.value = t; }));
}

// THE FACE (PL_EditFace; READ from its shader, PS_GBuffer). FaceBaseMap and the normal map are 2 x 2 atlases of four
// faces on one layout: top left the plain one, top right for Age above 0, bottom right for Age below 0, bottom left for
// Muscle Definition (at half its value) --
//   skin   = mix( mix( mix( TL, TR, sat( Age ) ), BR, sat( -Age ) ), BL, Muscle x 0.5 ) x SKIN_K x the Skin Tone
// THE MAKEUP, three layers A, B, C from one 6 x 6 map (uPaint: number, scale X, scale Y; uPaintOff; uPaintCol):
//   p      = ( 6 / scale ) x ( ( uv - 0.5 ) / 6 -+ offset terms ) + 1 / 12, drawn where p is inside one cell
//   cover  = PaintColor.a x the cell's red (numbers 1-36) or blue (37-72); colour = PaintColor x the cell's green
//            (1-36; 1 for 37-72). Numbers 19-24 go on over the eyebrows, the others under them
//   light  = colour x 8 x Paint_Emissive, laid down the same way
// THE EYEBROWS (uBrow: number, MayuMapScale, the second set): a 2 x 8 map, cover x MayuMapcolor.a and a shade x
//   MayuMapcolor's colour; nothing for a number above 16. The page's map holds the two sets one over the other.
// THE FACIAL HAIR (uBeard: number): a 4 x 7 map; colour += ( ( blue - colour ) + BeardColor x green ) x red x BeardColor.a
// THE SCALP (haegiwa_ALBA, "hairline"; READ): sampled through the face's SECOND UV set and laid on last,
//   colour = mix( colour, Hair_Color x map, map alpha )
// The set is the two sides of the scalp, in the lower right quarter of the square, and every hairstyle's own colour
// map holds a painted scalp exactly there; the face file binds a black null. INFERRED: the game binds the worn
// hairstyle's colour map (bindScalp below; scripts/build_viewer.py has the measurements). It is why no bare skin
// shows where a helm presses the hair flat.
// THE NORMAL: the atlas's two packed channels are blended the same way and unpacked after (faceNormalAt), the
// Muscle one added on at Muscle x 0.8.
// How the character creator's rows become these numbers is the game's code, in no file read: docs/app.js applyChara.
export const SKIN_K = [1.19718, 1.34921, 1.41667];
const FACE_HEAD = [
  'uniform float uFaceAge; uniform float uFaceMuscle; uniform vec3 uFaceSkin;',
  'uniform sampler2D uBrowMap; uniform sampler2D uBeardMap; uniform sampler2D uPaintMap;',
  'uniform vec4 uBrow; uniform vec4 uBrowColor; uniform float uBeard; uniform vec4 uBeardColor;',
  'uniform vec4 uPaint[ 3 ]; uniform vec4 uPaintOff[ 3 ]; uniform vec4 uPaintCol[ 3 ];',
  'uniform sampler2D uScalpMap; uniform vec4 uScalpColor; varying vec2 vScalpUv;',
  GLOW_HEAD, CELL_FN].join('\n');
const FACE_MAP = [
  '#ifdef USE_MAP',
  '{',
  '  vec2 fuv = vMapUv;',
  '  vec2 fq = clamp( fuv, 0.004, 0.996 ) * 0.5;',
  '  float ageP = clamp( uFaceAge, 0.0, 1.0 ), ageN = clamp( - uFaceAge, 0.0, 1.0 );',
  '  vec3 fc = mix( texture2D( map, fq ).rgb, texture2D( map, fq + vec2( 0.5, 0.0 ) ).rgb, ageP );',
  '  fc = mix( fc, texture2D( map, fq + vec2( 0.5, 0.5 ) ).rgb, ageN );',
  '  fc = mix( fc, texture2D( map, fq + vec2( 0.0, 0.5 ) ).rgb, uFaceMuscle * 0.5 );',
  '  fc *= vec3( ' + SKIN_K.join(', ') + ' ) * uFaceSkin;',
  // the three makeup layers
  '  vec3 pCol[ 3 ]; float pA[ 3 ]; float pOver[ 3 ]; vec3 pGlow[ 3 ];',
  '  for ( int i = 0; i < 3; i ++ ){',
  '    vec4 P = uPaint[ i ];',
  '    vec2 pp = vec2( ( 6.0 / P.y ) * ( ( fuv.x - 0.5 ) / 6.0 - ( 0.5 - uPaintOff[ i ].x ) * 0.05 ),',
  '                    ( 6.0 / P.z ) * ( ( fuv.y - 0.5 ) / 6.0 + uPaintOff[ i ].y * 0.05 ) ) + 1.0 / 12.0;',
  '    float pin = mhIn( pp, vec2( 1.0 / 6.0 ) );',
  '    vec3 pt = texture2D( uPaintMap, mhCell( P.x, 6.0, 1.0 / 6.0 ) + pp ).rgb * pin;',
  '    float pHi = clamp( P.x - 36.0, 0.0, 1.0 );',
  '    pCol[ i ] = uPaintCol[ i ].rgb * mix( pt.g, 1.0, pHi );',
  '    pA[ i ] = uPaintCol[ i ].a * mix( pt.r, pt.b, pHi );',
  '    pOver[ i ] = clamp( ( P.x - 18.0 ) * ( 25.0 - P.x ), 0.0, 1.0 );',
  '    pGlow[ i ] = pCol[ i ] * 8.0 * uPaintOff[ i ].z;',
  '  }',
  '  vec3 fe = pA[ 0 ] * pGlow[ 0 ];',
  '  fc += ( 1.0 - pOver[ 0 ] ) * pA[ 0 ] * ( pCol[ 0 ] - fc );',
  '  for ( int i = 1; i < 3; i ++ ){',
  '    fc += ( 1.0 - pOver[ i ] ) * pA[ i ] * ( pCol[ i ] - fc );',
  '    fe += ( 1.0 - pOver[ i ] ) * pA[ i ] * ( pGlow[ i ] - fe );',
  '  }',
  // the eyebrows
  '  vec2 bp = vec2( ( 2.0 / uBrow.y ) * ( fuv.x * 0.5 - 0.25 ) + 0.25, ( 8.0 / uBrow.y ) * ( fuv.y * 0.125 - 0.0325 ) + 0.0625 );',
  '  float bin = mhIn( bp, vec2( 0.5, 0.125 ) ) * ( 1.0 - clamp( uBrow.x - 16.0, 0.0, 1.0 ) );',
  '  vec2 bat = fract( mhCell( uBrow.x, 2.0, 0.125 ) + bp );',
  '  vec2 bt = texture2D( uBrowMap, vec2( bat.x, ( bat.y + uBrow.z ) * 0.5 ) ).rg * bin;',
  '  float bA = uBrowColor.a * bt.r;',
  '  fc = mix( fc, uBrowColor.rgb * bt.g, bA );',
  '  fe *= 1.0 - bA;',
  '  for ( int i = 0; i < 3; i ++ ){',
  '    fc = mix( fc, pCol[ i ], pOver[ i ] * pA[ i ] );',
  '    fe = mix( fe, pGlow[ i ], pOver[ i ] * pA[ i ] );',
  '  }',
  // the facial hair
  '  vec2 dp = vec2( fuv.x * 0.5 - 0.125, fuv.y * 0.5 - 0.148821 );',
  '  vec3 dt = texture2D( uBeardMap, mhCell( uBeard, 4.0, 1.0 / 7.0 ) + dp ).rgb * mhIn( dp, vec2( 0.25, 1.0 / 7.0 ) );',
  '  fc += ( ( dt.b - fc ) + uBeardColor.rgb * dt.g ) * dt.r * uBeardColor.a;',
  '  fe *= 1.0 - dt.r;',
  // the scalp: the hairstyle's own map x the hair's colour (uScalpColor.a is 0 until a map is bound)
  '  vec4 st = texture2D( uScalpMap, vScalpUv );',
  '  float sA = st.a * uScalpColor.a;',
  '  fc = mix( fc, uScalpColor.rgb * st.rgb, sA );',
  '  fe *= 1.0 - sA;',
  '  diffuseColor.rgb *= fc;',
  '  gGlow = fe;',
  '}',
  '#endif'].join('\n');
const FACE_NORMAL_FN = [
  'vec3 mhOct( vec2 ga ){',
  '  vec2 p = ga * 2.0 - 1.0; p = sign( p ) * p * p;',
  '  vec2 xy = vec2( p.x + p.y, p.x - p.y ) * 0.5;',
  '  return normalize( vec3( xy, 1.0 - abs( xy.x ) - abs( xy.y ) ) );',
  '}',
  'vec3 faceNormalAt( vec2 uv ){',
  '  vec2 fq = clamp( uv, 0.004, 0.996 ) * 0.5;',
  '  vec2 ga = mix( texture2D( normalMap, fq ).rg, texture2D( normalMap, fq + vec2( 0.5, 0.0 ) ).rg, clamp( uFaceAge, 0.0, 1.0 ) );',
  '  ga = mix( ga, texture2D( normalMap, fq + vec2( 0.5, 0.5 ) ).rg, clamp( - uFaceAge, 0.0, 1.0 ) );',
  '  vec3 n = mhOct( ga ), m = mhOct( texture2D( normalMap, fq + vec2( 0.0, 0.5 ) ).rg );',
  '  return mix( n, normalize( vec3( m.xy + n.xy, n.z ) ), uFaceMuscle * 0.8 );',
  '}'].join('\n');
const V4 = (a, b, c, d) => new THREE.Vector4(a, b, c, d);
function faceMaterial(mat, x, jobs){
  const u = { uFaceAge: { value: 0 }, uFaceMuscle: { value: 0 }, uFaceSkin: { value: new THREE.Color(1, 1, 1) },
              uBrowMap: { value: null }, uBeardMap: { value: null }, uPaintMap: { value: null },
              uBrow: { value: V4(1, 0.5, 0, 0) }, uBrowColor: { value: V4(0, 0, 0, 0) },
              uBeard: { value: 1 }, uBeardColor: { value: V4(1, 1, 1, 0) },
              uPaint: { value: [V4(1, 3, 3, 0), V4(1, 3, 3, 0), V4(1, 3, 3, 0)] },
              uPaintOff: { value: [V4(0.5, 0.5, 0, 0), V4(0.5, 0.5, 0, 0), V4(0.5, 0.5, 0, 0)] },
              uPaintCol: { value: [V4(1, 1, 1, 0), V4(1, 1, 1, 0), V4(1, 1, 1, 0)] },
              uScalpMap: { value: null }, uScalpColor: { value: V4(0, 0, 0, 0) } };
  mat.userData.face = { age: u.uFaceAge, muscle: u.uFaceMuscle, skin: u.uFaceSkin, brow: u.uBrow, browColor: u.uBrowColor,
                        beard: u.uBeard, beardColor: u.uBeardColor, paint: u.uPaint, paintOff: u.uPaintOff, paintCol: u.uPaintCol,
                        maps: { brow: u.uBrowMap, beard: u.uBeardMap, paint: u.uPaintMap },
                        scalp: u.uScalpMap, scalpColor: u.uScalpColor, scalpOf: null };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    // the second UV set (the glb's TEXCOORD_1, three's uv1), for the scalp
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n#ifndef USE_UV1\nattribute vec2 uv1;\n#endif\nvarying vec2 vScalpUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvScalpUv = uv1;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FACE_HEAD)
      .replace('#include <normalmap_pars_fragment>', '#include <normalmap_pars_fragment>\n#ifdef USE_NORMALMAP\n' + FACE_NORMAL_FN + '\n#endif')
      .replace('#include <map_fragment>', FACE_MAP)
      .replace('#include <emissivemap_fragment>', GLOW_ADD)
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps
        .replaceAll('texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0', 'faceNormalAt( vNormalMapUv )'));   // both branches: the tangent-space one is the second
  };
  mat.customProgramCacheKey = () => 'mhrise-face-4';
  if (x.faceNormal) jobs.push(getTexture(x.faceNormal, { linear: true }).then(t => { mat.normalMap = t; mat.needsUpdate = true; }));
}
// the face's three overlay maps (armor.json face.maps), onto a face material: the eyebrow and makeup maps are numbers,
// the beard map a colour map (its file is sRGB); no mipmaps -- a cell's edge must not take in its neighbour
export async function bindFaceMaps(mat, maps){
  const f = mat.userData.face;
  if (!f || !maps) return;
  const plain = t => { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
  const [brow, beard, paint] = await Promise.all([getTexture(maps.brow, { linear: true }), getTexture(maps.beard), getTexture(maps.paint, { linear: true })]);
  f.maps.brow.value = plain(brow); f.maps.beard.value = plain(beard); f.maps.paint.value = plain(paint);
}

// a hairstyle's colour map (armor.json pieces[hair].scalp) as the face's scalp map; null = none. The colour's alpha
// turns it on (docs/app.js applyHunterColours sets the hair's colour)
export async function bindScalp(mat, path){
  const f = mat.userData.face;
  if (!f || f.scalpOf === (path || null)) return;
  f.scalpOf = path || null;
  const t = path ? await getTexture(path) : null;
  if (f.scalpOf !== (path || null)) return;                // another hairstyle since
  f.scalp.value = t;
  f.scalpColor.value.w = t ? 1 : 0;
}

// THE ARMOUR'S TWO COLOURS (PL_Default; READ): colour = mix( mix( map, 2 x map x colour R, mask red ), 2 x map x colour
// G, mask green ). Each starts at the material's own S_col_R / S_col_G (extras.scol, linear); the page's pigment row
// replaces the red region's (docs/app.js applyArmourColours -- what the game sets S_col_R to for a pigment is not read).
// THE DYE MASK view (dyeShow; Raven, 2026-12-07: "gray out non-dyable regions while making dye-able regions magenta"):
// the piece in plain grey and the region the page's pigment changes -- the mask's red -- in magenta. The green region
// keeps the piece's own colour whatever the pigment (docs/adapter.js), so it is grey with the rest.
export const dyeShow = { value: 0 };
const DYE_HEAD = 'uniform sampler2D uDyeMask; uniform vec3 uDyeA; uniform vec3 uDyeB; uniform float uDyeShow;';
const DYE_MAP = [
  '#include <map_fragment>',
  '#ifdef USE_MAP',
  '{',
  '  vec3 dyeBase = diffuseColor.rgb;',
  '  vec4 dyeMask = texture2D( uDyeMask, vMapUv );',
  '  vec3 dyed = mix( dyeBase, 2.0 * dyeBase * uDyeA, dyeMask.r );',
  '  dyed = mix( dyed, 2.0 * dyeBase * uDyeB, dyeMask.g );',
  '  if ( uDyeShow > 0.5 ){',
  '    float dyeGrey = dot( dyeBase, vec3( 0.2126, 0.7152, 0.0722 ) );',
  '    dyed = mix( vec3( 0.10 + 0.25 * dyeGrey ), vec3( 1.0, 0.0, 1.0 ) * ( 0.55 + 0.45 * dyeGrey ), dyeMask.r );',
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
  mat.customProgramCacheKey = () => 'mhrise-dye-3';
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
      if (type === 'PL_NPC_eye') eyeMaterial(mat, x, jobs);
      else if (x.atlas === 4) faceMaterial(mat, x, jobs);
      else if (x.cmm && Array.isArray(x.scol)) dyeMaterial(mat, x, jobs);
      // SKIN (extras.skin = its Adjuatment_color): colour map x SKIN_K x Adjuatment_color, and x the hunter's Skin Tone
      // where the material holds Skin_U / Skin_V (tone: the page multiplies it in, docs/app.js applyChara)
      if (Array.isArray(x.skin)){
        mat.userData.skin = { adjust: x.skin, tone: Array.isArray(x.skinUV) };
        mat.color.setRGB(SKIN_K[0] * x.skin[0], SKIN_K[1] * x.skin[1], SKIN_K[2] * x.skin[2]);
      }
      // the file's own colour: the hair's (white in every file read) and the eyelashes' (black)
      if ((type === 'PL_Hair' || type === 'Eyelash') && Array.isArray(x.color)) mat.color.setRGB(x.color[0], x.color[1], x.color[2]);
      mat.wireframe = !!(ctx && ctx.wire);
      if (x.albedo) jobs.push(getTexture(x.albedo).then(t => {
        // the eyelashes' map gets its own copy (the same image): the page slides it to another band of lashes
        if (type === 'Eyelash'){ t = t.clone(); t.needsUpdate = true; mat.userData.lash = { num: x.lashNum || 2 }; }
        mat.map = t; mat.needsUpdate = true;
      }));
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
      if (m.userData.lash && m.map) m.map.dispose();      // the lashes' own copy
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
