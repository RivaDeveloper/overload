#!/usr/bin/env node
/*
 * Cyberpunk 2077 mod auditor - data scanner.
 *
 * Reads the live Vortex staging folder, the game's vortex.deployment.json,
 * the newest full Vortex state backup and the bundled Nexus metadata snapshot.
 * It never writes to Vortex or to the game folder. The only output is
 * data/catalog.json inside this app.
 *
 * Run directly:   node scanner.js
 * Or via server:  POST /api/rescan
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const APP_DIR = __dirname;
const DATA_DIR = process.env.CP2077_DATA_DIR || path.join(APP_DIR, 'data');

// Optional per-user overrides, used by the packaged desktop app. The installer
// writes nothing here; the app creates %APPDATA%\Night City Mod Audit\settings.json
// only if the user wants to point it at a different install.
let USER_SETTINGS = {};
try {
  USER_SETTINGS = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'settings.json'), 'utf8'));
} catch { /* no settings file, use defaults */ }

let GAME = process.env.CP2077_GAME || USER_SETTINGS.game ||
  'D:\\SteamLibrary\\steamapps\\common\\Cyberpunk 2077';
let STAGING = process.env.CP2077_STAGING || USER_SETTINGS.staging ||
  'D:\\Vortex Mods\\cyberpunk2077';
let VORTEX_DIR = process.env.VORTEX_DIR || USER_SETTINGS.vortex ||
  path.join(os.homedir(), 'AppData', 'Roaming', 'Vortex');
let PROFILE_ID = process.env.CP2077_PROFILE || USER_SETTINGS.profile || '';

function reloadSettings() {
  try {
    USER_SETTINGS = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'settings.json'), 'utf8'));
  } catch { USER_SETTINGS = {}; }
  GAME = process.env.CP2077_GAME || USER_SETTINGS.game || GAME;
  STAGING = process.env.CP2077_STAGING || USER_SETTINGS.staging || STAGING;
  VORTEX_DIR = process.env.VORTEX_DIR || USER_SETTINGS.vortex || VORTEX_DIR;
  PROFILE_ID = process.env.CP2077_PROFILE || USER_SETTINGS.profile || PROFILE_ID;
}

const CATALOG_PATH = process.env.CP2077_CATALOG || path.join(DATA_DIR, 'catalog.json');
const NEXUS_META_PATH = process.env.CP2077_NEXUS_META ||
  path.join(APP_DIR, 'data', 'nexus-meta.json');

const CATEGORY_NAMES = {
  1: 'Mods',
  2: 'Miscellaneous',
  3: 'Armour and Clothing',
  4: 'Audio',
  5: 'Characters',
  6: 'Crafting',
  7: 'Gameplay',
  8: 'User Interface',
  9: 'Utilities',
  10: 'Visuals and Graphics',
  11: 'Weapons',
  12: 'Modders Resources',
  13: 'Appearance',
  14: 'Vehicles',
  15: 'Animations',
  16: 'Locations',
  17: 'Scripts',
  18: 'Add-On Apartment',
  19: 'AI Voices',
  20: 'Adverts',
  21: 'Apartment',
  22: 'Appearance Change Unlocker Preset',
  23: 'Atelier Shop',
  24: 'Props and Decorations',
  25: 'Appearance Menu Mod Preset',
  26: 'Audio Replacer',
};

const FEATURES = [
  {
    id: 'police',
    label: 'NCPD wanted system & vehicle combat',
    version: '2.0',
    url: 'https://www.videogameschronicle.com/news/cyberpunk-2077s-big-version-2-0-update-is-out-gets-full-patch-notes/',
    match: /wanted|ncpd|max.?tac|police (system|fix|chase|behavio)|crime|gangs allowed/i,
    note: '2.0 replaced the old police system. Cosmetic wanted-star themes and balance tweaks still add value; mods that reimplement the old system do not.',
  },
  {
    id: 'crystalcoat',
    label: 'CrystalCoat & TWINTONE',
    version: '2.2 / 2.3',
    url: 'https://www.cyberpunk.net/en/news/51028/update-2-2-is-live',
    match: /crystalcoat|twintone|vehicle custom|car custom|vehicle paint|car paint/i,
    note: '2.2 expanded CrystalCoat and added TWINTONE; 2.3 added partner brands and motorcycles. Mods can still persist per-vehicle looks or cover unsupported models.',
  },
  {
    id: 'autodrive',
    label: 'AutoDrive & Delamain cabs',
    version: '2.3',
    url: 'https://www.cyberpunk.net/en/news/51674/update-2-3-patch-notes',
    match: /autodrive|auto[ -]?drive|delamain/i,
    note: '2.3 added official AutoDrive. Enhancement mods (seat switching, AI modes, restrictions) remain useful; a replacement auto-drive implementation would be redundant.',
  },
  {
    id: 'photomode',
    label: 'Photo Mode overhaul',
    version: '2.2 / 2.3 / 2.5',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /photo ?mode|photomode/i,
    note: 'Vanilla gained camera options, NPC/outfit controls, card frames and new poses. Pose packs, extra NPCs, camera unlocks and UI tweaks are content, not duplicates.',
  },
  {
    id: 'hair',
    label: 'Official NPC hairstyles',
    version: '2.5',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /hair|hairstyle/i,
    note: '2.5 added some NPC hairstyles to the character creator. Custom CCXL hair packs still add hairstyles CDPR did not include.',
  },
  {
    id: 'appearance',
    label: 'Character customization',
    version: '2.5',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /appearance change|character creator|char creator|preset|appearance menu/i,
    note: '2.5 added arm-cyberware skins and NPC hairstyles, but appearance unlockers, presets and AMM still provide options vanilla does not.',
  },
  {
    id: 'stash',
    label: 'Stash item filters',
    version: '2.5',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /stash filter/i,
    note: '2.5 added item filters to apartment and vehicle stashes. This is the one area where a direct functionality replacement exists.',
  },
  {
    id: 'saves',
    label: 'Saves grouped by playthrough',
    version: '2.5',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /filter saves|named saves|save (menu|editor|manager|organizer)|load game/i,
    note: '2.5 groups saves by playthrough. Save mods that add naming, lifepath/type filters or tracked-quest search still do more.',
  },
  {
    id: 'cyberware',
    label: 'Glamdoc arm-cyberware skins',
    version: '2.5',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /cyberware|mantis|gorilla|monowire|projectile/i,
    note: '2.5 added cosmetic skins for arm cyberware. Gameplay cyberware mods, capacity tweaks and new implants are unaffected.',
  },
  {
    id: 'dualwield',
    label: 'Dual-wielding Power pistols/revolvers',
    version: '2.5',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /dual.?wield|akimbo/i,
    note: '2.5 added the Double Trouble perk. A mod that only enabled dual-wielding is now redundant; animation/pose mods are not.',
  },
  {
    id: 'metro',
    label: 'NCART metro',
    version: '2.1+',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /metro|ncart|subway|train/i,
    note: 'The metro is official. Interior/timing tweaks and motion bug fixes are still useful.',
  },
  {
    id: 'radio',
    label: 'New radio station & Radioport',
    version: '2.5',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /radio|walkman/i,
    note: '2.5 added a station; custom radio stations, volume control and host fixes are additive.',
  },
  {
    id: 'fov',
    label: 'FOV slider (consoles)',
    version: '2.5',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /\bfov\b|field of view/i,
    note: 'The 2.5 FOV slider is console-only. PC camera/FOV tweaks remain relevant.',
  },
  {
    id: 'tarot',
    label: 'Minor Arcana tarot cards',
    version: '2.5',
    url: 'https://www.cyberpunk.net/en/news/52120',
    match: /tarot/i,
    note: '2.5 added 12 cards and split the tarot menu. A collection tracker may still help.',
  },
];

// Hand-reviewed conclusions. Everything not listed here is either unaffected
// or only "related" to an official feature (see FEATURES above).
const CURATED = {
  5298: {
    tier: 'obsolete',
    reason: 'The author states that patch 2.5 added the same stash-filter functionality, so the mod is no longer needed.',
    action: 'Disable in Vortex. Keep the staging copy for one play session, confirm the vanilla stash filters work, then remove it.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/5298',
    confidence: 'high',
  },
  19243: {
    tier: 'review',
    reason: 'Overlaps CrystalCoat/TWINTONE (2.2/2.3). It persists a per-vehicle appearance and may cover models without native support, so it is not automatically redundant.',
    action: 'Keep. Test one vehicle that vanilla CrystalCoat supports and one that it does not before deciding.',
    source: 'https://www.cyberpunk.net/en/news/51028/update-2-2-is-live',
    confidence: 'medium',
  },
  3400: {
    tier: 'keep',
    reason: '2.5 groups saves by playthrough, but this mod adds lifepath/save-type filters and tracked-quest search. Version 1.7.0 was explicitly updated for 2.5.',
    action: 'Keep; enable it if you use the extra search/filter controls.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/3400',
    confidence: 'high',
  },
  23157: {
    tier: 'keep',
    reason: 'Enhances the official 2.3 AutoDrive (seat switching, AI modes, restriction toggles) rather than replacing it.',
    action: 'Keep. It is complementary to vanilla AutoDrive.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/23157',
    confidence: 'high',
  },
  4319: {
    tier: 'keep',
    reason: 'Photo Mode Unlocker extends camera limits and controls beyond the 2.3/2.5 Photo Mode overhaul.',
    action: 'Keep; update it when the game patches.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/4319',
    confidence: 'high',
  },
  16565: {
    tier: 'keep',
    reason: 'Adds ranged/melee weapon filters across equip, backpack, stash and vendor menus. Version 4.1 is explicitly compatible with 2.5 and goes beyond vanilla item filters.',
    action: 'Keep.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/16565',
    confidence: 'high',
  },
  14945: {
    tier: 'keep',
    reason: 'Changes standing/sitting timings inside the metro. The official metro does not expose those timings.',
    action: 'Keep if you use it.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/14945',
    confidence: 'high',
  },
  24914: {
    tier: 'keep',
    reason: 'Fixes NCART carriage motion glitches. This is a bug fix, not a duplicate of an official feature.',
    action: 'Keep.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/24914',
    confidence: 'high',
  },
  18837: {
    tier: 'keep',
    reason: '2.3 added 27 Photo Mode NPCs, but this mod adds more NPC appearances and expression fixes.',
    action: 'Keep unless you find a specific NPC duplicated in the menu.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/18837',
    confidence: 'medium',
  },
  24253: {
    tier: 'keep',
    reason: 'Small TweakXL Photo Mode adjustments; not replaced by the official overhaul.',
    action: 'Keep.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/24253',
    confidence: 'high',
  },
  22872: {
    tier: 'keep',
    reason: 'Removes the Photo Mode exit confirmation added in 2.3. This is a preference, not a missing feature.',
    action: 'Keep only if you prefer no confirmation.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/22872',
    confidence: 'high',
  },
  15449: {
    tier: 'keep',
    reason: 'Location-based wanted-star colour themes; the 2.0 police system did not add this cosmetic layer.',
    action: 'Keep.',
    source: 'https://www.nexusmods.com/cyberpunk2077/mods/15449',
    confidence: 'high',
  },
};

