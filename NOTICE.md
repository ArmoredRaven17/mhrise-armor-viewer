# Notices and attribution

## Game content

Monster Hunter Rise, Monster Hunter Rise: Sunbreak, and all of their models, textures, animations and data are
© CAPCOM CO., LTD. All rights reserved.

This is an unofficial, non-commercial fan project. It is not affiliated with, endorsed by, or supported by Capcom.
All game assets were extracted from a personally owned copy of the game (the PC release) and are shown for reference
only. The MIT license in [LICENSE](LICENSE) covers this project's own code, not the game's content.

## Where the data comes from

The extraction and conversion tools (`Rise-Extract\tools`: the KPKA pak reader and its path crawler; the MESH, MDF2,
TEX, MSG and RSZ user data readers) are this project's own code, written from the public format notes of ree-pak-rs,
REE.PAK.Tool, RE-Mesh-Editor, the RE_MESH Noesis plugin, REMSG_Converter and mhrice, and checked against the game's
own files. The armor's names, rarities and models come from the game's own tables and text
(`data/Define/Player/Armor`); nothing is taken from a wiki or a community data set. None of the game's files or
program code are in this repository.

## Tools used to build this

- **three.js** — rendering, `GLTFLoader`, `OrbitControls`, `SkeletonUtils`. https://threejs.org
- **Pillow**, **NumPy** — texture conversion and model processing.

## Assets

The theme icons are the game's own Hunter's Notes monster icons (the MH Rise Monster Viewer's); the "?" icon
(Forbidden theme) is MH World's. The font and the UI textures are shared with the sibling MHGU, MH3U, MH4U and MHFU fan apps.

## Code

The viewer is built on the shared viewer base of the **MHGU Armor Viewer** (`docs/base/`, pulled from that project and
not edited here), with the page forked from the **MHW Armor Viewer**; all by the same author.

## AI Use

Anthropic's [Claude Code](https://claude.com/claude-code) was used for decoding the game files, extracting assets,
code generation and code assistance. However, this app was manually reviewed, tested, validated and revised by me.
