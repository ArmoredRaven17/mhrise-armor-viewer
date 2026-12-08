// THIS VIEWER'S GAME, for the shared viewer base (docs/base; the plan: C:\\Coding Repos\\VIEWER-BASE-PLAN.md). Every value
// the base needs that differs between viewers lives here or in docs/adapter.js, never in a base file. A CLASSIC script,
// loaded before docs/base/ui/shell.js, so the theme and the saved view preferences apply before the first paint; the
// page's modules read the same object (window.VIEWER_GAME). Forked from the MHW Armor Viewer's game.js (2026-12-07).
//
// A BASIC FIRST VERSION (Raven, 2026-12-07: "Using the MHGU Armor Viewer as a basis, I would like an Armor Viewer"):
// the armour, the face and the hairstyles in the bind pose. MH Rise's motions, weapons, Guild Card and character
// creator presets are NOT read: their rows are empty or hidden (docs/app.js), never stand-ins. What is read is in
// Rise-Extract\CLAUDE.md.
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
  // colours: the game names none. A row's Default is the material file's own colour (the hair's Hair_Color, white; the
  // eyes' Eye_Color): the creator's presets are not read. Skin Tone, Brow Color, Eyelash Color, Facial Hair Color wait
  // for what they colour.
  colourNames: [],
  colourParts: [['hairColor', 'hair', { names: [] }], ['eyeColorR', 'eyeR', { names: [] }], ['eyeColorL', 'eyeL', { names: [] }]],
  colourPartsPalico: [],
  colourRows: { hair: { default: true }, eyeR: { default: true }, eyeL: { default: true } },
  clothingNone: false,
  colourChannel: null,
  weaponRows: [],
  // THE HUNTER PANEL'S ROWS, in GU's order where MH Rise has the row. Hairstyle, Hair Color and Pupil Color are the
  // character creator's own words (above).
  hunterRows: [
    { kind: 'select', input: 'genderSel', label: 'Gender', options: [['f', 'Female'], ['m', 'Male']] },
    { kind: 'select', input: 'hairStyle', label: 'Hairstyle', title: "The game's hairstyle models, in file order" },
    { kind: 'colour', input: 'hairColor', label: 'Hair Color', title: "The character creator's Hair Color" },
    // the viewer's own switch, not a game value: how each helm tucks or hides each hairstyle (the helm's own .user
    // file, one record per hairstyle) is not decoded
    { kind: 'select', input: 'hairUnder', label: 'Hair Under Helm', options: [['0', 'Hidden'], ['1', 'Shown']],
      title: "The viewer's own switch: how each helm tucks or hides the hair is not decoded yet, so the hairstyle is hidden under a helm or drawn as it is" },
    { kind: 'colour', input: 'eyeColorR', label: 'Pupil Color (Right)', title: "The character creator's Pupil Color (Right)" },
    { kind: 'colour', input: 'eyeColorL', label: 'Pupil Color (Left)', title: "The character creator's Pupil Color (Left)" },
    { kind: 'select', input: 'pose', label: 'Pose', options: [['', 'Bind Pose']], title: "The hunter's motions are not read yet" },
  ],
  hunterNewTitle: 'A new hunter: no armor, the first hairstyle, the default colors',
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
