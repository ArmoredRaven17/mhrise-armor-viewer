// THIS VIEWER'S GAME, for the shared viewer base (docs/base; the plan: C:\\Coding Repos\\VIEWER-BASE-PLAN.md). Every value
// the base needs that differs between viewers lives here or in docs/adapter.js, never in a base file. A CLASSIC script,
// loaded before docs/base/ui/shell.js, so the theme and the saved view preferences apply before the first paint; the
// page's modules read the same object (window.VIEWER_GAME). Forked from the MHW Armor Viewer's game.js (2026-12-07).
//
// A BASIC FIRST VERSION (Raven, 2026-12-07: "Using the MHGU Armor Viewer as a basis, I would like an Armor Viewer"):
// the armour, the face and the hairstyles, in the hunter's own motions (2026-12-07), and the weapons
// (2026-12-08, a first version: docs/weapons.json). The Guild Card and the weapons' class rows are NOT read: their rows
// are empty or hidden (docs/app.js), never stand-ins. What is read is in Rise-Extract\CLAUDE.md.
window.VIEWER_GAME = {
  id: 'mhrise',
  // every localStorage key the base writes is this prefix + '-' + a name (this app can share an origin with the other
  // Armor Viewers and keeps its own)
  storagePrefix: 'mhrise-armor-viewer',
  panelsUntilReady: true,
  // THE THEMES: the MH apps family's palette, the hexes unchanged, named for MH Rise monsters -- the MH Rise Monster
  // Viewer's list (Rise-Monster-Viewer\docs\index.html), with its icons. The family default #1E2025 is "Forbidden"
  // with the question mark, as there.
  themes: [
    { name: "Teostra", hex: "#570B0B", icon: "em027_00" },
    { name: "Rathalos", hex: "#b51717", icon: "em002_00" },
    { name: "P. Rakna-Kadaki", hex: "#783E0F", icon: "em094_01" },
    { name: "Volvidon", hex: "#C7620E", icon: "em062_00" },
    { name: "Tigrex", hex: "#74631D", icon: "em032_00" },
    { name: "Rajang", hex: "#9C8328", icon: "em023_00" },
    { name: "Pukei-Pukei", hex: "#436713", icon: "em102_00" },
    { name: "Espinas", hex: "#67922E", icon: "em136_00" },
    { name: "A. Zinogre", hex: "#0B570F", icon: "em057_07" },
    { name: "Rathian", hex: "#39993E", icon: "em001_00" },
    { name: "Basarios", hex: "#14503d", icon: "em004_00" },
    { name: "Zinogre", hex: "#279773", icon: "em057_00" },
    { name: "Tobi-Kadachi", hex: "#0C5D68", icon: "em109_00" },
    { name: "Velkhana", hex: "#118898", icon: "em124_00" },
    { name: "A. Somnacanth", hex: "#005984", icon: "em093_01" },
    { name: "L. Nargacuga", hex: "#0080c1", icon: "em037_02" },
    { name: "Gore Magala", hex: "#0B2757", icon: "em071_00" },
    { name: "V. Mizutsune", hex: "#0b3f97", icon: "em082_02" },
    { name: "Nargacuga", hex: "#1F0B57", icon: "em037_00" },
    { name: "A. Mizutsune", hex: "#4e2fa2", icon: "em082_07" },
    { name: "A. Rathian", hex: "#62008f", icon: "em001_07" },
    { name: "Mizutsune", hex: "#8e50ab", icon: "em082_00" },
    { name: "Malzeno", hex: "#D4358C", icon: "em132_00" },
    { name: "Great Wroggi", hex: "#C8679D", icon: "em059_00" },
    { name: "B.O. Bishaten", hex: "#5a411f", icon: "em090_01" },
    { name: "Diablos", hex: "#997c54", icon: "em007_00" },
    { name: "Barroth", hex: "#835A32", icon: "em044_00" },
    { name: "Kulu-Ya-Ku", hex: "#B17A47", icon: "em107_00" },
    { name: "K. Daora", hex: "#505358", icon: "em024_00" },
    { name: "S. Rathalos", hex: "#7C879B", icon: "em002_02" },
    { name: "Forbidden", hex: "#1E2025", icon: "question" },
  ],
  themeDefault: '#1E2025',             // Forbidden
  // assets/MonsterIcons/MHR-<em id>_Icon.webp, the MH Rise Monster Viewer's icons
  themeIcon: function (name) {
    return name === 'question' || !name ? 'assets/MonsterIcons/question_Icon.webp' : 'assets/MonsterIcons/MHR-' + name + '_Icon.webp';
  },
  themeIconFallback: 'assets/MonsterIcons/question_Icon.webp',
  paneTabs: [],
  // the joints the camera's aim takes: the place of the bones Head_00 and Spine_01 in armor.json `bones` (the build
  // keeps the hunter's core bones first, scripts/build_viewer.py CORE_BONES, so these never move)
  aimJoints: { head: 6, chest: 4 },
  aimHeadLift: 0.08,                   // the viewer's own lift, not measured
  aimRefreshSkinBounds: true,
  setFileName: 'mhrise-armor-set.json',
  setFileLabel: 'MH Rise armor set',
  // THE HUNTER'S COLOUR ROWS (base/ui/colour-rows.js), in the character creator's words (READ: Message/Other_Msg/
  // CharaMake_Menu.msg CharMakeMsg_Me_040 "Hair Color", _053_R / _053_L "Pupil Color (Right)" / "(Left)"). No named
  // colours: the game names none. A row's Default is the character creator's first preset (armor.json defaults,
  // presets: its Hair Color; its Pupil Color is the face material's own Eye_Color; its Eyelash Color, black, is the
  // lash material's own). Skin Tone is the page's own row (docs/app.js). Brow Color and Facial Hair Color wait for what
  // they colour.
  colourNames: [],
  colourParts: [['hairColor', 'hair', { names: [] }], ['eyeColorR', 'eyeR', { names: [] }], ['eyeColorL', 'eyeL', { names: [] }],
                ['lashColor', 'lash', { names: [] }], ['browColor', 'brow', { names: [] }], ['facialColor', 'facial', { names: [] }],
                ['mk1Color', 'mk1', { names: [] }], ['mk2Color', 'mk2', { names: [] }], ['mk3Color', 'mk3', { names: [] }]],
  colourPartsPalico: [],
  colourRows: { hair: { default: true }, eyeR: { default: true }, eyeL: { default: true }, lash: { default: true },
                brow: { default: true }, facial: { default: true }, mk1: { default: true }, mk2: { default: true }, mk3: { default: true } },
  clothingNone: false,
  colourChannel: null,
  // the Weapon panel's rows beyond Class / Weapon / Carry / Stance (the shared base's): none is read yet
  weaponRows: [],
  // THE HUNTER PANEL'S ROWS THE BASE BUILDS, in GU's order where MH Rise has the row. Hairstyle, Hair Color and Pupil
  // Color are the character creator's own words (above). WHERE EACH ROW SITS is hunterTabs, below: app.js moves it.
  hunterRows: [
    { kind: 'select', input: 'genderSel', label: 'Gender', options: [['f', 'Female'], ['m', 'Male']] },
    { kind: 'select', input: 'hairStyle', label: 'Hairstyle', title: "The game's 62 hairstyle models, in file order (both body types wear all of them)" },
    { kind: 'colour', input: 'hairColor', label: 'Hair Color', title: "The character creator's Hair Color" },
    // no row for the head or the hair under a helm: the worn helm's own file drives both (app.js hairRule, refresh)
    { kind: 'colour', input: 'eyeColorR', label: 'Pupil Color (Right)', title: "The character creator's Pupil Color (Right)" },
    { kind: 'colour', input: 'eyeColorL', label: 'Pupil Color (Left)', title: "The character creator's Pupil Color (Left)" },
    // READ: the creator's rows (CharMakeMsg_Me_054 / _055) and its three lengths (Me_190-192); which band of the lash
    // map each length draws is INFERRED (scripts/build_viewer.py read_face)
    { kind: 'select', input: 'lashLen', label: 'Eyelash Length', options: [['1', 'Short'], ['2', 'Normal'], ['3', 'Long']],
      title: "The character creator's Eyelash Length" },
    { kind: 'colour', input: 'lashColor', label: 'Eyelash Color', title: "The character creator's Eyelash Color" },
    // THE EYEBROWS, FACIAL HAIR AND MAKEUP COLORS (2026-12-08): the creator's rows (CharMakeMsg_Me_041 / _042 / _068 /
    // _069 / _075). Where the game's shader draws each is READ; which design a number picks is INFERRED
    // (scripts/build_viewer.py read_face). The lists are filled by app.js (armor.json face); a colour's Default is the
    // loaded Character Type / Face Type's own. app.js moves each Makeup's Color row under that Makeup's Type.
    { kind: 'select', input: 'browShape', label: 'Brow Shape', title: "The character creator's Brow Shape: the designs of the game's eyebrow map" },
    { kind: 'colour', input: 'browColor', label: 'Brow Color', title: "The character creator's Brow Color (Default: the loaded Face Type's own)" },
    { kind: 'select', input: 'facialShape', label: 'Facial Hair Shape', title: "The character creator's Facial Hair Shape: the designs of the game's beard map" },
    { kind: 'colour', input: 'facialColor', label: 'Facial Hair Color', title: "The character creator's Facial Hair Color (Default: the loaded Face Type's own)" },
    { kind: 'colour', input: 'mk1Color', label: 'Makeup 1 Color', title: "Makeup 1's Color (Default: the loaded Face Type's own)" },
    { kind: 'colour', input: 'mk2Color', label: 'Makeup 2 Color', title: "Makeup 2's Color (Default: the loaded Face Type's own)" },
    { kind: 'colour', input: 'mk3Color', label: 'Makeup 3 Color', title: "Makeup 3's Color (Default: the loaded Face Type's own)" },
    { kind: 'select', input: 'pose', label: 'Pose', options: [['', 'Bind Pose']],
      title: "The hunter's own motions from the game: the hub's motion lists, the equipment preview, the save select and the character creator" },
  ],
  // THE HUNTER PANEL'S TABS (Raven, 2026-12-08: "a tabbed panel. This is to break up the Hunter panel and allow us to
  // integrate face panel content"; docs/app.js buildHunterTabs; this app's own, the base knows nothing of it). The tabs
  // are THE CHARACTER CREATOR'S OWN MENU, in its order and words (READ: Message/Other_Msg/CharaMake_Menu.msg
  // CharMakeMsg_Me_009 "Basic Settings", then the eleven of Me_016 - Me_026, "Face Shape" to "Makeup 3"), and a tab's
  // rows are in that menu's order too (Me_027 - Me_087). A row is a hunterRows input's id (the base's row, moved), or
  // '@' + one of app.js's own blocks: types (Character Type, Face Type), sliders <the sliders' group>, skin, makeup <0-2>,
  // revert. Pose is not the creator's: it sits with the first tab. A sliders block with none drawn yet is empty (the
  // Eyebrows, Eyes and most Mouth sliders move bones: not drawn), and a tab with nothing in it is not shown.
  hunterTabs: [
    { label: 'Basic Settings', rows: ['genderSel', '@types', 'pose', '@revert'] },
    { label: 'Face Shape', rows: ['@sliders Face Shape'] },
    { label: 'Skin', rows: ['@skin'] },
    { label: 'Hairstyle', rows: ['hairStyle', 'hairColor'] },
    { label: 'Eyebrows', rows: ['browShape', 'browColor', '@sliders Eyebrows'] },
    { label: 'Eyes', rows: ['@sliders Eyes', 'eyeColorR', 'eyeColorL', 'lashLen', 'lashColor'] },
    { label: 'Nose', rows: ['@sliders Nose'] },
    { label: 'Mouth', rows: ['@sliders Mouth'] },
    { label: 'Facial Hair', rows: ['facialShape', 'facialColor'] },
    { label: 'Makeup 1', rows: ['@makeup 0'] },
    { label: 'Makeup 2', rows: ['@makeup 1'] },
    { label: 'Makeup 3', rows: ['@makeup 2'] },
  ],
  hunterNewTitle: "A new hunter: no armor, its body type's first hairstyle and first Character Type, the character creator's first preset's colors, the equipment preview's pose",
  // GUILD INFO: MH Rise's Guild Card is not read -- no Hunter Rank bands, so no name plate (the base's rule) and no titles
  guildInfo: { hrBands: null, titles: null, icons: null, iconCells: {}, font: "'Segoe UI', system-ui, sans-serif" },
  // the armour's own slot words (READ: data/Define/Player/Armor/<Head|Chest|Arm|Waist|Leg>)
  pigmentSlotLabels: { helm: 'Head', body: 'Chest', arm: 'Arm', wst: 'Waist', leg: 'Leg' },
  pigmentCloth: false,
  pigmentPalico: false,
  pigmentBoard: null,
  pigmentRainbow: null,
  pigmentDeviants: false,
};