const FRAMEWORKS = [
  { key: 'CET', label: 'Cyber Engine Tweaks', modId: '107', core: true, binaries: ['bin/x64/plugins/cyber_engine_tweaks.asi'] },
  { key: 'RED4ext', label: 'RED4ext', modId: '2380', core: true, binaries: ['red4ext/RED4ext.dll'] },
  { key: 'redscript', label: 'redscript', modId: '1511', core: true, binaries: ['engine/tools/scc.exe'] },
  { key: 'ArchiveXL', label: 'ArchiveXL', modId: '4198', core: true, binaries: ['red4ext/plugins/ArchiveXL/ArchiveXL.dll'] },
  { key: 'TweakXL', label: 'TweakXL', modId: '4197', core: true, binaries: ['red4ext/plugins/TweakXL/TweakXL.dll'] },
  { key: 'Codeware', label: 'Codeware', modId: '7780', core: true, binaries: ['red4ext/plugins/Codeware/Codeware.dll'] },
  { key: 'ModSettings', label: 'Mod Settings', modId: '4885', core: false, binaries: ['red4ext/plugins/mod_settings/mod_settings.dll'] },
  { key: 'InputLoader', label: 'Input Loader', modId: '4575', core: false, binaries: ['red4ext/plugins/input_loader/input_loader.dll'] },
  { key: 'NativeSettingsUI', label: 'Native Settings UI', modId: '3518', core: false, binaries: [] },
  { key: 'AudioXL', label: 'AudioXL', modId: '33442', core: false, binaries: ['red4ext/plugins/AudioXL/AudioXL.dll'] },
  { key: 'Audioware', label: 'Audioware', modId: '12001', core: false, binaries: ['red4ext/plugins/audioware/audioware.dll'] },
  { key: 'NativeInteractions', label: 'Native Interactions Framework', modId: '21422', core: false, binaries: ['red4ext/plugins/NativeInteractions/NativeInteractions.dll'] },
  { key: 'EquipmentEX', label: 'Equipment-EX', modId: '6945', core: false, binaries: ['red4ext/plugins/EquipmentEx/EquipmentEx.dll'] },
  { key: 'VirtualAtelier', label: 'Virtual Atelier', modId: '2987', core: false, binaries: ['red4ext/plugins/VirtualAtelier/VirtualAtelier.dll'] },
  { key: 'RedData', label: 'RedData', modId: '14139', core: false, binaries: ['red4ext/plugins/RedData/RedData.dll'] },
  { key: 'RedFileSystem', label: 'RedFileSystem', modId: '13378', core: false, binaries: ['red4ext/plugins/RedFileSystem/RedFileSystem.dll'] },
  { key: 'CyberwareEX', label: 'Cyberware-EX', modId: '9429', core: false, binaries: ['red4ext/plugins/CyberwareEx/CyberwareEx.dll'] },
  { key: 'AMM', label: 'Appearance Menu Mod', modId: '790', core: false, binaries: [] },
  { key: 'ARP', label: 'Appearance Runtime Plugin', modId: '35126', core: false, binaries: [] },
];

// Minimum framework versions per game patch.
function requiredForGame(gameVersion) {
  const v = String(gameVersion || '');
  if (v.startsWith('2.51')) {
    return {
      '2380': '1.32.0', // RED4ext
      '107': '1.39.0', // Cyber Engine Tweaks (latest 1.39.2)
      '4198': '1.29.0', // ArchiveXL
      '4197': '1.13.0', // TweakXL
      '7780': '1.22.0', // Codeware
      '1511': '0.5.32', // redscript
    };
  }
  if (v.startsWith('2.5')) {
    return {
      '2380': '1.31.1',
      '107': '1.38.1',
      '4198': '1.28.13',
      '4197': '1.12.2',
      '7780': '1.21.6',
      '1511': '0.5.32',
    };
  }
  return {};
}

function detectGameVersion(gamePath) {
  if (USER_SETTINGS.gameVersion) return String(USER_SETTINGS.gameVersion);
  try {
    const exe = path.join(gamePath, 'bin', 'x64', 'Cyberpunk2077.exe');
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command',
      `(Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo.ProductVersion`],
      { timeout: 8000, windowsHide: true, encoding: 'utf8' });
    const v = String(out || '').trim();
    return v || 'unknown';
  } catch { return 'unknown'; }
}
function compareVersion(a, b) {
  const pa = String(a || '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function log(...args) {
  console.log('[scan]', ...args);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    if (fallback !== undefined) return fallback;
    throw err;
  }
}

function exists(file) {
  try { fs.accessSync(file); return true; } catch { return false; }
}

function cleanText(value, max = 1400) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#92;/g, '\\')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function timestampMs(t) {
  if (!t) return 0;
  const s = String(t).trim();
  if (/^\d{10}$/.test(s)) return Number(s) * 1000;
  const iso = s.replace(/T(\d{2})-(\d{2})(Z|[+-]\d{2}:?\d{2})?$/, 'T$1:$2$3');
  const d = Date.parse(iso.includes('T') && !/(Z|[+-]\d{2}:\d{2})$/.test(iso) ? `${iso}Z` : iso);
  return Number.isNaN(d) ? 0 : d;
}

function parseName(name) {
  let m = name.match(/^(.*?)\s(\d{3,6})\s([^\s]+)\s(\d{4}-\d{2}-\d{2}T[^\s]+)\s(\S+)$/);
  if (m) return { name: m[1].trim(), modId: m[2], version: m[3], timestamp: m[4] };
  m = name.match(/^(.*?)-(\d{3,6})-([0-9A-Za-z][0-9A-Za-z.\-]*)-(\d{10})$/);
  if (m) return { name: m[1].trim(), modId: m[2], version: m[3].replace(/-/g, '.'), timestamp: m[4] };
  m = name.match(/^(.*?)-(\d{3,6})-([0-9]+(?:\.[0-9]+)*)$/);
  if (m) return { name: m[1].trim(), modId: m[2], version: m[3], timestamp: '' };
  m = name.match(/^(.*?)\s(\d{3,6})\s([0-9][0-9A-Za-z.\-]*)$/);
  if (m) return { name: m[1].trim(), modId: m[2], version: m[3], timestamp: '' };
  return { name, modId: '', version: '', timestamp: '' };
}

function walkFiles(root, options = {}) {
  const out = [];
  const stack = [['', root]];
  while (stack.length) {
    const [rel, dir] = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        stack.push([childRel, path.join(dir, entry.name)]);
      } else if (entry.isFile()) {
        if (options.skipMarker && entry.name === '__folder_managed_by_vortex') continue;
        out.push(childRel);
      }
    }
  }
  return out;
}

function categoryName(raw) {
  const id = String(raw || '').split(',')[0].trim();
  return CATEGORY_NAMES[id] || (id ? `Category ${id}` : 'Uncategorised');
}

function featureForName(name) {
  return FEATURES.find((f) => f.match.test(name));
}

function daysBetween(a, b) {
  return Math.round((a - b) / 86400000 * 10) / 10;
}

function scan() {
  reloadSettings();
  const GAME_VERSION = detectGameVersion(GAME);
  const FW_REQ = requiredForGame(GAME_VERSION);
  if (!exists(STAGING)) throw new Error(`Staging folder not found: ${STAGING}`);
  if (!exists(GAME)) throw new Error(`Game folder not found: ${GAME}`);

  log('reading Nexus metadata snapshot');
  const metaMap = {
    ...readJson(NEXUS_META_PATH, {}),
    // Per-user cache fetched on demand by the update scanner (any mod, not
    // just the bundled snapshot's collection).
    ...readJson(path.join(DATA_DIR, 'nexus-meta-user.json'), {}),
  };

  log('reading Vortex deployment');
  const deploymentPath = path.join(GAME, 'vortex.deployment.json');
  const deployment = readJson(deploymentPath, { files: [] });
  const depSources = new Map();
  const depWin = new Map();
  for (const entry of deployment.files || []) {
    const rel = String(entry.relPath || '').replace(/\//g, '\\').toLowerCase();
    if (!rel) continue;
    depWin.set(rel, entry.source);
    if (!depSources.has(entry.source)) depSources.set(entry.source, []);
    depSources.get(entry.source).push(rel);
  }

  log('reading Vortex backup state');
  const backupPath = path.join(VORTEX_DIR, 'temp', 'state_backups_full', 'hourly.json');
  let backup = null;
  let modState = {};
  let backupLoadOrder = [];
  let backupDate = null;
  if (exists(backupPath)) {
    try {
      backup = readJson(backupPath);
      backupDate = fs.statSync(backupPath).mtime;
      const persistent = backup.persistent || {};
      if (!PROFILE_ID) {
        // Auto-pick the Cyberpunk 2077 profile (most recently active).
        const profiles = persistent.profiles || {};
        let best = null;
        for (const [pid, prof] of Object.entries(profiles)) {
          if (prof && prof.gameId === 'cyberpunk2077' && (!best || (prof.lastActivated || 0) > (best.lastActivated || 0))) {
            best = { id: pid, lastActivated: prof.lastActivated || 0 };
          }
        }
        if (best) PROFILE_ID = best.id;
      }
      modState = (((persistent.profiles || {})[PROFILE_ID] || {}).modState) || {};
      backupLoadOrder = ((persistent.loadOrder || {})[PROFILE_ID]) || [];
    } catch (err) {
      log('WARNING: could not parse backup:', err.message);
    }
  }

  const backupByKey = new Map();
  const backupByModId = new Map();
  for (const [folder, state] of Object.entries(modState)) {
    const p = parseName(folder);
    if (p.modId) {
      backupByKey.set(`${p.modId}|${p.name.toLowerCase()}`, state);
      if (!backupByModId.has(p.modId)) backupByModId.set(p.modId, state);
    }
  }

  log('indexing game files');
  // Walk the whole game folder, not just the usual mod roots: some clothing
  // packs deploy into custom top-level folders such as "Peachu Nemie BodySuit".
  const actual = new Set();
  for (const rel of walkFiles(GAME, { skipMarker: true })) {
    actual.add(rel.toLowerCase());
  }

  log('scanning staging folders');
  const folders = fs.readdirSync(STAGING, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b));

  const mods = [];
  const stagedIndex = new Map();
  const tweakFiles = [];

  for (const folder of folders) {
    const full = path.join(STAGING, folder);
    const parsed = parseName(folder);
    const meta = (parsed.modId && metaMap[parsed.modId]) || {};
    const files = walkFiles(full, { skipMarker: true });
    const kinds = {};
    const archives = [];
    const plugins = [];
    let size = 0;
    const readmes = [];

    for (const rel of files) {
      const base = path.basename(rel);
      const ext = (path.extname(base) || '(none)').toLowerCase();
      kinds[ext] = (kinds[ext] || 0) + 1;
      if (ext === '.archive') archives.push(base);
      if ((ext === '.yaml' || ext === '.yml') && /(^|\/)r6\/tweaks\//.test(rel.replace(/\\/g, '/').toLowerCase())) {
        tweakFiles.push({ folder, rel: rel.replace(/\\/g, '/') });
      }
      if (ext === '.asi' || ext === '.dll') plugins.push(path.basename(base, ext));
      if (/^(readme|read me|changelog)/i.test(base) || base.toLowerCase() === 'description.txt') {
        try {
          const txt = cleanText(fs.readFileSync(path.join(full, rel), 'utf8'), 1200);
          if (txt) readmes.push(txt);
        } catch { /* binary or unreadable */ }
      }
      try { size += fs.statSync(path.join(full, rel)).size; } catch { /* ignore */ }
    }

    const rels = files.map((rel) => rel.toLowerCase());
    const depFiles = depSources.get(folder) || [];
    const presentFiles = rels.reduce((n, rel) => n + (actual.has(rel) ? 1 : 0), 0);

    let state = modState[folder];
    if (!state && parsed.modId) state = backupByKey.get(`${parsed.modId}|${parsed.name.toLowerCase()}`);
    if (!state && parsed.modId) state = backupByModId.get(parsed.modId);
    const inBackup = Boolean(state);
    const backupEnabled = Boolean(state && state.enabled);

    const hasDeploymentData = (deployment.files || []).length > 0;
    const active = hasDeploymentData ? (depFiles.length > 0 || presentFiles > 0) : files.length > 0;
    const name = (meta.logicalFileName && String(meta.logicalFileName).trim()) || parsed.name;
    const framework = FRAMEWORKS.find((f) => f.modId === parsed.modId) || null;

    const tags = [];
    const arg = `${name} ${cleanText(meta.description, 200)}`;
    for (const feature of FEATURES) {
      if (feature.match.test(arg)) tags.push(feature);
    }

    let tier = 'none';
    let audit = null;
    const curated = CURATED[Number(parsed.modId)] || CURATED[parsed.modId];
    if (framework) {
      tier = 'framework';
      audit = {
        tier,
        reason: 'Framework / dependency. Removing it breaks every mod that requires it.',
        action: 'Keep and update. See the Health tab for deployment status.',
        source: '',
        confidence: 'high',
      };
    } else if (curated) {
      tier = curated.tier;
      audit = { ...curated, feature: tags[0] ? tags[0].id : '' };
    } else if (tags.length) {
      tier = 'keep';
      const f = tags[0];
      audit = {
        tier,
        reason: `Related to an official ${f.version} feature (${f.label}). ${f.note}`,
        action: 'Keep. Official support adds a related feature but does not replace this mod.',
        source: f.url,
        feature: f.id,
        confidence: 'medium',
      };
    }

    mods.push({
      folder,
      name,
      parsedName: parsed.name,
      modId: parsed.modId,
      version: parsed.version,
      timestamp: parsed.timestamp,
      installedTs: timestampMs(parsed.timestamp),
      installedDate: timestampMs(parsed.timestamp) ? new Date(timestampMs(parsed.timestamp)).toISOString() : '',
      active,
      deployedFiles: depFiles.length,
      presentFiles,
      backupEnabled,
      inBackup,
      stagedFiles: files.length,
      size,
      kinds,
      category: categoryName(meta.category),
      categoryId: String(meta.category || '').split(',')[0],
      author: cleanText(meta.author, 120),
      homepage: meta.homepage || (parsed.modId ? `https://www.nexusmods.com/cyberpunk2077/mods/${parsed.modId}` : ''),
      description: cleanText(meta.description, 1400),
      fileVersion: cleanText(meta.fileVersion, 40),
      fileId: meta.fileId || '',
      readme: readmes.join(' ').slice(0, 900),
      isRedmod: rels.some((rel) => rel.startsWith('mods/') && rel.endsWith('/info.json')),
      hasArchive: archives.length > 0,
      archives: archives.slice(0, 20),
      hasReds: Boolean(kinds['.reds']),
      hasLua: Boolean(kinds['.lua']),
      hasRed4ext: rels.some((rel) => rel.startsWith('red4ext/')),
      hasCET: rels.some((rel) => rel.includes('cyber_engine_tweaks')),
      hasBin: rels.some((rel) => rel.startsWith('bin/')),
      hasV2077: rels.some((rel) => rel.startsWith('v2077/')),
      plugins: plugins.slice(0, 20),
      tags: tags.map((f) => f.id),
      tier,
      audit,
      framework: framework ? framework.key : '',
      stale: active && depFiles.length > 0 && presentFiles === 0,
      emptyStaging: files.length === 0,
    });

    for (const rel of rels) {
      if (!stagedIndex.has(rel)) stagedIndex.set(rel, []);
      stagedIndex.get(rel).push(folder);
    }
  }

  log('computing direct file collisions');
  const collisions = [];
  for (const [rel, sources] of stagedIndex.entries()) {
    if (sources.length < 2) continue;
    const winFolder = depWin.get(rel.replace(/\//g, '\\')) || '';
    const winnerMod = mods.find((m) => m.folder === winFolder) || null;
    const activeSources = sources.filter((folder) => {
      const m = mods.find((x) => x.folder === folder);
      return m && m.active;
    }).length;
    collisions.push({
      rel: rel.replace(/\//g, '\\'),
      mods: sources,
      winner: winFolder,
      winnerName: winnerMod ? winnerMod.name : '',
      winnerActive: Boolean(winnerMod && winnerMod.active),
      activeSources,
      deployed: Boolean(winFolder),
      dormant: !winFolder && activeSources === 0,
      losers: sources.filter((s) => s !== winFolder),
    });
  }
  collisions.sort((a, b) => b.mods.length - a.mods.length || a.rel.localeCompare(b.rel));

  log('computing unmanaged game files');
  // Vanilla game files are not in the Vortex deployment manifest either, so
  // unmanaged files are classified: only "other" and mod roots are actionable.
  const classifyUnmanaged = (rel) => {
    const lower = rel.toLowerCase();
    if (lower.startsWith('archive/pc/content/') || lower.startsWith('archive/pc/ep1/')) return 'vanilla-archive';
    if (lower.startsWith('archive/pc/mod/') || lower.startsWith('archive/pc/patch/')) return 'mod-archive';
    if (lower.startsWith('r6/cache/modded/')) return 'mod-generated';
    if (lower.startsWith('r6/logs/')) return 'framework-log';
    if (lower.startsWith('r6/config/') || lower.startsWith('r6/cache/') || lower.startsWith('r6/publishing/')) return 'game-runtime';
    if (/^bin\/x64\/(crashreporter|d3d12|d3d12on7|licenses)\//.test(lower)) return 'game-runtime';
    if (/^bin\/x64\/(dxgi\.dll|optiscaler\.ini|fakenvapi\.(dll|ini|log)|dlssg_to_fsr3_amd_is_better\.dll)$/.test(lower)) return 'manual-install';
    if (lower.startsWith('bin/x64/plugins/cyber_engine_tweaks/')) {
      const parts = lower.split('/');
      if (parts[4] === 'mods' && parts.length > 5) {
        if (/\.log$/.test(lower)) return 'framework-log';
        if (/\.(sqlite3|db)$/.test(lower)) return 'cet-runtime';
        if (lower.includes('/user/') || lower.includes('/sessions/') || /\/mod_user_settings\.json$/.test(lower)) return 'cet-runtime';
        return 'cet-leftover';
      }
      return /\.log$/.test(lower) ? 'framework-log' : 'framework-config';
    }
    if (lower.startsWith('bin/x64/plugins/')) return 'plugin';
    if (lower.startsWith('bin/x64/reshade')) return 'reshade';
    if (/^bin\/x64\/[^/]+$/.test(lower)) return 'game-runtime';
    if (lower.startsWith('red4ext/plugins/')) return /\.log$/.test(lower) ? 'framework-log' : 'framework-file';
    if (lower.startsWith('red4ext/')) return 'framework-file';
    if (lower.startsWith('mods/')) return 'redmod';
    return 'other';
  };

  const orphanGroups = new Map();
  const classTally = new Map();
  const quarantineFiles = [];
  let orphanFiles = 0;
  for (const rel of actual) {
    if (depWin.has(rel.replace(/\//g, '\\'))) continue;
    const parts = rel.split('/');
    if (!['archive', 'bin', 'r6', 'red4ext', 'mods'].includes(parts[0])) continue;
    if (parts[parts.length - 1] === '__folder_managed_by_vortex') continue;
    orphanFiles += 1;
    const cls = classifyUnmanaged(rel);
    const tally = classTally.get(cls) || { key: cls, files: 0, groups: new Set() };
    tally.files += 1;
    let key;
    if (parts[0] === 'archive') key = parts.slice(0, 4).join('/');
    else if (parts[0] === 'mods') key = parts.slice(0, 2).join('/');
    else if (parts[0] === 'bin' && parts[2] === 'plugins' && parts[3] === 'cyber_engine_tweaks' && parts[4] === 'mods' && parts.length > 5) {
      key = parts.slice(0, 6).join('/');
    } else if (parts[0] === 'bin' && parts[2] === 'plugins') key = parts.slice(0, 4).join('/');
    else if (parts[0] === 'red4ext' && parts[1] === 'plugins') key = parts.slice(0, 3).join('/');
    else key = parts.slice(0, 3).join('/');
    tally.groups.add(key);
    classTally.set(cls, tally);
    if (!orphanGroups.has(key)) {
      orphanGroups.set(key, { key, count: 0, sample: [], kind: parts[0], classes: new Set() });
    }
    const group = orphanGroups.get(key);
    group.count += 1;
    group.classes.add(cls);
    if (group.sample.length < 6) group.sample.push(parts.slice(-3).join('/'));
    if (cls === 'cet-leftover') quarantineFiles.push(rel);
  }
  const orphanList = [...orphanGroups.values()]
    .map((g) => ({ ...g, cls: g.classes.size === 1 ? [...g.classes][0] : 'mixed', classes: [...g.classes] }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  const byClass = [...classTally.values()]
    .map((c) => ({ key: c.key, files: c.files, groups: c.groups.size }))
    .sort((a, b) => b.files - a.files);
  const actionable = byClass
    .filter((c) => !['vanilla-archive', 'game-runtime', 'cet-runtime', 'framework-log', 'mod-generated'].includes(c.key))
    .reduce((n, c) => n + c.files, 0);
  const orphanSummary = {
    totalFiles: orphanFiles,
    totalGroups: orphanList.length,
    shown: orphanList.length,
    groups: orphanList,
    byClass,
    actionableFiles: actionable,
  };

  log('reading REDmod folders and order');
  const redmodDir = path.join(GAME, 'mods');
  const redmodFolders = [];
  if (exists(redmodDir)) {
    for (const entry of fs.readdirSync(redmodDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const folder = entry.name;
      const infoPath = path.join(redmodDir, folder, 'info.json');
      let info = null;
      if (exists(infoPath)) {
        try { info = readJson(infoPath); } catch { /* ignore */ }
      }
      const files = walkFiles(path.join(redmodDir, folder), { skipMarker: true });
      redmodFolders.push({
        folder,
        name: (info && info.name) || folder,
        version: (info && info.version) || '',
        priority: info && info.priority !== undefined ? info.priority : null,
        info: Boolean(info),
        files: files.length,
      });
    }
  }

  const orderByFolder = new Map();
  for (const entry of backupLoadOrder) {
    const relPath = entry && entry.data && entry.data.redmodInfo && entry.data.redmodInfo.relativePath;
    if (!relPath) continue;
    const folder = relPath.replace(/\//g, '\\').split('\\').pop();
    orderByFolder.set(folder.toLowerCase(), entry);
  }

  const redmodRows = [];
  const missingOrderFolders = [];
  for (const entry of backupLoadOrder) {
    const relPath = entry && entry.data && entry.data.redmodInfo && entry.data.redmodInfo.relativePath;
    const folder = relPath ? relPath.replace(/\//g, '\\').split('\\').pop() : '';
    const found = redmodFolders.find((f) => f.folder.toLowerCase() === folder.toLowerCase());
    if (!found) {
      missingOrderFolders.push({
        folder,
        name: (entry.data && entry.data.redmodInfo && entry.data.redmodInfo.name) || folder,
        index: entry.index,
        enabled: entry.enabled !== false,
      });
      continue;
    }
    redmodRows.push({
      ...found,
      inOrder: true,
      index: entry.index,
      enabled: entry.enabled !== false,
      vortexId: entry.id,
      modId: entry.modId,
      orderName: entry.data && entry.data.redmodInfo && entry.data.redmodInfo.name,
    });
  }
  redmodRows.sort((a, b) => a.index - b.index);

  const extras = redmodFolders
    .filter((f) => !orderByFolder.has(f.folder.toLowerCase()))
    .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999) || a.folder.localeCompare(b.folder));

  const populatedExtras = extras.filter((f) => f.files > 0);
  const emptyFolders = redmodFolders
    .filter((f) => f.files === 0)
    .map((f) => {
      const orderEntry = orderByFolder.get(f.folder.toLowerCase());
      return {
        folder: f.folder,
        name: f.name,
        hasInfo: f.info,
        inOrder: Boolean(orderEntry),
        storedIndex: orderEntry ? orderEntry.index : null,
      };
    });

  const recommended = [
    ...redmodRows.filter((r) => r.enabled && r.files > 0),
    ...populatedExtras.map((f) => ({ ...f, inOrder: false, index: null, enabled: true, vortexId: f.folder, modId: '', orderName: f.name })),
  ];

  const loadOrderExport = {
    loadOrderFormatVersion: '1.0.0',
    ownerVortexProfileId: PROFILE_ID,
    generatedAt: new Date().toISOString(),
    entriesInOrderWithEarlierWinning: recommended.map((row) => ({
      vortexId: row.vortexId || row.folder,
      vortexModId: row.modId || '',
      vortexModVersion: row.version || '',
      redmodName: row.name || row.folder,
      redmodVersion: row.version || '',
      redmodPath: `mods\\${row.folder}`,
      enabled: true,
    })),
  };

  const redmod = {
    folderCount: redmodFolders.length,
    orderCount: backupLoadOrder.length,
    rows: recommended.map((row, i) => ({
      order: i,
      folder: row.folder,
      name: row.name,
      version: row.version,
      priority: row.priority,
      files: row.files,
      hasInfo: row.info,
      inOrder: row.inOrder,
      storedIndex: row.index,
      enabled: row.enabled,
      status: row.files === 0 ? 'empty' : row.inOrder ? 'ordered' : 'not-in-order',
    })),
    stored: redmodRows.map((row) => ({
      index: row.index,
      folder: row.folder,
      name: row.name,
      enabled: row.enabled,
      files: row.files,
    })),
    missing: missingOrderFolders,
    extras: extras.map((f) => ({ folder: f.folder, name: f.name, version: f.version, priority: f.priority, files: f.files })),
    populatedExtras: populatedExtras.map((f) => ({ folder: f.folder, name: f.name, version: f.version, priority: f.priority, files: f.files })),
    empty: emptyFolders,
    export: loadOrderExport,
  };

  log('building framework health');
  // Applied-by-app versions: recorded in settings by the updater, plus a
  // backfill from framework deploy backups made before that recording
  // existed (latest non-undone deploy per framework wins).
  const appliedVersions = { ...(USER_SETTINGS.appliedFrameworkVersions || {}) };
  try {
    const backupsRoot = path.join(DATA_DIR, 'framework-backups');
    const byKey = new Map();
    for (const entry of fs.readdirSync(backupsRoot)) {
      const manifestPath = path.join(backupsRoot, entry, 'fw-backup.json');
      if (!fs.existsSync(manifestPath)) continue;
      let data;
      try { data = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { continue; }
      if (!data || data.undoneAt || !data.key || !data.version) continue;
      const prev = byKey.get(data.key);
      if (!prev || String(data.createdAt) > String(prev.createdAt)) byKey.set(data.key, data);
    }
    for (const [key, data] of byKey.entries()) {
      const def = FRAMEWORKS.find((f) => f.key === key);
      if (!def) continue;
      const existing = appliedVersions[def.modId];
      if (!existing || compareVersion(data.version, existing.version) > 0) {
        appliedVersions[def.modId] = { version: data.version, at: data.createdAt };
      }
    }
  } catch { /* no backups yet */ }
  const frameworks = FRAMEWORKS.map((def) => {
    const copies = mods.filter((m) => m.modId === def.modId)
      .sort((a, b) => compareVersion(b.version || b.fileVersion, a.version || a.fileVersion));
    const mod = copies[0] || null;
    const folderVersion = mod ? (mod.version || mod.fileVersion || '') : '';
    const applied = appliedVersions[def.modId] && appliedVersions[def.modId].version;
    // App-applied updates keep the old staging folder name (so Vortex keeps
    // tracking the mod); the applied version wins unless the folder itself
    // carries an even newer version (manual Vortex update).
    let effectiveVersion = folderVersion;
    let versionSource = 'staging-folder';
    if (applied && compareVersion(applied, folderVersion) > 0) {
      effectiveVersion = applied;
      versionSource = 'app-updater';
    }
    const checks = (def.binaries || []).map((bin) => ({
      path: bin,
      exists: exists(path.join(GAME, bin.replace(/\//g, path.sep))),
    }));
    let status = 'not-installed';
    if (mod) {
      if (mod.deployedFiles > 0) status = 'deployed';
      else if (mod.presentFiles > 0) status = 'unmanaged';
      else status = 'absent';
    }
    return {
      key: def.key,
      label: def.label,
      modId: def.modId,
      core: def.core,
      folder: mod ? mod.folder : '',
      name: mod ? mod.name : '',
      version: effectiveVersion,
      versionSource,
      required251: FW_REQ[def.modId] || '',
      outdated251: Boolean(mod && FW_REQ[def.modId] && effectiveVersion && compareVersion(effectiveVersion, FW_REQ[def.modId]) < 0),
      stagedFiles: mod ? mod.stagedFiles : 0,
      deployedFiles: mod ? mod.deployedFiles : 0,
      presentFiles: mod ? mod.presentFiles : 0,
      backupEnabled: mod ? mod.backupEnabled : false,
      inBackup: mod ? mod.inBackup : false,
      status,
      binaries: checks,
      binariesFound: checks.filter((c) => c.exists).length,
      binariesExpected: checks.length,
    };
  });

  const criticalGaps = frameworks.filter((f) => f.core && f.status !== 'deployed').map((f) => f.key);

  const activeCET = mods.filter((m) => m.active && m.hasCET).length;
  const activeReds = mods.filter((m) => m.active && m.hasReds).length;
  const activeArchive = mods.filter((m) => m.active && m.hasArchive).length;

  const staleDeployment = mods
    .filter((m) => m.stale)
    .map((m) => ({ folder: m.folder, name: m.name, modId: m.modId, deployedFiles: m.deployedFiles }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const disabledInBackup = mods
    .filter((m) => m.inBackup && !m.backupEnabled)
    .map((m) => ({ folder: m.folder, name: m.name, modId: m.modId, active: m.active }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const notInBackup = mods
    .filter((m) => !m.inBackup)
    .map((m) => ({ folder: m.folder, name: m.name, modId: m.modId, active: m.active }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const emptyStaging = mods
    .filter((m) => m.emptyStaging)
    .map((m) => ({ folder: m.folder, name: m.name, modId: m.modId }));

  const counts = {
    total: mods.length,
    active: mods.filter((m) => m.active).length,
    inactive: mods.filter((m) => !m.active).length,
    deployed: mods.filter((m) => m.deployedFiles > 0).length,
    deployedFiles: (deployment.files || []).length,
    backupEnabled: mods.filter((m) => m.backupEnabled).length,
    disabledInBackup: disabledInBackup.length,
    notInBackup: notInBackup.length,
    emptyStaging: emptyStaging.length,
    obsolete: mods.filter((m) => m.tier === 'obsolete').length,
    review: mods.filter((m) => m.tier === 'review').length,
    keep: mods.filter((m) => m.tier === 'keep').length,
    framework: mods.filter((m) => m.tier === 'framework').length,
    none: mods.filter((m) => m.tier === 'none').length,
    collisions: collisions.length,
    collisionFiles: collisions.reduce((n, c) => n + c.mods.length, 0),
    collisionsDeployed: collisions.filter((c) => c.deployed).length,
    collisionsDormant: collisions.filter((c) => c.dormant).length,
    redmod: mods.filter((m) => m.isRedmod).length,
    archive: mods.filter((m) => m.hasArchive).length,
    reds: mods.filter((m) => m.hasReds).length,
    lua: mods.filter((m) => m.hasLua).length,
    cet: mods.filter((m) => m.hasCET).length,
    staleDeployment: staleDeployment.length,
    outdatedFrameworks: frameworks.filter((f) => f.outdated251).length,
    unmanagedFiles: orphanFiles,
    unmanagedGroups: orphanList.length,
    unmanagedActionable: actionable,
  };

  const deploymentDate = deployment.deploymentTime ? new Date(deployment.deploymentTime) : null;
  const health = {
    game: {
      path: GAME,
      version: GAME_VERSION,
      note: 'Product version observed from the game executable. Patch 2.5 is the Edgerunners 2 update.',
    },
    staging: {
      path: STAGING,
      folders: folders.length,
    },
    deployment: {
      path: deploymentPath,
      timestamp: deploymentDate ? deploymentDate.toISOString() : '',
      ageDays: deploymentDate ? daysBetween(new Date(), deploymentDate) : null,
      entries: (deployment.files || []).length,
      sources: depSources.size,
      staleSources: [...depSources.keys()].filter((s) => !folders.includes(s)).length,
    },
    backup: {
      path: backupPath,
      timestamp: backupDate ? backupDate.toISOString() : '',
      ageDays: backupDate ? daysBetween(new Date(), backupDate) : null,
      profile: PROFILE_ID,
      mods: Object.keys(modState).length,
      enabled: Object.values(modState).filter((s) => s && s.enabled).length,
    },
    frameworkSummary: {
      total: frameworks.length,
      deployed: frameworks.filter((f) => f.status === 'deployed').length,
      unmanaged: frameworks.filter((f) => f.status === 'unmanaged').length,
      absent: frameworks.filter((f) => f.status === 'absent').length,
      notInstalled: frameworks.filter((f) => f.status === 'not-installed').length,
      criticalGaps,
      activeCET,
      activeReds,
      activeArchive,
    },
    frameworks,
    staleDeployment,
    disabledInBackup,
    notInBackup,
    emptyStaging,
    unmanaged: orphanSummary,
  };

  log('building Fix & Order pack (duplicates, dependencies, sync, logs, readiness)');
  const fwByModId = new Map(frameworks.map((f) => [f.modId, f]));
  const modRef = (m) => ({
    folder: m.folder, name: m.name, modId: m.modId, version: m.version || m.fileVersion || '',
    active: m.active, deployedFiles: m.deployedFiles,
  });

  // --- Duplicate installs of the same Nexus ID ---
  const byModId = new Map();
  for (const m of mods) {
    if (!m.modId) continue;
    if (!byModId.has(m.modId)) byModId.set(m.modId, []);
    byModId.get(m.modId).push(m);
  }
  const tsValue = (t) => {
    if (!t) return 0;
    if (/^\d{10}$/.test(t)) return Number(t) * 1000;
    const d = Date.parse(t);
    return Number.isNaN(d) ? 0 : d;
  };
  const duplicates = [];
  for (const [modId, copies] of byModId.entries()) {
    if (copies.length < 2) continue;
    const ranked = copies.slice().sort((a, b) =>
      ((b.active ? 2 : 0) + (b.deployedFiles > 0 ? 1 : 0)) - ((a.active ? 2 : 0) + (a.deployedFiles > 0 ? 1 : 0)) ||
      tsValue(b.timestamp) - tsValue(a.timestamp) ||
      a.folder.localeCompare(b.folder));
    duplicates.push({
      modId,
      name: ranked[0].name,
      copies: ranked.map(modRef),
      keepFolder: ranked[0].folder,
      extraFolders: ranked.slice(1).map((m) => m.folder),
      activeCopies: ranked.filter((m) => m.active).length,
    });
  }
  duplicates.sort((a, b) => b.copies.length - a.copies.length || a.name.localeCompare(b.name));

  // --- Inferred dependencies ---
  const textNeeds = [
    [/codeware/i, 'Codeware'],
    [/mod settings/i, 'ModSettings'],
    [/native settings ui/i, 'NativeSettingsUI'],
    [/input loader/i, 'InputLoader'],
    [/audioxl/i, 'AudioXL'],
    [/audioware/i, 'Audioware'],
    [/equipment-ex|equipment ex/i, 'EquipmentEX'],
    [/virtual atelier/i, 'VirtualAtelier'],
    [/reddata/i, 'RedData'],
    [/redfilesystem|red file ?system/i, 'RedFileSystem'],
    [/cyberware-ex|cyberware ex/i, 'CyberwareEX'],
  ];
  const inferDeps = (m) => {
    const keys = new Set();
    if (m.hasCET) keys.add('CET');
    if (m.hasReds) keys.add('redscript');
    if (m.hasArchive) keys.add('ArchiveXL');
    if (m.hasRed4ext) keys.add('RED4ext');
    if (m.hasV2077) keys.add('VirtualAtelier');
    const hay = `${m.name} ${m.description || ''}`;
    for (const [re, key] of textNeeds) if (re.test(hay)) keys.add(key);
    if (m.framework) keys.delete(m.framework);
    return [...keys];
  };
  const brokenDeps = [];
  const dependantCounts = {};
  for (const m of mods) {
    if (!m.active) continue;
    const missing = [];
    for (const key of inferDeps(m)) {
      dependantCounts[key] = (dependantCounts[key] || 0) + 1;
      const def = FRAMEWORKS.find((f) => f.key === key);
      const fw = def ? fwByModId.get(def.modId) : null;
      if (!fw || fw.status !== 'deployed') {
        missing.push({
          key,
          label: def ? def.label : key,
          modId: def ? def.modId : '',
          status: fw ? fw.status : 'not-installed',
        });
      }
    }
    if (missing.length) brokenDeps.push({ ...modRef(m), missing });
  }
  brokenDeps.sort((a, b) => b.missing.length - a.missing.length || a.name.localeCompare(b.name));

  // --- Enabled vs deployed sync (backup flags vs live deployment) ---
  const syncIssue = (kind, m) => ({ kind, ...modRef(m) });
  const sync = {
    enabledNotDeployed: mods
      .filter((m) => m.backupEnabled && m.deployedFiles === 0 && m.presentFiles === 0)
      .map((m) => syncIssue('enabled-not-deployed', m)),
    disabledButActive: mods
      .filter((m) => m.inBackup && !m.backupEnabled && m.active)
      .map((m) => syncIssue('disabled-but-active', m)),
    presentOnly: mods
      .filter((m) => m.active && m.deployedFiles === 0 && m.presentFiles > 0)
      .map((m) => syncIssue('present-only', m)),
    untrackedActive: notInBackup.filter((m) => m.active),
  };

  // --- Possibly stale for the current patch (old upload timestamp) ---
  const STALE_BEFORE = Date.UTC(2025, 0, 1);
  const staleCandidates = mods
    .filter((m) => m.active && tsValue(m.timestamp) > 0 && tsValue(m.timestamp) < STALE_BEFORE && (m.hasReds || m.hasCET || m.hasArchive))
    .map((m) => ({ ...modRef(m), timestamp: m.timestamp }))
    .sort((a, b) => tsValue(a.timestamp) - tsValue(b.timestamp))
    .slice(0, 100);

  // --- Log analysis ---
  const readTail = (file, bytes = 1048576) => {
    try {
      const st = fs.statSync(file);
      const len = Math.min(st.size, bytes);
      const buf = Buffer.alloc(len);
      const fd = fs.openSync(file, 'r');
      fs.readSync(fd, buf, 0, len, st.size - len);
      fs.closeSync(fd);
      return buf.toString('utf8');
    } catch { return ''; }
  };
  const newestIn = (dir, filter) => {
    try {
      const names = fs.readdirSync(dir).filter(filter);
      let best = null;
      for (const n of names) {
        const full = path.join(dir, n);
        let st;
        try { st = fs.statSync(full); } catch { continue; }
        if (!best || st.mtimeMs > best.mtimeMs) best = { file: full, name: n, mtimeMs: st.mtimeMs, size: st.size };
      }
      return best;
    } catch { return null; }
  };
  const normToken = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const modTokens = mods.map((m) => ({
    mod: m,
    tokens: [normToken(m.parsedName), normToken(m.name), ...(m.plugins || []).map(normToken), normToken(m.framework || '')].filter((t) => t.length >= 4),
  }));
  const matchModForSource = (sourceName) => {
    const tok = normToken(sourceName.replace(/-\d{4}-.*$/, '').replace(/_r.*$/, ''));
    if (tok.length < 4) return null;
    let best = null;
    for (const { mod, tokens } of modTokens) {
      if (tokens.some((t) => t === tok || t.includes(tok) || tok.includes(t))) { best = mod; break; }
    }
    return best ? modRef(best) : null;
  };
  const ERROR_RE = /\b(error|exception|fatal|failed|failure|crash|missing|not found|unable to|cannot|invalid|incompatible)\b/i;
  const analyzeLog = (label, fileEntry) => {
    if (!fileEntry) return null;
    const text = readTail(fileEntry.file);
    const lines = text.split(/\r?\n/);
    const errors = [];
    const errorLinesList = [];
    let errorLines = 0;
    for (const line of lines) {
      if (ERROR_RE.test(line)) {
        errorLines += 1;
        const trimmed = line.trim();
        if (errors.length < 25) errors.push(trimmed.slice(0, 300));
        if (errorLinesList.length < 800) errorLinesList.push(trimmed.slice(0, 320));
      }
    }
    return {
      source: label,
      file: path.relative(GAME, fileEntry.file).replace(/\\/g, '/'),
      size: fileEntry.size,
      modifiedAt: new Date(fileEntry.mtimeMs).toISOString(),
      errorLines,
      errors,
      errorLinesList,
      matchedMod: matchModForSource(label),
      tailLines: label === 'RED4ext' ? lines.slice(-400).map((l) => l.trim()) : [],
      linesScanned: lines.length,
    };
  };
  const logSources = [];
  const cetDir = path.join(GAME, 'bin/x64/plugins/cyber_engine_tweaks');
  logSources.push(analyzeLog('Cyber Engine Tweaks', newestIn(cetDir, (n) => n === 'cyber_engine_tweaks.log')));
  logSources.push(analyzeLog('CET gamelog', newestIn(cetDir, (n) => n === 'gamelog.log')));
  logSources.push(analyzeLog('redscript', newestIn(path.join(GAME, 'r6/logs'), (n) => /redscript_rCURRENT/i.test(n)) || newestIn(path.join(GAME, 'r6/logs'), (n) => /^redscript.*\.log$/i.test(n))));
  logSources.push(analyzeLog('cybercmd', newestIn(path.join(GAME, 'r6/logs'), (n) => /cybercmd_rCURRENT/i.test(n))));
  logSources.push(analyzeLog('RED4ext', newestIn(path.join(GAME, 'red4ext', 'logs'), (n) => /^red4ext-.*\.log$/i.test(n))));
  const pluginLogDir = path.join(GAME, 'red4ext/plugins');
  try {
    const pluginDirs = fs.readdirSync(pluginLogDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    const entries = [];
    for (const d of pluginDirs) {
      const newest = newestIn(path.join(pluginLogDir, d.name), (n) => n.toLowerCase().endsWith('.log'));
      if (newest && newest.size > 0) entries.push({ name: d.name, newest });
    }
    entries.sort((a, b) => b.newest.mtimeMs - a.newest.mtimeMs);
    for (const e of entries.slice(0, 14)) logSources.push(analyzeLog(e.name, e.newest));
  } catch { /* plugins dir absent */ }
  const logs = logSources.filter(Boolean)
    .sort((a, b) => b.errorLines - a.errorLines || a.source.localeCompare(b.source));
  const logSummary = {
    sources: logs.length,
    errorLines: logs.reduce((n, l) => n + l.errorLines, 0),
    newestLogAt: logs.length ? logs.map((l) => l.modifiedAt).sort().slice(-1)[0] : '',
    withErrors: logs.filter((l) => l.errorLines > 0).length,
  };

  // --- Log Doctor: group raw error lines into actionable issues ---
  const tweakTexts = [];
  for (const tf of tweakFiles) {
    const mod = mods.find((m) => m.folder === tf.folder);
    if (!mod || !mod.active) continue;
    try {
      const full = path.join(STAGING, tf.folder, tf.rel.replace(/\//g, path.sep));
      const st = fs.statSync(full);
      if (st.size > 2 * 1024 * 1024) continue;
      tweakTexts.push({ folder: tf.folder, rel: tf.rel, text: fs.readFileSync(full, 'utf8') });
    } catch { /* unreadable tweak */ }
  }
  const basenameToFolders = new Map();
  for (const [rel, folders] of stagedIndex.entries()) {
    const base = rel.split('/').pop().toLowerCase();
    if (!basenameToFolders.has(base)) basenameToFolders.set(base, []);
    for (const f of folders) basenameToFolders.get(base).push(f);
  }
  const folderMod = (folder) => mods.find((m) => m.folder === folder) || null;
  const findCulpritForRecord = (record) => {
    if (!record) return null;
    const segments = [record, record.split('.').slice(1).join('.'), record.split('.').slice(-1)[0]]
      .filter((x, i, a) => x && a.indexOf(x) === i);
    for (const seg of segments) {
      for (const t of tweakTexts) {
        if (t.text.includes(seg)) {
          const m = folderMod(t.folder);
          if (m) return { ...modRef(m), file: t.rel };
        }
      }
    }
    return null;
  };
  const deployedBaseToSource = new Map();
  for (const [relPath, source] of depWin.entries()) {
    const base = relPath.split('\\').pop().toLowerCase();
    if (!deployedBaseToSource.has(base)) deployedBaseToSource.set(base, source);
  }
  const findCulpritForFile = (fileName) => {
    const lower = String(fileName || '').toLowerCase();
    const folders = basenameToFolders.get(lower) || [];
    for (const folder of folders) {
      const m = folderMod(folder);
      if (m) return { ...modRef(m), file: fileName };
    }
    const deployedSource = deployedBaseToSource.get(lower) || deployedBaseToSource.get(`${lower}.xl`);
    if (deployedSource) {
      const m = folderMod(deployedSource);
      if (m) return { ...modRef(m), file: fileName };
    }
    return null;
  };
  const stripLogPrefix = (line) => {
    let out = String(line).trim();
    let m;
    while ((m = out.match(/^\[([^\]]*)\]\s*/)) && /^\d|^error$|^warning$|^info$|^debug$|^trace$|^fatal$/i.test(m[1].trim())) {
      out = out.slice(m[0].length);
    }
    return out.trim();
  };
  const logGroupsMap = new Map();
  let falsePositives = 0;
  const addLogGroup = (key, init) => {
    if (!logGroupsMap.has(key)) {
      logGroupsMap.set(key, { key, count: 0, records: [], targets: [], sample: init.sample, source: init.source, kind: init.kind });
    }
    const g = logGroupsMap.get(key);
    g.count += 1;
    if (init.record && g.records.length < 60 && !g.records.includes(init.record)) g.records.push(init.record);
    if (init.target && g.targets.length < 60 && !g.targets.includes(init.target)) g.targets.push(init.target);
    return g;
  };
  for (const log of logs) {
    for (const rawLine of log.errorLinesList || []) {
      const line = stripLogPrefix(rawLine);
      // Bare filename lines (matched only because a mod name contains "Missing" etc.)
      if (/^[^\n]{1,160}\.(reds|yaml|yml|lua)$/i.test(line) && !/error|exception|fatal|fail|invalid|unknown/i.test(line)) {
        falsePositives += 1;
        continue;
      }
      let m;
      const luaM = (log.source === 'Cyber Engine Tweaks' || log.source === 'CET gamelog') ? line.match(/([A-Za-z0-9_.\-\\/ ]+\.lua):(\d+)/) : null;
      if (luaM) {
        const luaPath = luaM[1].replace(/\\/g, '/');
        addLogGroup(`cet-lua:${luaPath.toLowerCase()}`, { source: log.source, sample: line, kind: 'cet-lua-error', record: luaPath, target: `line ${luaM[2]}` });
      } else if ((m = line.match(/^(.+?): Unknown property ([A-Za-z0-9_]+)\./))) {
        addLogGroup(`unknown-property:${m[2]}`, { source: log.source, sample: line, kind: 'unknown-property', record: m[1].trim() });
      } else if ((m = line.match(/^(.+?): Cannot clone (?:from )?([A-Za-z0-9_.]+), the record doesn'?t exist/))) {
        addLogGroup('clone-missing-record', { source: log.source, sample: line, kind: 'clone-missing', record: m[1].trim(), target: m[2] });
      } else if ((m = line.match(/^\[WorldStreaming\]\s+(\S+?): The target node #?\d* has type (\S+), but the mod expects (\S+)\.?/))) {
        addLogGroup(`archive-node:${m[1]}:${m[3]}`, { source: log.source, sample: line, kind: 'archive-node', target: m[1] });
      } else if ((m = line.match(/^\[WorldStreaming\]\s+(\S+?): The target sector has/))) {
        addLogGroup(`archive-sector:${m[1]}`, { source: log.source, sample: line, kind: 'archive-node', target: m[1] });
      } else if ((m = line.match(/^([\w.]+): (Bad format|Ambiguous definition)/)) && !/^Vehicle\./.test(m[1])) {
        addLogGroup(`tweak-format:${m[2]}:${m[1].split('.')[0]}`, { source: log.source, sample: line, kind: 'tweak-format', record: m[1] });
      } else if (/Could not find any saves|meeting criteria/i.test(line)) {
        addLogGroup('benign-ng-saves', { source: log.source, sample: line, kind: 'benign' });
      } else if (/icon is not defined/i.test(line)) {
        addLogGroup('benign-icon', { source: log.source, sample: line, kind: 'benign' });
      } else {
        const norm = line
          .replace(/0x[0-9a-fA-F]+/g, '#')
          .replace(/\b\d{3,}\b/g, '#')
          .replace(/"[^"]*"/g, '"X"')
          .slice(0, 180);
        addLogGroup(`other:${norm}`, { source: log.source, sample: line, kind: 'other' });
      }
    }
  }
  // RED4ext plugin load outcomes (incompatible = skipped safely; a plugin
  // still "loading" at log end = it crashed the process during load).
  const pluginSourceFolder = new Map();
  for (const [relPath, source] of depWin.entries()) {
    const parts = relPath.split('\\');
    if (parts[0] === 'red4ext' && parts[1] === 'plugins' && parts[2]) {
      if (!pluginSourceFolder.has(parts[2].toLowerCase())) pluginSourceFolder.set(parts[2].toLowerCase(), source);
    }
  }
  const red4extLog = logs.find((l) => l.source === 'RED4ext');
  if (red4extLog && Array.isArray(red4extLog.tailLines)) {
    let currentFolder = '';
    let lastLoading = null;
    const loadedPlugins = [];
    for (const line of red4extLog.tailLines) {
      const lm = line.match(/Loading plugin from '[^']*?red4ext[\\/]plugins[\\/]([^\\/']+)[\\/]/);
      if (lm) { currentFolder = lm[1]; lastLoading = { folder: lm[1], line }; continue; }
      const im = line.match(/\[RED4ext\] (.+?) \(version: ([0-9.]+)\) is incompatible with the current patch/);
      if (im && currentFolder) {
        const g = addLogGroup(`plugin-incompatible:${currentFolder.toLowerCase()}`, { source: 'RED4ext', sample: line, kind: 'plugin-incompatible' });
        g.pluginRel = `red4ext/plugins/${currentFolder}`;
        g.pluginVersion = im[2];
        g.pluginName = im[1];
        lastLoading = null;
        currentFolder = '';
        continue;
      }
      if (/has been loaded/.test(line)) {
        if (currentFolder) loadedPlugins.push(currentFolder);
        lastLoading = null;
        currentFolder = '';
        continue;
      }
      // Errors logged while a plugin was loading belong to that plugin.
      if (currentFolder && ERROR_RE.test(line)) {
        const g = addLogGroup(`plugin-load-error:${currentFolder.toLowerCase()}`, { source: 'RED4ext', sample: line, kind: 'plugin-load-error' });
        g.pluginRel = `red4ext/plugins/${currentFolder}`;
        g.pluginName = currentFolder;
        g.loadedBefore = loadedPlugins.slice(-3);
      }
    }
    if (lastLoading) {
      const g = addLogGroup(`plugin-crash:${lastLoading.folder.toLowerCase()}`, { source: 'RED4ext', sample: lastLoading.line, kind: 'plugin-crash' });
      g.pluginRel = `red4ext/plugins/${lastLoading.folder}`;
      g.pluginName = lastLoading.folder;
      g.loadedBefore = loadedPlugins.slice(-3);
    }
  }

  // Crash artifacts left by the game (dumps/reports) near the newest log.
  try {
    const crashFiles = [];
    for (const dir of [GAME, path.join(GAME, 'bin', 'x64')]) {
      for (const name of fs.readdirSync(dir)) {
        if (!/crash|\.dmp$/i.test(name)) continue;
        try {
          const full = path.join(dir, name);
          const st = fs.statSync(full);
          if (!st.isFile()) continue;
          crashFiles.push({ rel: path.relative(GAME, full).replace(/\\/g, '/'), mtimeMs: st.mtimeMs, size: st.size });
        } catch { /* unreadable */ }
      }
    }
    crashFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const recentCrashes = crashFiles.filter((f) => !logSummary.newestLogAt || (Date.now() - f.mtimeMs) <= 45 * 86400000).slice(0, 5);
    if (recentCrashes.length) {
      const newest = recentCrashes[0];
      const g = addLogGroup('crash-artifacts', { source: 'Game files', sample: newest.rel, kind: 'crash-artifact' });
      g.count = recentCrashes.length;
      for (const f of recentCrashes) {
        g.targets.push(`${f.rel} (${new Date(f.mtimeMs).toISOString().slice(0, 10)}, ${(f.size / 1024).toFixed(0)} KB)`);
      }
    }
  } catch { /* game dir unreadable */ }

  const logDoctorGroups = [...logGroupsMap.values()].map((g) => {
    let severity = 'unknown';
    let title = g.sample;
    let action = 'Check the matched mod on Nexus for a 2.51 update; disable it if the errors persist.';
    let culprit = null;
    let tweakPatch = null;
    if (g.kind === 'plugin-crash' || g.kind === 'plugin-incompatible' || g.kind === 'plugin-load-error') {
      severity = 'mod-bug';
      const srcFolder = pluginSourceFolder.get((String(g.pluginRel || '').split('/')[2] || '').toLowerCase()) || '';
      const srcMod = srcFolder ? folderMod(srcFolder) : null;
      culprit = srcMod ? { ...modRef(srcMod), file: g.pluginRel } : null;
      if (g.kind === 'plugin-crash') {
        title = `Plugin crashes the game while loading: ${g.pluginName || g.pluginRel}`;
        action = `RED4ext was still loading this plugin when the process died (outdated address hash for 2.51). Press Update mod below (downloads latest, installs into staging + game), or disable the plugin (quarantine) until the author updates it. ${culprit ? `Source mod: ${culprit.name}.` : ''}${g.loadedBefore && g.loadedBefore.length ? ` Plugins that loaded successfully just before the crash: ${g.loadedBefore.join(', ')}.` : ''}`;
      } else if (g.kind === 'plugin-load-error') {
        title = `Errors while RED4ext was loading ${g.pluginName || g.pluginRel}`;
        action = `These errors were logged while this plugin was loading, so the plugin (or a dependency it pulls in) is the likely source. Press Update mod below for its current-patch build, or disable the plugin (quarantine) and relaunch to confirm. ${culprit ? `Source mod: ${culprit.name}.` : ''}`;
      } else {
        title = `Plugin incompatible with 2.51 (skipped by RED4ext): ${g.pluginName || g.pluginRel}${g.pluginVersion ? ` ${g.pluginVersion}` : ''}`;
        action = `RED4ext skips this plugin on the current patch, so its feature is silently off. Press Update mod below to install its 2.51 build, or disable/uninstall the mod. ${culprit ? `Source mod: ${culprit.name}.` : ''}`;
      }
    } else if (g.kind === 'benign') {
      severity = 'benign';
      title = g.key === 'benign-ng-saves'
        ? 'New Game+ found no matching save'
        : 'Missing Photo Mode icon definition';
      action = g.key === 'benign-ng-saves'
        ? 'Harmless: expected when you have no New Game+ save. Nothing to fix.'
        : 'Cosmetic only (a Photo Mode character has no icon). Ignore, or disable the Photo Mode mod if it bothers you.';
    } else if (g.kind === 'cet-lua-error') {
      severity = 'mod-bug';
      const luaPath = (g.records[0] || '').replace(/\\/g, '/');
      const seg = (luaPath.split('/mods/')[1] || '').split('/')[0];
      if (seg) {
        const prefix = `bin/x64/plugins/cyber_engine_tweaks/mods/${seg}`.toLowerCase();
        for (const relPath of depWin.keys()) {
          const norm = relPath.replace(/\\/g, '/').toLowerCase();
          if (norm.startsWith(prefix + '/') || norm === prefix) {
            g.cetModRel = `bin/x64/plugins/cyber_engine_tweaks/mods/${seg}`;
            break;
          }
        }
      }
      culprit = (seg ? matchModForSource(seg) : null) || findCulpritForFile(luaPath.split('/').pop());
      title = `CET Lua error in ${luaPath.split('/').pop() || luaPath} (${g.count} line${g.count === 1 ? '' : 's'})`;
      action = `A Cyber Engine Tweaks mod is throwing Lua errors from this file. Update the mod, or disable the CET mod below (quarantine, restorable) and relaunch to confirm. ${culprit ? `Source mod: ${culprit.name}.` : ''}`;
    } else if (g.kind === 'crash-artifact') {
      severity = 'unknown';
      title = `Crash artifact(s) found: ${String(g.sample || '').split('/').pop()} (+${Math.max(g.count - 1, 0)} more)`;
      action = `The game left crash report/dump file(s) from a recent session. If the game crashed, pair this with the plugin/Lua groups above from the same session to find the culprit, and keep the newest dump if you report the crash to a mod author.`;
    } else if (g.kind === 'unknown-property') {
      severity = 'mod-bug';
      const property = g.key.split(':')[1];
      title = `Unknown tweak property “${property}” (${g.records.length} record${g.records.length === 1 ? '' : 's'} shown)`;
      culprit = findCulpritForRecord(g.records[0]);
      tweakPatch = { property, records: g.records.slice(0, 60), culpritFolder: culprit ? culprit.folder : '' };
      action = `The tweak sets ${property} on a record type that does not have it (outdated pose-category tweaks). Use “Patch tweak” below to remove those lines from the staging files (backed up), redeploy, or update/disable ${culprit ? culprit.name : 'the pose mod'}.`;
    } else if (g.kind === 'clone-missing') {
      severity = 'mod-bug';
      title = `Vehicle/tweak clones reference records that do not exist (${g.targets.length} distinct targets shown)`;
      culprit = findCulpritForRecord(g.records[0]) || findCulpritForRecord(g.targets[0]);
      action = `A base record these tweaks clone from is missing — usually its defining mod is disabled, removed, or outdated for 2.51. ${culprit ? `First seen in ${culprit.name}. ` : ''}Check the source mods in Vortex (enabled? updated?), or exclude the affected vehicle mod from the deploy kit below.`;
    } else if (g.kind === 'archive-node') {
      severity = 'mod-bug';
      const archive = (g.targets || [])[0] || '';
      title = `ArchiveXL node-type mismatch in ${archive}`;
      culprit = findCulpritForFile(archive)
        || findCulpritForFile(archive.replace(/\.xl$/i, ''))
        || findCulpritForFile(archive.replace(/\.archive\.xl$/i, '.archive'));
      action = `The mod's .xl targets a world node whose type changed (stale locations mod for current patch). Update the mod, or exclude it from the deploy kit below${culprit ? ` (culprit: ${culprit.name})` : ''}. Binary archives cannot be auto-patched.`;
    } else if (g.kind === 'photomode-table' || g.kind === 'tweak-format') {
      severity = 'mod-bug';
      title = 'TweakXL rejected a pose/tweak table (bad or ambiguous format)';
      culprit = findCulpritForRecord(g.records[0]);
      action = `A tweak file (usually a pose pack) is malformed for this TweakXL/game version. ${culprit ? `First seen in ${culprit.name} (${culprit.file}). ` : ''}Update that mod, or exclude/disable it.`;
    } else {
      culprit = findCulpritForFile((g.sample.match(/[\w .()-]+\.archive/) || [])[0]);
      title = g.sample.slice(0, 160);
    }
    const culpritMods = [];
    const seenCulprits = new Set();
    const tryAddCulprit = (c) => {
      if (c && c.folder && !seenCulprits.has(c.folder) && culpritMods.length < 6) {
        seenCulprits.add(c.folder);
        culpritMods.push(c);
      }
    };
    tryAddCulprit(culprit);
    for (const rec of (g.records || []).slice(0, 10)) tryAddCulprit(findCulpritForRecord(rec));
    return {
      key: g.key,
      kind: g.kind,
      severity,
      title,
      count: g.count,
      source: g.source,
      sample: g.sample,
      records: g.records.slice(0, 25),
      targets: g.targets.slice(0, 25),
      culpritMod: culprit || null,
      pluginRel: g.pluginRel || '',
      pluginName: g.pluginName || '',
      pluginVersion: g.pluginVersion || '',
      culpritMods,
      tweakPatch,
      loadedBefore: g.loadedBefore || [],
      cetModRel: g.cetModRel || '',
      action,
    };
  }).sort((a, b) => b.count - a.count);

  const logDoctor = {
    groups: logDoctorGroups.slice(0, 40),
    summary: {
      groups: logDoctorGroups.length,
      totalErrorLines: logSummary.errorLines,
      benignLines: logDoctorGroups.filter((g) => g.severity === 'benign').reduce((n, g) => n + g.count, 0),
      modBugLines: logDoctorGroups.filter((g) => g.severity === 'mod-bug').reduce((n, g) => n + g.count, 0),
      falsePositives,
      newestLogAt: logSummary.newestLogAt,
      staleDays: logSummary.newestLogAt ? daysBetween(new Date(), new Date(logSummary.newestLogAt)) : null,
    },
  };

  // --- Launch readiness ---
  const fileMtime = (rel) => {
    try { return fs.statSync(path.join(GAME, rel.replace(/\//g, path.sep))).mtime; } catch { return null; }
  };
  const deployMs = deploymentDate ? deploymentDate.getTime() : 0;
  const redscriptsAt = fileMtime('r6/cache/modded/final.redscripts');
  const tweakdbAt = fileMtime('r6/cache/modded/tweakdb.bin');
  const readiness = [
    {
      id: 'core-frameworks',
      label: 'Core frameworks deployed',
      status: criticalGaps.length ? 'fail' : 'pass',
      detail: criticalGaps.length
        ? `${criticalGaps.join(', ')} not deployed. Fix in Vortex before launching.`
        : 'CET, RED4ext, redscript, ArchiveXL, TweakXL and Codeware are deployed.',
    },
    {
      id: 'framework-versions-251',
      label: `Frameworks support game ${GAME_VERSION}`,
      status: frameworks.some((f) => f.outdated251) ? 'fail' : 'pass',
      detail: frameworks.some((f) => f.outdated251)
        ? `Outdated for ${GAME_VERSION}: ${frameworks.filter((f) => f.outdated251).map((f) => `${f.label} ${f.version} (needs >= ${f.required251})`).join(', ')}. Use the Framework Updater on the Updates tab.`
        : `All tracked core frameworks meet their ${GAME_VERSION} minimum versions.`,
    },
    {
      id: 'framework-binaries',
      label: 'Framework binaries present',
      status: frameworks.filter((f) => f.binariesExpected > 0 && f.binariesFound < f.binariesExpected).length ? 'warn' : 'pass',
      detail: `${frameworks.reduce((n, f) => n + f.binariesFound, 0)}/${frameworks.reduce((n, f) => n + f.binariesExpected, 0)} expected binaries found at known paths.`,
    },
    {
      id: 'redscript-cache',
      label: 'redscript cache fresh',
      status: !redscriptsAt ? 'warn' : (deployMs && redscriptsAt.getTime() < deployMs ? 'warn' : 'pass'),
      detail: redscriptsAt
        ? `final.redscripts built ${redscriptsAt.toISOString()}${deployMs && redscriptsAt.getTime() < deployMs ? ' - older than the last Vortex deploy; launch once to rebuild' : ''}.`
        : 'No r6/cache/modded/final.redscripts found; redscript will rebuild on launch.',
    },
    {
      id: 'tweakdb-cache',
      label: 'TweakDB cache present',
      status: tweakdbAt ? 'pass' : 'warn',
      detail: tweakdbAt ? `tweakdb.bin built ${tweakdbAt.toISOString()}.` : 'No tweakdb.bin found; TweakXL will rebuild on launch.',
    },
    {
      id: 'logs-current',
      label: 'Logs look current',
      status: !logSummary.newestLogAt ? 'warn' : (daysBetween(new Date(), new Date(logSummary.newestLogAt)) > 45 ? 'warn' : 'pass'),
      detail: logSummary.newestLogAt
        ? `Newest framework log: ${logSummary.newestLogAt} (${logSummary.errorLines} error lines across ${logSummary.sources} sources).`
        : 'No framework logs found.',
    },
    {
      id: 'dependencies',
      label: 'No broken inferred dependencies',
      status: brokenDeps.length ? 'fail' : 'pass',
      detail: brokenDeps.length
        ? `${brokenDeps.length} active mods are missing required frameworks (see below).`
        : 'Every active CET/redscript/archive/RED4ext mod has its framework deployed.',
    },
    {
      id: 'redmod-order',
      label: 'REDmod order reconciled',
      status: emptyFolders.length || populatedExtras.length ? 'warn' : 'pass',
      detail: emptyFolders.length
        ? `${emptyFolders.length} empty REDmod folder(s) should be removed; ${populatedExtras.length} populated folder(s) are unlisted.`
        : 'All populated REDmod folders are in the stored order.',
    },
    {
      id: 'collisions',
      label: 'Direct collisions understood',
      status: collisions.filter((c) => c.deployed).length ? 'warn' : 'pass',
      detail: `${collisions.filter((c) => c.deployed).length} deployed direct collision(s) - winners are recorded in the Conflicts tab. Archive-internal overlaps need archive parsing (not yet covered).`,
    },
  ];

  // --- Quarantine candidates (paths are game-relative; server validates) ---
  const quarantineCandidates = [
    ...emptyFolders.map((f) => ({ path: `mods/${f.folder}`, kind: 'empty-redmod', label: f.name })),
    ...quarantineFiles.map((rel) => ({ path: rel, kind: 'cet-leftover', label: path.basename(rel) })),
  ];

  // --- Ordered fix plan ---
  const steps = [];
  let stepN = 0;
  const addStep = (kind, priority, title, detail, folderList, action) => {
    stepN += 1;
    steps.push({ id: `step-${stepN}`, order: stepN, kind, priority, title, detail, mods: folderList || [], action });
  };
  if (criticalGaps.length) {
    addStep('frameworks', 'high', `Deploy core frameworks: ${criticalGaps.join(', ')}`,
      'In Vortex, confirm each is installed and enabled, then Deploy and verify the binaries (Health tab). Do this before anything else.',
      [], 'vortex');
  }
  const outdatedFw = frameworks.filter((f) => f.outdated251);
  if (outdatedFw.length) {
    addStep('framework-update', 'high', `Update ${outdatedFw.length} framework(s) for game ${GAME_VERSION}`,
      outdatedFw.map((f) => `${f.label} ${f.version} -> needs >= ${f.required251}`).join('; ') +
      '. Use the Framework Updater card on the Health tab (downloads via your Nexus key), or update them in Vortex, then clear caches and redeploy.',
      outdatedFw.map((f) => f.folder).filter(Boolean), 'updater');
  }
  for (const m of mods.filter((x) => x.tier === 'obsolete' && x.active)) {
    addStep('obsolete', 'high', `Disable obsolete mod: ${m.name}`,
      `${m.audit.reason} Disable it in Vortex, play one session to confirm the vanilla feature works, then remove the staging copy.`,
      [m.folder], 'vortex');
  }
  const logStepRank = (k) => ({ 'plugin-crash': 3, 'plugin-load-error': 2, 'cet-lua-error': 2 }[k] || 0);
  const logStepGroups = logDoctorGroups.filter((x) => x.severity === 'mod-bug')
    .sort((a, b) => (logStepRank(b.kind) - logStepRank(a.kind)) || b.count - a.count)
    .slice(0, 5);
  for (const g of logStepGroups) {
    const folders = [];
    if (g.culpritMod && g.culpritMod.folder) folders.push(g.culpritMod.folder);
    if (g.tweakPatch && g.tweakPatch.culpritFolder && !folders.includes(g.tweakPatch.culpritFolder)) folders.push(g.tweakPatch.culpritFolder);
    addStep('logs', 'high', `Log Doctor: ${g.title}`,
      `${g.action} (${g.count} error line${g.count === 1 ? '' : 's'} in ${g.source} log)`,
      folders, g.tweakPatch ? 'patch-or-vortex' : 'vortex');
  }
  if (brokenDeps.length) {
    addStep('dependencies', 'high', `Fix ${brokenDeps.length} broken dependenc${brokenDeps.length === 1 ? 'y' : 'ies'}`,
      brokenDeps.slice(0, 8).map((d) => `${d.name} needs ${d.missing.map((x) => x.label).join(', ')}`).join('; ') +
      (brokenDeps.length > 8 ? '; ...' : '') + '. Enable/deploy the missing frameworks in Vortex.',
      brokenDeps.slice(0, 20).map((d) => d.folder), 'vortex');
  }
  if (sync.enabledNotDeployed.length) {
    addStep('sync', 'medium', `Re-deploy ${sync.enabledNotDeployed.length} enabled-but-undeployed mod(s)`,
      'These are enabled in the backup but have no deployment entries. Click Deploy in Vortex; if still missing, reinstall.',
      sync.enabledNotDeployed.slice(0, 20).map((m) => m.folder), 'vortex');
  }
  for (const dup of duplicates) {
    addStep('duplicates', 'medium', `Resolve duplicate installs of ${dup.name} (Nexus ${dup.modId})`,
      `${dup.copies.length} copies found. Suggested keep: ${dup.keepFolder}. Disable/remove the rest in Vortex unless they are deliberate variants.`,
      dup.extraFolders, 'vortex');
  }
  if (emptyFolders.length) {
    addStep('redmod', 'medium', `Remove ${emptyFolders.length} empty REDmod folder(s)`,
      `${emptyFolders.map((f) => f.folder).join(', ')} contain no files. Use Quarantine below (reversible), then remove dead Vortex order entries and re-deploy.`,
      [], 'quarantine');
  }
  if (quarantineFiles.length) {
    addStep('quarantine', 'low', `Quarantine ${quarantineFiles.length} CET runtime leftover file(s)`,
      'Files under the CET mods folder that are not part of any deployment (sessions/settings generated at runtime). Quarantine is reversible.',
      [], 'quarantine');
  }
  const deployedCollisions = collisions.filter((c) => c.deployed);
  if (deployedCollisions.length) {
    addStep('collisions', 'medium', `Confirm winners for ${deployedCollisions.length} direct collision(s)`,
      'Check the Conflicts tab winners match your intent; encode disagreements as Vortex rules (winner after loser) using the worksheet export.',
      deployedCollisions.slice(0, 10).flatMap((c) => c.losers), 'manual');
  }
  for (const m of mods.filter((x) => x.tier === 'review' && x.active)) {
    addStep('review', 'low', `Test partial-overlap mod: ${m.name}`,
      `${m.audit.reason} ${m.audit.action}`, [m.folder], 'test');
  }
  if (staleCandidates.length) {
    addStep('stale', 'low', 'Spot-check old-upload mod(s) against 2.51 (oldest 100 shown)',
      `Oldest first: ${staleCandidates.slice(0, 6).map((m) => m.name).join(', ')}. Check their Nexus pages for 2.5/2.51 updates.`,
      staleCandidates.slice(0, 10).map((m) => m.folder), 'manual');
  }
  if (!steps.length) {
    addStep('ok', 'low', 'Nothing to fix', 'No issues from the Fix & Order checks. Re-scan after changing mods in Vortex.', [], 'manual');
  }

  const fixpack = {
    duplicates,
    dependencies: { broken: brokenDeps, dependantCounts },
    sync,
    staleCandidates,
    logs,
    logSummary,
    logDoctor,
    readiness,
    quarantineCandidates,
    steps,
    summary: {
      duplicateGroups: duplicates.length,
      duplicateExtras: duplicates.reduce((n, d) => n + d.extraFolders.length, 0),
      brokenDeps: brokenDeps.length,
      syncIssues: sync.enabledNotDeployed.length + sync.disabledButActive.length + sync.presentOnly.length,
      quarantineCandidates: quarantineCandidates.length,
      steps: steps.length,
      readinessFail: readiness.filter((r) => r.status === 'fail').length,
      readinessWarn: readiness.filter((r) => r.status === 'warn').length,
    },
  };

  counts.duplicateGroups = fixpack.summary.duplicateGroups;
  counts.brokenDeps = fixpack.summary.brokenDeps;
  counts.syncIssues = fixpack.summary.syncIssues;
  counts.logErrorLines = logSummary.errorLines;
  counts.readinessFail = fixpack.summary.readinessFail;

  const catalog = {
    generatedAt: new Date().toISOString(),
    profile: PROFILE_ID,
    gameVersion: GAME_VERSION,
    features: FEATURES.map(({ match, ...rest }) => rest),
    counts,
    mods,
    collisions,
    redmod,
    health,
    unmanaged: orphanSummary,
    fixpack,
  };

  return catalog;
}

function writeCatalog(catalog) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalog), 'utf8');
  log(`wrote ${CATALOG_PATH} (${(fs.statSync(CATALOG_PATH).size / 1024 / 1024).toFixed(2)} MB)`);
}

if (require.main === module) {
  const started = Date.now();
  try {
    const catalog = scan();
    writeCatalog(catalog);
    log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    console.log(JSON.stringify({
      total: catalog.counts.total,
      active: catalog.counts.active,
      inactive: catalog.counts.inactive,
      obsolete: catalog.counts.obsolete,
      review: catalog.counts.review,
      keep: catalog.counts.keep,
      framework: catalog.counts.framework,
      collisions: catalog.counts.collisions,
      frameworksDeployed: catalog.health.frameworkSummary.deployed,
      criticalGaps: catalog.health.frameworkSummary.criticalGaps,
      redmodFolders: catalog.redmod.folderCount,
      redmodOrder: catalog.redmod.orderCount,
    }, null, 2));
  } catch (err) {
    console.error('[scan] FAILED:', err.stack || err.message);
    process.exitCode = 1;
  }
}

module.exports = { scan, writeCatalog, CATALOG_PATH, GAME, STAGING, VORTEX_DIR, PROFILE_ID, walkFiles };
