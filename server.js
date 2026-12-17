#!/usr/bin/env node
/*
 * Cyberpunk 2077 mod auditor - local web server.
 * Binds to 127.0.0.1 only. No dependencies.
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { URL } = require('url');
const { scan, writeCatalog, CATALOG_PATH, GAME: GAME_PATH, STAGING, walkFiles } = require('./scanner');

const PORT = Number(process.env.PORT || 4173);
const HOST = '127.0.0.1';
const APP_DIR = __dirname;
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const DATA_DIR = process.env.CP2077_DATA_DIR || path.join(APP_DIR, 'data');
const APP_VERSION = (() => {
  try { return String(JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version || ''); }
  catch { return ''; }
})();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

let catalog = null;
let catalogMtime = 0;

function loadCatalog() {
  // Pick up a catalog written by `node scanner.js` without restarting the server.
  if (fs.existsSync(CATALOG_PATH)) {
    const mtime = fs.statSync(CATALOG_PATH).mtimeMs;
    if (catalog && mtime === catalogMtime) return catalog;
    catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
    catalogMtime = mtime;
    if (!catalog.fixpack) {
      // Catalog from an older app version (e.g. upgrade keeps %APPDATA% data):
      // regenerate so new tabs/exports have the fields they expect.
      console.log('[server] catalog predates Fix & Order schema, regenerating...');
      catalog = scan();
      writeCatalog(catalog);
      catalogMtime = fs.statSync(CATALOG_PATH).mtimeMs;
    }
    return catalog;
  }
  if (catalog) return catalog;
  console.log('[server] no catalog found, running initial scan...');
  try {
    catalog = scan();
    writeCatalog(catalog);
    catalogMtime = fs.statSync(CATALOG_PATH).mtimeMs;
  } catch (err) {
    console.log('[server] initial scan failed (setup needed):', err.message);
    catalog = emptyCatalogStub(err.message);
    catalogMtime = 0;
  }
  return catalog;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

function sendJson(res, status, value) {
  send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json; charset=utf-8' });
}

function escapeCsv(value) {
  const s = String(value == null ? '' : value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csv(rows) {
  return rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n') + '\r\n';
}

function markdownTable(headers, rows) {
  const esc = (v) => String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`),
  ].join('\n');
}


// ---------------------------------------------------------------------------
// Fix & Order pack: snapshots, diffs, quarantine, fix-plan export
// ---------------------------------------------------------------------------

const { execFile } = require('child_process');
const SNAPSHOT_DIR = path.join(DATA_DIR, 'snapshots');
const QUARANTINE_DIR = path.join(DATA_DIR, 'quarantine');

function snapshotFromCatalog(c, name) {
  const mods = {};
  for (const m of c.mods) {
    mods[m.folder] = {
      name: m.name, modId: m.modId, active: m.active,
      deployedFiles: m.deployedFiles, tier: m.tier,
    };
  }
  const frameworks = {};
  for (const f of c.health.frameworks) frameworks[f.key] = f.status;
  const collisions = {};
  for (const col of c.collisions) collisions[col.rel] = col.winner || '';
  return {
    id: `${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 6)}`,
    name: name || `Snapshot ${new Date().toLocaleString()}`,
    createdAt: new Date().toISOString(),
    generatedAt: c.generatedAt,
    counts: {
      total: c.counts.total, active: c.counts.active, inactive: c.counts.inactive,
      deployedFiles: c.counts.deployedFiles, collisions: c.counts.collisions,
    },
    mods,
    redmodOrder: (c.redmod.rows || []).map((r) => r.folder),
    collisions,
    frameworks,
  };
}

function listSnapshots() {
  try {
    return fs.readdirSync(SNAPSHOT_DIR)
      .filter((n) => n.endsWith('.json'))
      .map((n) => {
        try { return JSON.parse(fs.readFileSync(path.join(SNAPSHOT_DIR, n), 'utf8')); }
        catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .map((s) => ({ id: s.id, name: s.name, createdAt: s.createdAt, counts: s.counts }));
  } catch { return []; }
}

function loadSnapshot(id) {
  if (!/^[A-Za-z0-9._-]+$/.test(String(id || ''))) return null;
  const file = path.join(SNAPSHOT_DIR, `${id}.json`);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function diffSnapshots(a, b) {
  const added = [];
  const removed = [];
  const activated = [];
  const deactivated = [];
  const tierChanged = [];
  const deployedDelta = [];
  for (const folder of Object.keys(b.mods)) {
    const to = b.mods[folder];
    const from = a.mods[folder];
    if (!from) { added.push({ folder, ...to }); continue; }
    if (!from.active && to.active) activated.push({ folder, name: to.name });
    if (from.active && !to.active) deactivated.push({ folder, name: to.name });
    if (from.tier !== to.tier) tierChanged.push({ folder, name: to.name, from: from.tier, to: to.tier });
    if (from.deployedFiles !== to.deployedFiles) {
      deployedDelta.push({ folder, name: to.name, from: from.deployedFiles, to: to.deployedFiles });
    }
  }
  for (const folder of Object.keys(a.mods)) {
    if (!b.mods[folder]) removed.push({ folder, ...a.mods[folder] });
  }
  const fromPos = new Map((a.redmodOrder || []).map((f, i) => [f, i]));
  const redmodMoved = [];
  (b.redmodOrder || []).forEach((folder, i) => {
    if (fromPos.has(folder) && fromPos.get(folder) !== i) {
      redmodMoved.push({ folder, from: fromPos.get(folder), to: i });
    }
  });
  const collisionsNew = Object.keys(b.collisions).filter((r) => !(r in a.collisions));
  const collisionsRemoved = Object.keys(a.collisions).filter((r) => !(r in b.collisions));
  const winnerChanged = Object.keys(b.collisions)
    .filter((r) => r in a.collisions && a.collisions[r] !== b.collisions[r])
    .map((r) => ({ rel: r, from: a.collisions[r], to: b.collisions[r] }));
  const frameworksChanged = Object.keys(b.frameworks)
    .filter((k) => a.frameworks[k] && a.frameworks[k] !== b.frameworks[k])
    .map((k) => ({ key: k, from: a.frameworks[k], to: b.frameworks[k] }));
  return {
    from: { id: a.id, name: a.name, createdAt: a.createdAt, counts: a.counts },
    to: { id: b.id, name: b.name, createdAt: b.createdAt, counts: b.counts },
    added, removed, activated, deactivated, tierChanged, deployedDelta,
    redmodMoved, collisionsNew, collisionsRemoved, winnerChanged, frameworksChanged,
  };
}

function isGameRunning() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false);
    execFile('tasklist', ['/FI', 'IMAGENAME eq Cyberpunk2077.exe', '/FO', 'CSV', '/NH'], (err, stdout) => {
      if (err) return resolve(false);
      resolve(/Cyberpunk2077\.exe/i.test(String(stdout || '')));
    });
  });
}

function movePath(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
    return;
  } catch (err) {
    if (!err || err.code !== 'EXDEV') throw err;
  }
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  } else {
    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
  }
}

function quarantineItems(catalog, items) {
  const allow = new Map();
  for (const cand of catalog.fixpack.quarantineCandidates || []) {
    allow.set(cand.path.replace(/\\/g, '/').toLowerCase(), cand);
  }
  const clean = [];
  const rejected = [];
  for (const raw of items || []) {
    const rel = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const cand = allow.get(rel.toLowerCase());
    if (!cand) { rejected.push(raw); continue; }
    const src = path.resolve(GAME_PATH, cand.path.replace(/\//g, path.sep));
    if (!src.startsWith(path.resolve(GAME_PATH) + path.sep)) { rejected.push(raw); continue; }
    if (!fs.existsSync(src)) { rejected.push(raw); continue; }
    const st = fs.statSync(src);
    if (cand.kind === 'empty-redmod' && !st.isDirectory()) { rejected.push(raw); continue; }
    if (cand.kind === 'cet-leftover' && !st.isFile()) { rejected.push(raw); continue; }
    clean.push({ rel: cand.path, kind: cand.kind, label: cand.label, src });
  }
  if (!clean.length) return { moved: [], rejected, id: null };
  const id = `quar-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const destRoot = path.join(QUARANTINE_DIR, id);
  const moved = [];
  for (const item of clean) {
    const dest = path.join(destRoot, item.rel.replace(/\//g, path.sep));
    if (fs.existsSync(dest)) throw new Error(`quarantine destination already exists: ${item.rel}`);
    movePath(item.src, dest);
    moved.push({ rel: item.rel, kind: item.kind, label: item.label });
  }
  fs.mkdirSync(destRoot, { recursive: true });
  fs.writeFileSync(path.join(destRoot, 'manifest.json'), JSON.stringify({
    id, createdAt: new Date().toISOString(), moved, restoredAt: null,
  }, null, 2), 'utf8');
  return { id, moved, rejected };
}

function listQuarantines() {
  const out = [];
  try {
    for (const name of fs.readdirSync(QUARANTINE_DIR)) {
      const manifest = path.join(QUARANTINE_DIR, name, 'manifest.json');
      if (!fs.existsSync(manifest)) continue;
      try { out.push(JSON.parse(fs.readFileSync(manifest, 'utf8'))); } catch { /* ignore */ }
    }
  } catch { /* none yet */ }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function restoreQuarantine(id) {
  if (!/^quar-[A-Za-z0-9._-]+$/.test(String(id || '')) ) throw new Error('invalid quarantine id');
  const root = path.join(QUARANTINE_DIR, id);
  const manifestPath = path.join(root, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error('quarantine not found');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.restoredAt) throw new Error('quarantine already restored');
  const restored = [];
  for (const item of manifest.moved || []) {
    const src = path.join(root, item.rel.replace(/\//g, path.sep));
    const dest = path.resolve(GAME_PATH, item.rel.replace(/\//g, path.sep));
    if (!dest.startsWith(path.resolve(GAME_PATH) + path.sep)) throw new Error(`unsafe path: ${item.rel}`);
    if (fs.existsSync(dest)) throw new Error(`destination already exists: ${item.rel}`);
    if (!fs.existsSync(src)) throw new Error(`quarantined item missing: ${item.rel}`);
    movePath(src, dest);
    restored.push(item.rel);
  }
  manifest.restoredAt = new Date().toISOString();
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return { id, restored };
}

function readBodyJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) { reject(new Error('request too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new Error('invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function buildFixPlanMarkdown(c) {
  const f = c.fixpack;
  if (!f) return '# Fix & Order plan\n\nCatalog predates the Fix & Order pack. Click Rescan in the app, then export again.\n';
  const lines = [];
  lines.push('# Fix & Order plan');
  lines.push('');
  lines.push(`Generated: ${c.generatedAt} · Game ${c.gameVersion} · Profile \`${c.profile}\``);
  lines.push('Nothing here modifies Vortex automatically. Apply Vortex steps in the Vortex UI with the game closed, then Deploy.');
  lines.push('');
  lines.push('## Launch readiness');
  lines.push('');
  lines.push(markdownTable(['Check', 'Status', 'Detail'], f.readiness.map((r) => [r.label, r.status, r.detail])));
  lines.push('');
  lines.push('## Ordered steps');
  lines.push('');
  lines.push(markdownTable(['#', 'Priority', 'Step', 'Action via'], f.steps.map((s) => [
    s.order, s.priority, `${s.title} — ${s.detail}`, s.action,
  ])));
  lines.push('');
  if (f.duplicates.length) {
    lines.push('## Duplicate installs');
    lines.push('');
    lines.push(markdownTable(['Nexus', 'Mod', 'Copies', 'Suggested keep'], f.duplicates.map((d) => [
      d.modId, d.name, d.copies.map((x) => x.folder).join('; '), d.keepFolder,
    ])));
    lines.push('');
  }
  const syncRows = []
    .concat(f.sync.enabledNotDeployed.map((m) => [m.name, m.modId, 'enabled, not deployed']))
    .concat(f.sync.disabledButActive.map((m) => [m.name, m.modId, 'disabled in backup, but active']))
    .concat(f.sync.presentOnly.map((m) => [m.name, m.modId, 'present in game, no deployment entry']));
  if (syncRows.length) {
    lines.push('## Sync mismatches (backup flags vs live deployment)');
    lines.push('');
    lines.push(markdownTable(['Mod', 'Nexus', 'Issue'], syncRows));
    lines.push('');
  }
  if (f.logs.length) {
    lines.push('## Log errors (newest logs)');
    lines.push('');
    lines.push(markdownTable(['Source', 'Error lines', 'Matched mod', 'File'], f.logs.slice(0, 12).map((l) => [
      l.source, l.errorLines, l.matchedMod ? l.matchedMod.name : '-', l.file,
    ])));
    lines.push('');
  }
  lines.push('## Notes');
  lines.push('');
  lines.push('- Quarantine candidates and the quarantine tool in the app are reversible with a manifest.');
  lines.push('- Dependency inference is heuristic (framework by file type + requirements text); confirm on Nexus before removing anything.');
  lines.push('');
  return lines.join('\n');
}


// ---------------------------------------------------------------------------
// Vortex-free deploy kit: manifest of the exact Vortex deployment, replayable
// by deploykit/install.ps1. Winners are already resolved by the deployment
// manifest (one entry per destination path).
// ---------------------------------------------------------------------------

const DEPLOYKIT_DIR = path.join(APP_DIR, 'deploykit');
const STAGING_PATH = STAGING;
let deployCache = { mtime: 0, manifest: null };

const PRIORITY_FILE = path.join(DATA_DIR, 'priority-order.json');
function readPriorityFile() {
  return readJsonFile(PRIORITY_FILE, null);
}
function effectivePriorityOrder(catalog) {
  const folders = (catalog.mods || []).map((m) => m.folder);
  const saved = readPriorityFile();
  if (saved && Array.isArray(saved.folders) && saved.folders.length) {
    const byLower = new Map(folders.map((f) => [f.toLowerCase(), f]));
    const ordered = [];
    for (const f of saved.folders) {
      const real = byLower.get(String(f).toLowerCase());
      if (real && !ordered.includes(real)) ordered.push(real);
    }
    for (const f of folders) if (!ordered.includes(f)) ordered.push(f);
    return { folders: ordered, source: 'app', savedAt: saved.savedAt || '' };
  }
  return { folders, source: 'default', savedAt: '' };
}

function buildDeployManifest(catalog) {
  const prio = readPriorityFile();
  const hasDeploymentFile = fs.existsSync(path.join(GAME_PATH, 'vortex.deployment.json'));
  if ((prio && Array.isArray(prio.folders) && prio.folders.length) || !hasDeploymentFile) {
    // App priority order wins: replay staging in list order, later entries
    // overwrite earlier ones for the same game path (like Vortex priority).
    const { folders } = effectivePriorityOrder(catalog);
    const active = new Set((catalog.mods || []).filter((m) => hasDeploymentFile ? m.active : m.stagedFiles > 0).map((m) => m.folder));
    const byPath = new Map();
    let bytes = 0;
    for (const folder of folders) {
      if (!active.has(folder)) continue;
      for (const relRaw of walkFiles(path.join(STAGING, folder), { skipMarker: true })) {
        const rel = relRaw.replace(/\\/g, '/');
        let size = 0;
        try { size = fs.statSync(path.join(STAGING, folder, rel.replace(/\//g, path.sep))).size; } catch { continue; }
        byPath.set(rel.toLowerCase(), { p: rel, s: folder, b: size });
      }
    }
    const entries = [...byPath.values()].sort((a, b) => a.p.localeCompare(b.p));
    for (const e of entries) bytes += e.b;
    return {
      format: 'night-city-deploy-manifest',
      formatVersion: 1,
      generatedAt: new Date().toISOString(),
      profile: catalog ? catalog.profile : '',
      gamePathDefault: GAME_PATH,
      stagingPathDefault: STAGING,
      winnerSource: 'app-priority',
      prioritySavedAt: prio.savedAt || '',
      summary: {
        entries: entries.length,
        sources: new Set(entries.map((e) => e.s)).size,
        bytes,
        missingInStaging: 0,
        winnerSource: prio && Array.isArray(prio.folders) && prio.folders.length ? 'app-priority' : 'staging-collection',
        prioritySavedAt: (prio && prio.savedAt) || '',
      },
      entries,
    };
  }
  const deploymentPath = path.join(GAME_PATH, 'vortex.deployment.json');
  const deployment = JSON.parse(fs.readFileSync(deploymentPath, 'utf8'));
  const excluded = new Set(readExcludedMods());
  const excludedSources = new Set();
  let excludedEntries = 0;
  const entries = [];
  let missing = 0;
  let bytes = 0;
  const sources = new Set();
  for (const f of deployment.files || []) {
    const rel = String(f.relPath || '').replace(/\\/g, '/');
    const source = String(f.source || '');
    if (!rel || !source) continue;
    if (excluded.has(source)) { excludedEntries += 1; excludedSources.add(source); continue; }
    let size = 0;
    try { size = fs.statSync(path.join(STAGING_PATH, source, rel.replace(/\//g, path.sep))).size; }
    catch { missing += 1; }
    bytes += size;
    sources.add(source);
    entries.push({ p: rel, s: source, b: size });
  }
  entries.sort((a, b) => a.p.localeCompare(b.p));
  return {
    format: 'night-city-deploy-manifest',
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    profile: catalog ? catalog.profile : '',
    gamePathDefault: GAME_PATH,
    stagingPathDefault: STAGING_PATH,
    summary: {
      entries: entries.length,
      sources: sources.size,
      bytes,
      missingInStaging: missing,
      winnerSource: 'deployment',
      excludedEntries,
      excludedSources: excludedSources.size,
    },
    entries,
  };
}

function getDeployManifest(catalog) {
  const deploymentPath = path.join(GAME_PATH, 'vortex.deployment.json');
  let mtime = 0;
  let settingsMtime = 0;
  let priorityMtime = 0;
  try { mtime = fs.statSync(deploymentPath).mtimeMs; } catch { /* ignore */ }
  try { settingsMtime = fs.statSync(NEXUS_SETTINGS_FILE).mtimeMs; } catch { /* ignore */ }
  try { priorityMtime = fs.statSync(PRIORITY_FILE).mtimeMs; } catch { /* ignore */ }
  if (deployCache.manifest && deployCache.mtime === mtime && deployCache.settingsMtime === settingsMtime && deployCache.priorityMtime === priorityMtime) return deployCache.manifest;
  const manifest = buildDeployManifest(catalog);
  deployCache = { mtime, settingsMtime, priorityMtime, manifest };
  return manifest;
}

function deployDryRun(catalog) {
  const manifest = getDeployManifest(catalog);
  let create = 0;
  let overwrite = 0;
  let alreadyDeployed = 0;
  let missingSource = 0;
  let bytesToWrite = 0;
  for (const e of manifest.entries) {
    const src = path.join(STAGING_PATH, e.s, e.p.replace(/\//g, path.sep));
    const dst = path.join(GAME_PATH, e.p.replace(/\//g, path.sep));
    let srcStat = null;
    try { srcStat = fs.statSync(src); } catch { /* missing */ }
    if (!srcStat) { missingSource += 1; continue; }
    let dstStat = null;
    try { dstStat = fs.statSync(dst); } catch { /* absent */ }
    if (!dstStat) { create += 1; bytesToWrite += e.b; continue; }
    const sameInode = srcStat.ino && dstStat.ino && srcStat.ino === dstStat.ino && srcStat.dev === dstStat.dev;
    if (sameInode) { alreadyDeployed += 1; continue; }
    overwrite += 1;
    bytesToWrite += e.b;
  }
  return {
    generatedAt: manifest.generatedAt,
    entries: manifest.entries.length,
    sources: manifest.summary.sources,
    bytes: manifest.summary.bytes,
    missingInStaging: missingSource,
    create,
    overwrite,
    alreadyDeployed,
    bytesToWrite,
    gamePath: GAME_PATH,
    stagingPath: STAGING_PATH,
  };
}

// Minimal store-only ZIP writer (no compression, no dependencies).
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function buildZipStore(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(0, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}

function buildDeployKitZip(catalog) {
  const manifest = getDeployManifest(catalog);
  const readKit = (name) => fs.readFileSync(path.join(DEPLOYKIT_DIR, name));
  return buildZipStore([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest), 'utf8') },
    { name: 'load-order.json', data: Buffer.from(JSON.stringify(effectiveRedmodExport(catalog), null, 2), 'utf8') },
    { name: 'install.ps1', data: readKit('install.ps1') },
    { name: 'undo.ps1', data: readKit('undo.ps1') },
    { name: 'README-deploy.txt', data: readKit('README-deploy.txt') },
  ]);
}


// ---------------------------------------------------------------------------
// Direct REDmod ordering + Nexus collection downloading (v1.3)
// ---------------------------------------------------------------------------

const REDMOD_ORDER_FILE = path.join(DATA_DIR, 'redmod-order.json');
const NEXUS_SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const NEXUS_DOWNLOAD_DIR = path.join(DATA_DIR, 'downloads');
const NEXUS_COLLECTION_DIR = path.join(DATA_DIR, 'collection');

function readJsonFile(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; }
}
function writeJsonFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
}

function populatedRedmodFolders(catalog) {
  return (catalog.redmod.rows || []).map((r) => r.folder);
}

function readRedmodOverride() {
  const data = readJsonFile(REDMOD_ORDER_FILE, null);
  if (!data || !Array.isArray(data.folders)) return null;
  return data;
}

function effectiveRedmodOrder(catalog) {
  const populated = populatedRedmodFolders(catalog);
  const override = readRedmodOverride();
  if (override) {
    const set = new Set(override.folders.map((f) => String(f).toLowerCase()));
    const popSet = new Set(populated.map((f) => f.toLowerCase()));
    if (set.size === popSet.size && [...popSet].every((f) => set.has(f))) {
      return { folders: override.folders.slice(), source: 'app', savedAt: override.savedAt || '' };
    }
  }
  return { folders: populated.slice(), source: 'vortex', savedAt: '' };
}

function effectiveRedmodExport(catalog) {
  const base = catalog.redmod.export;
  const byFolder = new Map();
  for (const e of base.entriesInOrderWithEarlierWinning || []) {
    const folder = String(e.redmodPath || '').split('\\').pop();
    byFolder.set(folder.toLowerCase(), e);
  }
  const { folders, source } = effectiveRedmodOrder(catalog);
  const entries = folders.map((f) => byFolder.get(String(f).toLowerCase())).filter(Boolean);
  return {
    ...base,
    generatedAt: new Date().toISOString(),
    orderSource: source,
    entriesInOrderWithEarlierWinning: entries,
  };
}

function writeLoadOrderToGame(catalog, folders) {
  const byFolder = new Map();
  for (const e of catalog.redmod.export.entriesInOrderWithEarlierWinning || []) {
    byFolder.set(String(e.redmodPath || '').split('\\').pop().toLowerCase(), e);
  }
  const entries = folders.map((f) => byFolder.get(String(f).toLowerCase())).filter(Boolean);
  if (entries.length !== folders.length) throw new Error('order contains unknown REDmod folders');
  const payload = {
    loadOrderFormatVersion: '1.0.0',
    ownerVortexProfileId: catalog.profile,
    generatedAt: new Date().toISOString(),
    entriesInOrderWithEarlierWinning: entries,
  };
  const dir = path.join(GAME_PATH, 'V2077', 'Load Order');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `V2077-load-order-${catalog.profile}.json`);
  let backup = null;
  if (fs.existsSync(target)) {
    backup = `${target}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.copyFileSync(target, backup);
  }
  writeJsonFile(target, payload);
  return { written: target, backup };
}

async function saveRedmodOrder(catalog, folders) {
  if (await isGameRunning()) {
    const err = new Error('Cyberpunk 2077 is running. Close the game before changing the load order.');
    err.status = 409;
    throw err;
  }
  const populated = populatedRedmodFolders(catalog);
  const clean = (folders || []).map((f) => String(f));
  const popSet = new Set(populated.map((f) => f.toLowerCase()));
  const cleanSet = new Set(clean.map((f) => f.toLowerCase()));
  if (clean.length !== populated.length || cleanSet.size !== popSet.size || ![...popSet].every((f) => cleanSet.has(f))) {
    const err = new Error('order must list every populated REDmod folder exactly once');
    err.status = 400;
    throw err;
  }
  // Normalise casing to the on-disk folder names.
  const byLower = new Map(populated.map((f) => [f.toLowerCase(), f]));
  const ordered = clean.map((f) => byLower.get(f.toLowerCase()));
  const result = writeLoadOrderToGame(catalog, ordered);
  writeJsonFile(REDMOD_ORDER_FILE, { folders: ordered, savedAt: new Date().toISOString() });
  return { ok: true, ...result, count: ordered.length, order: ordered };
}

async function resetRedmodOrder(catalog) {
  if (await isGameRunning()) {
    const err = new Error('Cyberpunk 2077 is running. Close the game before changing the load order.');
    err.status = 409;
    throw err;
  }
  try { fs.unlinkSync(REDMOD_ORDER_FILE); } catch { /* none */ }
  const result = writeLoadOrderToGame(catalog, populatedRedmodFolders(catalog));
  return { ok: true, ...result, order: populatedRedmodFolders(catalog) };
}

// --- Nexus downloader -------------------------------------------------------

// ---------------------------------------------------------------------------
// Nexus OAuth 2.0 (Authorization Code + PKCE, public client)
//
// Nexus's API Acceptable Use Policy (help.nexusmods.com/article/114) does not
// allow public apps to ask users for personal API keys. Overload signs in the
// same way Vortex does: Authorization Code + PKCE (RFC 7636 S256), a loopback
// redirect (RFC 8252) and no client secret. Tokens stay on this PC (encrypted
// through Electron safeStorage / Windows DPAPI when available) and are sent
// only to Nexus when the user triggers an action.
// ---------------------------------------------------------------------------

const NEXUS_OAUTH_BASE = String(process.env.OVERLOAD_OAUTH_BASE || 'https://users.nexusmods.com/oauth').replace(/\/+$/, '');
const NEXUS_OAUTH_AUTHORIZE_URL = `${NEXUS_OAUTH_BASE}/authorize`;
const NEXUS_OAUTH_TOKEN_URL = `${NEXUS_OAUTH_BASE}/token`;
const NEXUS_OAUTH_REVOKE_URL = `${NEXUS_OAUTH_BASE}/revoke`;
const NEXUS_OAUTH_JWKS_URL = `${NEXUS_OAUTH_BASE}/discovery/keys`;
// Registered public OAuth client for Overload (issued by Nexus Mods support).
// OVERLOAD_OAUTH_CLIENT_ID / OVERLOAD_OAUTH_REDIRECT_URI exist for local testing.
const NEXUS_OAUTH_CLIENT_ID = String(process.env.OVERLOAD_OAUTH_CLIENT_ID || 'overload_loopback').trim();
// Until Nexus issues the registered Client ID, the placeholder keeps the login
// server from rejecting users with a raw "unknown client" error page.
const NEXUS_OAUTH_CLIENT_READY = Boolean(NEXUS_OAUTH_CLIENT_ID) && NEXUS_OAUTH_CLIENT_ID !== 'overload_loopback';
const NEXUS_OAUTH_SCOPES = String(process.env.OVERLOAD_OAUTH_SCOPES || 'openid profile email').trim();
const NEXUS_OAUTH_REDIRECT_URI = String(process.env.OVERLOAD_OAUTH_REDIRECT_URI || 'http://127.0.0.1:41400/oauth/callback').trim();
const NEXUS_APP_NAME = 'Overload';

let nexusOAuthTokens; // undefined = not loaded yet, null = signed out
let nexusRefreshPromise = null;
let nexusPendingAuth = null; // { state, verifier, redirectUri, createdAt }
let nexusOAuthLastError = '';
let nexusOAuthLastSuccessAt = '';
let nexusOAuthServer = null;
let nexusOAuthServerTarget = '';
let nexusJwksCache = { at: 0, keys: [] };

// In the Electron desktop app this module runs in the main process, so
// safeStorage (DPAPI on Windows) is available. Under plain `node server.js`
// (dev/web mode) tokens are stored in the local settings file unencrypted.
function electronSafeStorage() {
  try {
    const electron = require('electron');
    if (electron && electron.safeStorage && typeof electron.safeStorage.isEncryptionAvailable === 'function'
      && electron.safeStorage.isEncryptionAvailable()) {
      return electron.safeStorage;
    }
  } catch { /* not running inside Electron */ }
  return null;
}

function normalizeNexusTokens(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const accessToken = String(raw.accessToken || raw.access_token || '');
  const refreshToken = String(raw.refreshToken || raw.refresh_token || '');
  if (!accessToken && !refreshToken) return null;
  return {
    accessToken,
    refreshToken,
    tokenType: String(raw.tokenType || raw.token_type || 'Bearer'),
    scope: String(raw.scope || ''),
    expiresAt: Number(raw.expiresAt || 0),
    signedInAt: String(raw.signedInAt || new Date().toISOString()),
    user: raw.user && typeof raw.user === 'object' ? raw.user : null,
  };
}

function readNexusTokens() {
  if (nexusOAuthTokens !== undefined) return nexusOAuthTokens;
  let tokens = null;
  let wasPlaintext = false;
  try {
    const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
    if (settings.nexusOAuthEncrypted) {
      const ss = electronSafeStorage();
      if (ss) {
        try { tokens = JSON.parse(ss.decryptString(Buffer.from(String(settings.nexusOAuthEncrypted), 'base64'))); }
        catch { tokens = null; }
      }
    } else if (settings.nexusOAuth && typeof settings.nexusOAuth === 'object') {
      tokens = normalizeNexusTokens(settings.nexusOAuth);
      wasPlaintext = true;
    }
  } catch { tokens = null; }
  nexusOAuthTokens = normalizeNexusTokens(tokens);
  // Upgrade a plaintext token store to OS-encrypted storage when available.
  if (wasPlaintext && nexusOAuthTokens && electronSafeStorage()) {
    try { saveNexusTokens(nexusOAuthTokens); } catch { /* best-effort */ }
  }
  return nexusOAuthTokens;
}

function saveNexusTokens(tokens) {
  const normalized = normalizeNexusTokens(tokens);
  nexusOAuthTokens = normalized;
  const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
  delete settings.nexusApiKey;
  delete settings.nexusApiKeyEncrypted;
  delete settings.nexusOAuth;
  delete settings.nexusOAuthEncrypted;
  if (normalized) {
    const ss = electronSafeStorage();
    if (ss) settings.nexusOAuthEncrypted = ss.encryptString(JSON.stringify(normalized)).toString('base64');
    else settings.nexusOAuth = normalized;
  }
  writeJsonFile(NEXUS_SETTINGS_FILE, settings);
}

function clearNexusTokens() {
  saveNexusTokens(null);
}

// Old versions asked users to paste a personal Nexus API key. Remove any
// legacy key material so only the OAuth token store remains.
function stripLegacyNexusKey() {
  try {
    const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
    let changed = false;
    if ('nexusApiKey' in settings) { delete settings.nexusApiKey; changed = true; }
    if ('nexusApiKeyEncrypted' in settings) { delete settings.nexusApiKeyEncrypted; changed = true; }
    if (changed) writeJsonFile(NEXUS_SETTINGS_FILE, settings);
  } catch { /* best-effort */ }
  try { delete process.env.__NCA_NEXUS_KEY; } catch { /* ignore */ }
}
stripLegacyNexusKey();

function nexusSignedIn() {
  const tokens = readNexusTokens();
  return Boolean(tokens && (tokens.accessToken || tokens.refreshToken));
}

function decodeJwtJson(segment) {
  try {
    return JSON.parse(Buffer.from(String(segment || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch { return null; }
}

async function verifyNexusAccessToken(jwt) {
  const parts = String(jwt || '').split('.');
  if (parts.length !== 3) throw new Error('Nexus returned an unexpected access token format');
  const header = decodeJwtJson(parts[0]);
  const payload = decodeJwtJson(parts[1]);
  if (!header || !payload) throw new Error('Nexus returned an unreadable access token');
  if (header.alg !== 'RS256') throw new Error(`Nexus access token uses an unexpected algorithm (${header.alg || 'none'})`);
  if (!nexusJwksCache.keys.length || Date.now() - nexusJwksCache.at > 60 * 60 * 1000) {
    const res = await fetch(NEXUS_OAUTH_JWKS_URL, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`could not fetch Nexus signing keys (${res.status})`);
    const data = await res.json().catch(() => ({}));
    nexusJwksCache = { at: Date.now(), keys: Array.isArray(data.keys) ? data.keys : [] };
  }
  const candidates = nexusJwksCache.keys.filter((k) => k && k.kty === 'RSA' && (!header.kid || k.kid === header.kid));
  if (!candidates.length) throw new Error('Nexus signing key for this token was not found');
  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`);
  const sig = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  let valid = false;
  for (const jwk of candidates) {
    try {
      const key = crypto.createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
      if (crypto.verify('RSA-SHA256', signingInput, key, sig)) { valid = true; break; }
    } catch { /* try the next key */ }
  }
  if (!valid) throw new Error('Nexus access token signature verification failed');
  return payload;
}

function nexusUserFromPayload(payload, fallback) {
  const u = (payload && payload.user && typeof payload.user === 'object') ? payload.user : (payload || {});
  const roles = Array.isArray(u.membership_roles) ? u.membership_roles.map(String) : [];
  const prev = fallback || {};
  return {
    id: String(u.id || (payload && payload.sub) || prev.id || ''),
    username: String(u.username || u.name || prev.username || ''),
    premium: roles.includes('premium') || roles.includes('lifetimepremium') || Boolean(prev.premium),
    roles,
  };
}

async function nexusTokensFromResponse(data, previous) {
  const accessToken = String((data && data.access_token) || '');
  if (!accessToken) throw new Error('Nexus did not return an access token');
  const payload = await verifyNexusAccessToken(accessToken);
  const user = nexusUserFromPayload(payload, previous && previous.user);
  const expiresIn = Number(data.expires_in) || 0;
  return normalizeNexusTokens({
    accessToken,
    refreshToken: String(data.refresh_token || (previous && previous.refreshToken) || ''),
    tokenType: String(data.token_type || 'Bearer'),
    scope: String(data.scope || (previous && previous.scope) || ''),
    expiresAt: expiresIn > 0 ? Date.now() + expiresIn * 1000 : Date.now() + 60 * 60 * 1000,
    signedInAt: (previous && previous.signedInAt) || new Date().toISOString(),
    user,
  });
}

async function getNexusAccessToken(options = {}) {
  const tokens = readNexusTokens();
  if (!tokens) return null;
  const stillValid = Boolean(tokens.accessToken && tokens.expiresAt && Date.now() < tokens.expiresAt - 60 * 1000);
  if (!options.force && stillValid) return tokens.accessToken;
  if (!tokens.refreshToken) {
    return (tokens.accessToken && (!tokens.expiresAt || Date.now() < tokens.expiresAt)) ? tokens.accessToken : null;
  }
  if (nexusRefreshPromise) return nexusRefreshPromise;
  nexusRefreshPromise = (async () => {
    try {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: NEXUS_OAUTH_CLIENT_ID,
        refresh_token: tokens.refreshToken,
      });
      const res = await fetch(NEXUS_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) {
          clearNexusTokens();
          nexusOAuthLastError = 'Your Nexus sign-in expired or was revoked — sign in again.';
          return null;
        }
        throw new Error(`Nexus token refresh failed (${res.status})`);
      }
      const next = await nexusTokensFromResponse(data, tokens);
      saveNexusTokens(next);
      return next.accessToken;
    } finally {
      nexusRefreshPromise = null;
    }
  })();
  return nexusRefreshPromise;
}

async function nexusAuthHeaders(extra = {}) {
  const token = await getNexusAccessToken();
  const headers = {
    'Application-Name': NEXUS_APP_NAME,
    'Application-Version': APP_VERSION || '0.0.0',
    Accept: 'application/json',
    ...extra,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function nexusApiFetch(url, extraHeaders = {}, retryOn401 = true) {
  const res = await fetch(url, { headers: await nexusAuthHeaders(extraHeaders) });
  if (res.status === 401 && retryOn401) {
    const refreshed = await getNexusAccessToken({ force: true }).catch(() => null);
    if (refreshed) return fetch(url, { headers: await nexusAuthHeaders(extraHeaders) });
  }
  return res;
}

function nexusHttpError(res, what) {
  if (res.status === 401 || res.status === 403) {
    return new Error('Nexus sign-in is missing or expired — sign in again in the Updates tab');
  }
  return new Error(`Nexus API ${res.status} (${what})`);
}

function oauthHtml(title, message, ok) {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const accent = ok ? '#1de9b6' : '#ff4d6d';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} — Overload</title>
<style>html,body{margin:0;height:100%;background:#070910;color:#e8f6ff;font-family:"Segoe UI",Arial,sans-serif;display:flex;align-items:center;justify-content:center}main{max-width:560px;padding:32px;text-align:center;border:1px solid ${accent};border-radius:14px;background:#0d1119;box-shadow:0 0 40px ${ok ? 'rgba(29,233,182,.25)' : 'rgba(255,77,109,.25)'}}h1{font-size:20px;letter-spacing:.06em;text-transform:uppercase;margin:0 0 12px;color:${accent}}p{line-height:1.6;margin:0;color:#a9b8c9}</style></head>
<body><main><h1>${esc(title)}</h1><p>${esc(message)}</p></main></body></html>`;
}

function handleNexusOAuthCallback(req, res) {
  const sendPage = (status, title, message, ok) => {
    try {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(oauthHtml(title, message, ok));
    } catch { /* client went away */ }
  };
  if (req.method !== 'GET') return sendPage(405, 'Method not allowed', 'Open the sign-in link from Overload again.', false);
  let parsed;
  try { parsed = new URL(req.url, 'http://127.0.0.1'); } catch { return sendPage(400, 'Bad request', 'Invalid callback URL.', false); }
  let expectedPath = '/oauth/callback';
  try { expectedPath = new URL(NEXUS_OAUTH_REDIRECT_URI).pathname; } catch { /* keep default */ }
  if (parsed.pathname !== expectedPath) return sendPage(404, 'Not found', 'This is not the Overload sign-in callback.', false);

  const pending = nexusPendingAuth;
  const state = parsed.searchParams.get('state') || '';
  const error = parsed.searchParams.get('error') || '';
  const errorDescription = parsed.searchParams.get('error_description') || '';
  if (error) {
    if (pending && state && state !== pending.state) {
      return sendPage(400, 'Sign-in failed', 'The sign-in response did not match this Overload session. Start sign-in again from Overload.', false);
    }
    nexusPendingAuth = null;
    nexusOAuthLastError = `Nexus sign-in was cancelled or denied${errorDescription ? `: ${errorDescription}` : ` (${error})`}.`;
    return sendPage(200, 'Sign-in cancelled', 'No access was granted. Close this tab and return to Overload.', false);
  }
  if (!pending || !state || state !== pending.state || Date.now() - pending.createdAt > 10 * 60 * 1000) {
    return sendPage(400, 'Sign-in link expired', 'This sign-in link is invalid or has expired. Close this tab, return to Overload and press Sign in with Nexus again.', false);
  }
  const code = parsed.searchParams.get('code') || '';
  if (!code) return sendPage(400, 'Sign-in failed', 'Nexus did not return an authorization code. Close this tab and try again from Overload.', false);
  // The authorization code is single-use: consume the pending attempt now.
  nexusPendingAuth = null;

  (async () => {
    try {
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: NEXUS_OAUTH_CLIENT_ID,
        redirect_uri: pending.redirectUri,
        code,
        code_verifier: pending.verifier,
      });
      const tokenRes = await fetch(NEXUS_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
      });
      const data = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok) {
        const detail = data.error_description || data.error || `HTTP ${tokenRes.status}`;
        nexusOAuthLastError = `Nexus sign-in failed: ${detail}`;
        return sendPage(400, 'Sign-in failed', `Nexus did not accept the sign-in (${detail}). Close this tab and try again from Overload.`, false);
      }
      const next = await nexusTokensFromResponse(data, null);
      saveNexusTokens(next);
      nexusOAuthLastError = '';
      nexusOAuthLastSuccessAt = new Date().toISOString();
      const name = next.user && next.user.username ? next.user.username : 'your Nexus account';
      sendPage(200, 'Signed in', `Overload is now signed in as ${name}. You can close this tab and return to Overload.`, true);
    } catch (err) {
      nexusOAuthLastError = `Nexus sign-in failed: ${String(err.message || err)}`;
      sendPage(500, 'Sign-in failed', `Something went wrong completing sign-in: ${String(err.message || err)}. Close this tab and try again from Overload.`, false);
    }
  })();
}

async function ensureNexusOAuthServer() {
  const redirect = new URL(NEXUS_OAUTH_REDIRECT_URI);
  if (redirect.protocol !== 'http:' || !/^(127\.0\.0\.1|localhost)$/.test(redirect.hostname)) {
    throw new Error('OAuth redirect URI must be an http:// loopback address (127.0.0.1 or localhost)');
  }
  const port = Number(redirect.port || 80);
  const target = `${redirect.hostname}:${port}`;
  if (nexusOAuthServer && nexusOAuthServerTarget === target) return;
  if (nexusOAuthServer) {
    try { nexusOAuthServer.close(); } catch { /* ignore */ }
    nexusOAuthServer = null;
    nexusOAuthServerTarget = '';
  }
  const bindHost = redirect.hostname === 'localhost' ? '127.0.0.1' : redirect.hostname;
  const server = http.createServer((req, res) => handleNexusOAuthCallback(req, res));
  await new Promise((resolve, reject) => {
    const onError = (err) => reject(new Error(`could not listen on ${redirect.hostname}:${port} for the Nexus sign-in callback (${err.code || err.message})`));
    server.once('error', onError);
    server.listen(port, bindHost, () => { server.removeListener('error', onError); resolve(); });
  });
  server.unref();
  nexusOAuthServer = server;
  nexusOAuthServerTarget = target;
}

async function startNexusOAuth() {
  if (!NEXUS_OAUTH_CLIENT_READY) {
    throw new Error('Nexus sign-in is awaiting OAuth client approval from Nexus Mods — it will be enabled in the next small update. Everything else in Overload works without signing in.');
  }
  if (!NEXUS_OAUTH_CLIENT_ID) throw new Error('Nexus OAuth client ID is not configured');
  await ensureNexusOAuthServer();
  const verifier = crypto.randomBytes(48).toString('base64url'); // 64 chars, within RFC 7636's 43–128
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const state = crypto.randomBytes(24).toString('base64url');
  nexusPendingAuth = { state, verifier, redirectUri: NEXUS_OAUTH_REDIRECT_URI, createdAt: Date.now() };
  nexusOAuthLastError = '';
  const params = new URLSearchParams({
    client_id: NEXUS_OAUTH_CLIENT_ID,
    response_type: 'code',
    scope: NEXUS_OAUTH_SCOPES,
    redirect_uri: NEXUS_OAUTH_REDIRECT_URI,
    state,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });
  return { authUrl: `${NEXUS_OAUTH_AUTHORIZE_URL}?${params.toString()}`, redirectUri: NEXUS_OAUTH_REDIRECT_URI, expiresInSeconds: 600 };
}

async function signOutNexus() {
  const tokens = readNexusTokens();
  nexusPendingAuth = null;
  nexusOAuthLastError = '';
  if (tokens) {
    const token = tokens.refreshToken || tokens.accessToken;
    try {
      await fetch(NEXUS_OAUTH_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ token, token_type_hint: tokens.refreshToken ? 'refresh_token' : 'access_token', client_id: NEXUS_OAUTH_CLIENT_ID }),
      });
    } catch { /* local sign-out still proceeds */ }
  }
  clearNexusTokens();
}

function nexusOAuthStatus() {
  const tokens = readNexusTokens();
  const pending = Boolean(nexusPendingAuth && Date.now() - nexusPendingAuth.createdAt < 10 * 60 * 1000);
  return {
    ok: true,
    signedIn: Boolean(tokens),
    user: tokens && tokens.user ? { username: tokens.user.username || '', premium: Boolean(tokens.user.premium) } : null,
    expiresAt: tokens && tokens.expiresAt ? new Date(tokens.expiresAt).toISOString() : null,
    pending,
    clientReady: NEXUS_OAUTH_CLIENT_READY,
    error: nexusOAuthLastError || '',
    lastSuccessAt: nexusOAuthLastSuccessAt || '',
  };
}

function nexusDownloadPlan(catalog) {
  const meta = readJsonFile(path.join(APP_DIR, 'data', 'nexus-meta.json'), {});
  const items = [];
  const skipped = [];
  for (const m of catalog.mods) {
    if (!m.active || !m.modId) continue;
    const info = meta[m.modId] || {};
    const fileId = info.fileId || m.fileId;
    if (!fileId) { skipped.push({ modId: m.modId, name: m.name }); continue; }
    items.push({
      modId: String(m.modId),
      fileId: String(fileId),
      version: String((m.fileVersion || m.version || info.fileVersion || '1')).replace(/\s+/g, ''),
      name: m.name,
      fileName: String(info.fileName || ''),
      homepage: m.homepage || `https://www.nexusmods.com/cyberpunk2077/mods/${m.modId}`,
    });
  }
  return { total: items.length + skipped.length, downloadable: items.length, skipped: skipped.length, items, skippedList: skipped };
}

function buildCollectionManifest(catalog) {
  const plan = nexusDownloadPlan(catalog);
  return {
    format: 'overload-collection',
    formatVersion: 1,
    app: 'Overload',
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    mods: plan.items.map((i) => ({ modId: i.modId, fileId: i.fileId, version: i.version, name: i.name })),
    skipped: plan.skippedList,
  };
}

function validateCollectionManifest(manifest) {
  if (!manifest || manifest.format !== 'overload-collection' || !Array.isArray(manifest.mods)) {
    throw new Error('not an Overload collection file (expected format "overload-collection" with a mods list)');
  }
  const valid = [];
  const invalid = [];
  for (const e of manifest.mods) {
    const modId = String((e && e.modId) || '').trim();
    const fileId = String((e && e.fileId) || '').trim();
    if (/^\d+$/.test(modId) && /^\d+$/.test(fileId)) {
      valid.push({
        modId, fileId,
        version: String(e.version || '1').replace(/\s+/g, ''),
        name: String(e.name || `Mod ${modId}`),
        fileName: String(e.fileName || ''),
        homepage: `https://www.nexusmods.com/cyberpunk2077/mods/${modId}`,
      });
    } else {
      invalid.push({ modId: modId || '?', name: String((e && e.name) || '') });
    }
  }
  return { valid, invalid };
}

function collectionImportPlan(catalog, manifest) {
  const { valid, invalid } = validateCollectionManifest(manifest);
  const installed = new Set((catalog.mods || []).map((m) => String(m.modId || '')));
  const present = [];
  const downloadable = [];
  for (const it of valid) (installed.has(it.modId) ? present : downloadable).push(it);
  return {
    total: valid.length + invalid.length,
    present: present.length,
    downloadable: downloadable.length,
    invalid: invalid.length,
    downloadableList: downloadable.slice(0, 100),
    presentList: present.slice(0, 20),
    invalidList: invalid.slice(0, 20),
  };
}

function dirUsage(dir) {
  let bytes = 0;
  let files = 0;
  const walk = (d) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      try {
        if (e.isDirectory()) walk(p);
        else if (e.isFile()) { bytes += fs.statSync(p).size; files += 1; }
      } catch { /* ignore */ }
    }
  };
  walk(dir);
  return { bytes, files };
}

function diskUsageReport() {
  const rows = [
    ['downloads', 'Nexus downloads cache', NEXUS_DOWNLOAD_DIR, true, 'Downloaded mod archives — re-downloaded on demand'],
    ['framework-updates', 'Framework update downloads', FW_UPDATE_DIR, true, 'Framework installer archives — re-downloaded on demand'],
    ['collection', 'Downloaded collection extracts', NEXUS_COLLECTION_DIR, false, 'Extracted mods waiting to be staged'],
    ['framework-backups', 'Framework backups', FW_BACKUP_DIR, false, 'Restore points for framework updates'],
    ['quarantine', 'Quarantined items', QUARANTINE_DIR, false, 'Restorable from Quarantine history'],
    ['snapshots', 'Snapshots', SNAPSHOT_DIR, false, 'Restore points'],
    ['tweak-backups', 'Tweak patch backups', path.join(DATA_DIR, 'tweak-backups'), false, 'Restore points for Log Doctor patches'],
  ].map(([id, label, dir, cleanable, note]) => ({ id, label, path: dir, cleanable, note, ...dirUsage(dir) }));
  return { total: rows.reduce((a, r) => a + r.bytes, 0), rows };
}

function buildDiagnosticsReport(catalog) {
  const lines = [];
  const h = catalog.health || {};
  const f = catalog.fixpack || {};
  const ld = f.logDoctor || { groups: [], summary: {} };
  lines.push('Overload diagnostics report');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push(`App version: ${APP_VERSION}`);
  lines.push(`Game: ${(h.game && h.game.path) || GAME_PATH} (v${(h.game && h.game.version) || '?'})`);
  const mods = catalog.mods || [];
  lines.push(`Profile: ${catalog.profile || ''} | Active mods: ${mods.filter((m) => m.active).length} / ${mods.length}`);
  lines.push('');
  lines.push('== Frameworks ==');
  for (const fw of (h.frameworks || [])) lines.push(`- ${fw.label}: ${fw.version || '?'} [${fw.status}]`);
  lines.push('');
  lines.push('== Launch readiness (failures/warnings) ==');
  const bad = (f.readiness || []).filter((r) => r.status !== 'pass');
  if (!bad.length) lines.push('- All readiness checks pass.');
  for (const r of bad) lines.push(`- [${r.status}] ${r.label}: ${r.detail || ''}`);
  lines.push('');
  const sum = ld.summary || {};
  lines.push(`== Log Doctor (${sum.groups || 0} grouped issues, ${sum.totalErrorLines || 0} error lines; newest log ${sum.newestLogAt || '?'}) ==`);
  const groups = (ld.groups || []).filter((g) => g.severity !== 'benign').slice(0, 25);
  if (!groups.length) lines.push('- No mod-bug groups in current logs.');
  for (const g of groups) {
    lines.push(`- [${g.severity}] ${g.title} (x${g.count}, ${g.source})`);
    if (g.culpritMod) lines.push(`  Culprit: ${g.culpritMod.name} (Nexus ${g.culpritMod.modId || '?'})`);
    if (g.loadedBefore && g.loadedBefore.length) lines.push(`  Loaded before: ${g.loadedBefore.join(', ')}`);
    if (g.action) lines.push(`  Action: ${g.action}`);
    if (g.sample) lines.push(`  Sample: ${String(g.sample).slice(0, 220)}`);
  }
  lines.push('');
  lines.push('== Log sources ==');
  for (const l of (f.logs || [])) lines.push(`- ${l.source}: ${l.errorLines} error lines (newest ${l.modifiedAt})`);
  return lines.join('\n');
}

function extractorCandidates() {
  const out = [];
  const add = (c) => { if (c && !out.includes(c)) out.push(c); };
  add(process.env.CP2077_7Z);
  add('7z.exe');
  add(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'));
  add(path.join(GAME_PATH, 'bin', 'x64', 'crashreporter', '7za.exe'));
  add('7za.exe');
  add('tar.exe');
  return out;
}

function findExtractor() {
  const tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  if (fs.existsSync(tarPath)) return tarPath;
  const crash7z = path.join(GAME_PATH, 'bin', 'x64', 'crashreporter', '7za.exe');
  if (fs.existsSync(crash7z)) return crash7z;
  return '7z.exe';
}

async function extractArchive(archivePath, destDir) {
  let lastError = 'no extractor succeeded';
  for (const extractor of extractorCandidates()) {
    try { fs.rmSync(destDir, { recursive: true, force: true }); } catch { /* ignore */ }
    try { fs.mkdirSync(destDir, { recursive: true }); } catch { /* ignore */ }
    const isTar = /tar\.exe$/i.test(extractor);
    const args = isTar
      ? ['-xf', archivePath, '-C', destDir]
      : ['x', '-y', '-o' + destDir, archivePath];
    const ok = await new Promise((resolve) => {
      execFile(extractor, args, { timeout: 10 * 60 * 1000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || stdout || err.message || '').trim().slice(-300);
          lastError = `${extractor}: ${detail}`;
          return resolve(false);
        }
        resolve(true);
      });
    });
    if (ok) return { ok: true, extractor };
  }
  try { fs.rmSync(destDir, { recursive: true, force: true }); } catch { /* ignore */ }
  return { ok: false, error: lastError };
}

const nexusJob = {
  running: false,
  cancelRequested: false,
  id: null,
  total: 0,
  done: 0,
  failed: 0,
  current: '',
  results: [],
  startedAt: null,
  finishedAt: null,
  extract: true,
};

async function downloadToFile(url, dest, headers = {}) {
  // Stream to disk: buffering whole archives in memory fails outright on
  // multi-GB mods ("Array buffer allocation failed").
  const { pipeline } = require('stream/promises');
  const { Readable } = require('stream');
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));
  return fs.statSync(dest).size;
}

async function runNexusJob(plan, extract) {
  nexusJob.running = true;
  nexusJob.cancelRequested = false;
  nexusJob.id = `job-${Date.now()}`;
  nexusJob.total = plan.items.length;
  nexusJob.done = 0;
  nexusJob.failed = 0;
  nexusJob.current = '';
  nexusJob.results = [];
  nexusJob.startedAt = new Date().toISOString();
  nexusJob.finishedAt = null;
  nexusJob.extract = extract;
  fs.mkdirSync(NEXUS_DOWNLOAD_DIR, { recursive: true });
  fs.mkdirSync(NEXUS_COLLECTION_DIR, { recursive: true });
  try {
    for (const item of plan.items) {
      if (nexusJob.cancelRequested) break;
      nexusJob.current = `${item.name} (${item.modId})`;
      const result = { modId: item.modId, fileId: item.fileId, name: item.name, ok: false, error: '', bytes: 0, file: '', extracted: false };
      try {
        const linkUrl = `https://api.nexusmods.com/v1/games/cyberpunk2077/mods/${encodeURIComponent(item.modId)}/files/${encodeURIComponent(item.fileId)}/download_link.json`;
        const linkRes = await nexusApiFetch(linkUrl);
        if (!linkRes.ok) throw nexusHttpError(linkRes, 'download link failed');
        const links = await linkRes.json().catch(() => []);
        const uri = Array.isArray(links) && links[0] && (links[0].uri || links[0].URI);
        if (!uri) throw new Error('Nexus returned no download link');
        const extMatch = String(item.fileName || '').match(/(\.[a-z0-9]+)$/i);
        const ext = extMatch ? extMatch[1].toLowerCase() : '.zip';
        const dest = path.join(NEXUS_DOWNLOAD_DIR, `${item.modId}-${item.fileId}${ext}`);
        result.bytes = await downloadToFile(uri, dest, { 'Application-Name': NEXUS_APP_NAME, 'Application-Version': APP_VERSION || '0.0.0' });
        result.file = dest;
        result.ok = true;
        if (extract) {
          const safeName = String(item.name || item.modId).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80);
          const ver = String(item.version || '1').replace(/\s+/g, '');
          const stamp = new Date().toISOString().replace(/:/g, '-');
          const folderName = `${safeName} ${item.modId} ${ver} ${stamp} ${item.fileId}`;
          const ex = await extractArchive(dest, path.join(NEXUS_COLLECTION_DIR, folderName));
          result.extracted = ex.ok;
          if (!ex.ok) result.error = `downloaded, extract failed: ${ex.error}`;
        }
      } catch (err) {
        result.error = String(err && err.message ? err.message : err).slice(0, 300);
      }
      nexusJob.results.push(result);
      if (result.ok) nexusJob.done += 1; else nexusJob.failed += 1;
      if (nexusJob.results.length > 400) nexusJob.results.splice(0, nexusJob.results.length - 400);
    }
  } finally {
    nexusJob.running = false;
    nexusJob.current = '';
    nexusJob.finishedAt = new Date().toISOString();
  }
  return { ...nexusJob, results: undefined };
}


// ---------------------------------------------------------------------------
// Log Doctor actions: quarantine logs/caches, exclude mods from deploy kit,
// and patch broken tweak properties in staging (with backups).
// ---------------------------------------------------------------------------

function quarantineGamePaths(items, idPrefix) {
  const gameRoot = path.resolve(GAME_PATH);
  const clean = [];
  const rejected = [];
  for (const item of items || []) {
    const rel = String((item && item.rel) || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const src = path.resolve(gameRoot, rel.replace(/\//g, path.sep));
    if (!src.startsWith(gameRoot + path.sep) || !fs.existsSync(src)) { rejected.push(rel); continue; }
    clean.push({ rel, kind: item.kind || 'file', label: item.label || rel, src });
  }
  if (!clean.length) return { id: null, moved: [], rejected };
  const id = `${idPrefix}${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const destRoot = path.join(QUARANTINE_DIR, id);
  const moved = [];
  for (const item of clean) {
    const dest = path.join(destRoot, item.rel.replace(/\//g, path.sep));
    if (fs.existsSync(dest)) throw new Error(`quarantine destination already exists: ${item.rel}`);
    movePath(item.src, dest);
    moved.push({ rel: item.rel, kind: item.kind, label: item.label });
  }
  fs.mkdirSync(destRoot, { recursive: true });
  fs.writeFileSync(path.join(destRoot, 'manifest.json'), JSON.stringify({
    id, createdAt: new Date().toISOString(), moved, restoredAt: null,
  }, null, 2), 'utf8');
  return { id, moved, rejected };
}

function readExcludedMods() {
  const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
  return Array.isArray(settings.excludedMods) ? settings.excludedMods : [];
}
function writeExcludedMods(list) {
  const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
  settings.excludedMods = list;
  writeJsonFile(NEXUS_SETTINGS_FILE, settings);
}

function findTweakPatchCandidates(recordOrRecords, property) {
  const records = (Array.isArray(recordOrRecords) ? recordOrRecords : [recordOrRecords])
    .map((r) => String(r || ''));
  if (!records.length || !records.every((r) => /^[^\r\n\t]{1,200}$/.test(r) && !/^\s/.test(r)) || !/^[A-Za-z0-9_]+$/.test(String(property || ''))) {
    throw new Error('invalid record or property name');
  }
  const merged = new Map();
  for (const record of records) {
    for (const cand of findTweakPatchCandidatesForRecord(record, property)) {
      if (!merged.has(cand.stagingRel)) {
        merged.set(cand.stagingRel, cand);
      } else {
        const existing = merged.get(cand.stagingRel);
        const seenLines = new Set(existing.removals.map((r) => r.startLine));
        for (const r of cand.removals) {
          if (!seenLines.has(r.startLine)) existing.removals.push(r);
        }
        existing.removalCount = existing.removals.length;
      }
    }
    if (merged.size >= 150) break;
  }
  return [...merged.values()];
}

function findTweakPatchCandidatesForRecord(record, property) {
  const candidates = [];
  let folders = [];
  try { folders = fs.readdirSync(STAGING, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); }
  catch { return candidates; }
  for (const folder of folders) {
    const tweaksRoot = path.join(STAGING, folder, 'r6', 'tweaks');
    if (!fs.existsSync(tweaksRoot)) continue;
    for (const relSub of walkFiles(tweaksRoot, { skipMarker: true })) {
      const norm = `r6/tweaks/${relSub.replace(/\\/g, '/')}`;
      if (!/\.(yaml|yml)$/i.test(norm)) continue;
      const full = path.join(tweaksRoot, relSub.replace(/\//g, path.sep));
      let text;
      try {
        if (fs.statSync(full).size > 2 * 1024 * 1024) continue;
        text = fs.readFileSync(full, 'utf8');
      } catch { continue; }
      if (!text.includes(record)) continue;
      const lines = text.split(/\r?\n/);
      const removals = [];
      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (!trimmed.startsWith(`${record}:`)) continue;
        const recordIndent = lines[i].match(/^\s*/)[0].length;
        let j = i + 1;
        while (j < lines.length) {
          const l = lines[j];
          if (l.trim() === '') { j++; continue; }
          const indent = l.match(/^\s*/)[0].length;
          if (indent <= recordIndent) break;
          if (l.trim().startsWith(`${property}:`)) {
            const start = j;
            let k = j + 1;
            while (k < lines.length) {
              if (lines[k].trim() === '') break;
              if (lines[k].match(/^\s*/)[0].length <= indent) break;
              k++;
            }
            removals.push({ startLine: start + 1, endLine: k, lines: lines.slice(start, k) });
            j = k;
            continue;
          }
          j++;
        }
      }
      if (removals.length) {
        candidates.push({ folder, rel: norm, stagingRel: `${folder}/${norm}`, removals: removals.slice(0, 20), removalCount: removals.length });
        if (candidates.length >= 150) return candidates;
      }
    }
  }
  return candidates;
}

function applyTweakPatch(catalog, record, property, requestedFiles) {
  const candidates = findTweakPatchCandidates(record, property);
  const wanted = new Set((requestedFiles || []).map((f) => String(f).replace(/\\/g, '/')));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRoot = path.join(DATA_DIR, 'tweak-backups', stamp);
  const patched = [];
  const skipped = [];
  for (const cand of candidates) {
    if (wanted.size && !wanted.has(cand.stagingRel)) continue;
    const full = path.join(STAGING, cand.stagingRel.replace(/\//g, path.sep));
    if (!fs.existsSync(full)) { skipped.push(cand.stagingRel); continue; }
    const text = fs.readFileSync(full, 'utf8');
    const lines = text.split(/\r?\n/);
    const removeSet = new Set();
    for (const r of cand.removals) {
      for (let ln = r.startLine; ln <= r.endLine; ln++) removeSet.add(ln - 1);
    }
    const backupPath = path.join(backupRoot, cand.stagingRel.replace(/\//g, path.sep));
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.copyFileSync(full, backupPath);
    const kept = lines.filter((_, idx) => !removeSet.has(idx));
    const tmp = `${full}.ncma-tmp`;
    fs.writeFileSync(tmp, kept.join('\r\n'), 'utf8');
    fs.renameSync(tmp, full);
    patched.push({
      file: cand.stagingRel,
      removedLines: [...removeSet].length,
      backup: backupPath,
      modName: (catalog.mods.find((m) => m.folder === cand.folder) || {}).name || cand.folder,
    });
  }
  return { patched, skipped, backupRoot: patched.length ? backupRoot : null };
}


// ---------------------------------------------------------------------------
// 2.51 Framework Updater: detect outdated frameworks (incl. log evidence),
// download current versions via the signed-in Nexus account, extract, and deploy
// into the game folder with backup/undo. Applying via Vortex remains the
// alternative path (tell the user both; never silently replace staging).
// ---------------------------------------------------------------------------

const FW_UPDATE_DIR = path.join(DATA_DIR, 'framework-updates');
const FW_BACKUP_DIR = path.join(DATA_DIR, 'framework-backups');
const FW_DEFS = [
  { key: 'RED4ext', label: 'RED4ext', modId: '2380', required: '1.32.0' },
  { key: 'CET', label: 'Cyber Engine Tweaks', modId: '107', required: '1.39.0' },
  { key: 'ArchiveXL', label: 'ArchiveXL', modId: '4198', required: '1.29.0' },
  { key: 'TweakXL', label: 'TweakXL', modId: '4197', required: '1.13.0' },
  { key: 'Codeware', label: 'Codeware', modId: '7780', required: '1.22.0' },
  { key: 'redscript', label: 'redscript', modId: '1511', required: '0.5.32' },
];
const fwJob = { running: false, key: '', step: '', error: '', finishedAt: null };
const fwResults = {};
let fwGameVersionCache = { at: 0, version: '' };

function compareVersionStr(a, b) {
  const pa = String(a || '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function getGameExeVersion() {
  if (fwGameVersionCache.version && Date.now() - fwGameVersionCache.at < 60000) {
    return Promise.resolve(fwGameVersionCache.version);
  }
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve('');
    const exe = path.join(GAME_PATH, 'bin', 'x64', 'Cyberpunk2077.exe');
    execFile('powershell.exe', ['-NoProfile', '-Command',
      `(Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo.ProductVersion`],
      { timeout: 15000, windowsHide: true }, (err, stdout) => {
        const version = err ? '' : String(stdout || '').trim();
        fwGameVersionCache = { at: Date.now(), version };
        resolve(version);
      });
  });
}

function readTailText(file, bytes = 65536) {
  try {
    const st = fs.statSync(file);
    const len = Math.min(st.size, bytes);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    return buf.toString('utf8');
  } catch { return ''; }
}

function frameworkLogEvidence() {
  const evidence = { red4extBroken: false, cetBroken: false, red4extLine: '', cetLine: '' };
  try {
    const dir = path.join(GAME_PATH, 'red4ext', 'logs');
    const names = fs.readdirSync(dir).filter((n) => /^red4ext-.*\.log$/i.test(n));
    let newest = null;
    for (const n of names) {
      const full = path.join(dir, n);
      const st = fs.statSync(full);
      if (!newest || st.mtimeMs > newest.mtimeMs) newest = { full, mtimeMs: st.mtimeMs };
    }
    if (newest) {
      const text = readTailText(newest.full);
      const line = text.split(/\r?\n/).find((l) => /Detour error|did not initialize/i.test(l));
      if (line) { evidence.red4extBroken = true; evidence.red4extLine = line.trim().slice(0, 220); }
    }
  } catch { /* no logs */ }
  try {
    const text = readTailText(path.join(GAME_PATH, 'bin', 'x64', 'plugins', 'cyber_engine_tweaks', 'cyber_engine_tweaks.log'));
    const line = text.split(/\r?\n/).find((l) => /Unsupported game version/i.test(l));
    if (line) { evidence.cetBroken = true; evidence.cetLine = line.trim().slice(0, 220); }
  } catch { /* no CET log */ }
  return evidence;
}

function findExtractedForKey(key) {
  const root = path.join(FW_UPDATE_DIR, 'extracted');
  try {
    const entries = fs.readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith(`${key}-`))
      .map((d) => {
        const full = path.join(root, d.name);
        return { dir: full, version: d.name.slice(key.length + 1), mtimeMs: fs.statSync(full).mtimeMs };
      })
      // Highest version wins (mtime alone can pick a stale re-extract).
      .sort((a, b) => compareVersionStr(b.version, a.version) || b.mtimeMs - a.mtimeMs);
    return entries[0] || null;
  } catch { return null; }
}

function listFrameworkBackups() {
  const out = [];
  try {
    for (const name of fs.readdirSync(FW_BACKUP_DIR)) {
      const manifest = path.join(FW_BACKUP_DIR, name, 'fw-backup.json');
      if (!fs.existsSync(manifest)) continue;
      try {
        const data = JSON.parse(fs.readFileSync(manifest, 'utf8'));
        out.push({ id: name, key: data.key, version: data.version, createdAt: data.createdAt, undone: Boolean(data.undoneAt) });
      } catch { /* ignore */ }
    }
  } catch { /* none */ }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

async function frameworkStatus(catalog) {
  const [exeVersion, ] = await Promise.all([getGameExeVersion()]);
  const evidence = frameworkLogEvidence();
  const byModId = new Map((catalog.health.frameworks || []).map((f) => [f.modId, f]));
  const fwReq = requiredForGameV(catalog.gameVersion);
  const rows = FW_DEFS.map((rawDef) => {
    const def = { ...rawDef, required: fwReq[rawDef.modId] || rawDef.required };
    const fw = byModId.get(def.modId);
    const current = fw ? (fw.version || '') : '';
    const extracted = findExtractedForKey(def.key);
    const result = fwResults[def.key];
    return {
      ...def,
      currentVersion: current,
      versionSource: fw ? (fw.versionSource || 'staging-folder') : '',
      folder: fw ? fw.folder : '',
      status: !fw ? 'not-installed' : (current && compareVersionStr(current, def.required) < 0 ? 'outdated' : 'ok'),
      logBroken: (def.key === 'RED4ext' && evidence.red4extBroken) || (def.key === 'CET' && evidence.cetBroken),
      downloadedVersion: result ? result.version : (extracted ? extracted.version : ''),
      extractedDir: extracted ? extracted.dir : '',
    };
  });
  return {
    ok: true,
    gameVersionExe: exeVersion,
    gameVersionCatalog: catalog.gameVersion,
    evidence,
    signedIn: nexusSignedIn(),
    job: { ...fwJob },
    rows,
    backups: listFrameworkBackups(),
    updateDir: FW_UPDATE_DIR,
  };
}

async function latestNexusFile(modId) {
  const res = await nexusApiFetch(`https://api.nexusmods.com/v1/games/cyberpunk2077/mods/${encodeURIComponent(modId)}/files.json`);
  if (!res.ok) throw nexusHttpError(res, 'file list failed');
  const data = await res.json().catch(() => ({}));
  const all = Array.isArray(data.files) ? data.files : [];
  const mains = all.filter((f) => f.category_id === 1);
  const pool = mains.length ? mains : all;
  pool.sort((a, b) => (b.uploaded_timestamp || 0) - (a.uploaded_timestamp || 0));
  const pick = pool[0];
  if (!pick || !pick.file_id) throw new Error('no downloadable main file found on Nexus');
  return { fileId: String(pick.file_id), version: String(pick.version || ''), fileName: String(pick.file_name || ''), size: pick.size || 0 };
}

async function runFrameworkDownload(def) {
  fwJob.running = true;
  fwJob.key = def.key;
  fwJob.error = '';
  fwJob.finishedAt = null;
  try {
    fwJob.step = `Looking up latest ${def.label} on Nexus…`;
    const latest = await latestNexusFile(def.modId);
    fwJob.step = `Downloading ${def.label} ${latest.version || ''}…`;
    const linkRes = await nexusApiFetch(`https://api.nexusmods.com/v1/games/cyberpunk2077/mods/${encodeURIComponent(def.modId)}/files/${encodeURIComponent(latest.fileId)}/download_link.json`);
    if (!linkRes.ok) throw nexusHttpError(linkRes, 'download link failed');
    const links = await linkRes.json().catch(() => []);
    const uri = Array.isArray(links) && links[0] && (links[0].uri || links[0].URI);
    if (!uri) throw new Error('Nexus returned no download link');
    const extMatch = String(latest.fileName || '').match(/(\.[a-z0-9]+)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : '.zip';
    fs.mkdirSync(FW_UPDATE_DIR, { recursive: true });
    const dest = path.join(FW_UPDATE_DIR, `${def.key}-${latest.fileId}${ext}`);
    const notify = (t) => { fwJob.step = t; };
    let existingSize = 0;
    try { existingSize = fs.statSync(dest).size; } catch { /* not downloaded yet */ }
    if (existingSize > 0) {
      notify(`Using already-downloaded archive for ${def.label}…`);
    } else {
      await downloadToFile(uri, dest, { 'Application-Name': NEXUS_APP_NAME, 'Application-Version': APP_VERSION || '0.0.0' });
    }
    fwJob.step = `Extracting ${def.label}…`;
    const extractDir = path.join(FW_UPDATE_DIR, 'extracted', `${def.key}-${latest.version || latest.fileId}`);
    const ex = await extractArchive(dest, extractDir);
    if (!ex.ok) throw new Error(`downloaded, but extract failed: ${ex.error}`);
    fwResults[def.key] = {
      version: latest.version || latest.fileId,
      fileId: latest.fileId,
      archive: dest,
      extractedDir: extractDir,
      downloadedAt: new Date().toISOString(),
    };
    fwJob.step = `${def.label} ${latest.version} downloaded and extracted.`;
  } catch (err) {
    fwJob.error = String(err && err.message ? err.message : err).slice(0, 400);
    fwJob.step = 'failed';
  } finally {
    fwJob.running = false;
    fwJob.finishedAt = new Date().toISOString();
  }
}

function isProcessRunning(imageName) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false);
    execFile('tasklist', ['/FI', `IMAGENAME eq ${imageName}`, '/FO', 'CSV', '/NH'], (err, stdout) => {
      if (err) return resolve(false);
      resolve(new RegExp(imageName.replace(/\./g, '\\.'), 'i').test(String(stdout || '')));
    });
  });
}

const KNOWN_TOP_DIRS = new Set(['archive', 'bin', 'engine', 'mods', 'r6', 'red4ext', 'tools', 'v2077']);
function unwrapPayloadRoot(dir) {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    if (entries.length !== 1 || !entries[0].isDirectory()) return dir;
    const only = entries[0];
    if (KNOWN_TOP_DIRS.has(only.name.toLowerCase())) return dir;
    const inner = path.join(dir, only.name);
    const innerNames = fs.readdirSync(inner).map((n) => n.toLowerCase());
    if (innerNames.some((n) => KNOWN_TOP_DIRS.has(n))) return inner;
  } catch { /* keep dir */ }
  return dir;
}

function clearStagingFolder(folderPath) {
  for (const entry of fs.readdirSync(folderPath)) {
    if (entry === '__folder_managed_by_vortex') continue;
    fs.rmSync(path.join(folderPath, entry), { recursive: true, force: true });
  }
}

async function deployFramework(key) {
  let def = FW_DEFS.find((d) => d.key === key);
  if (!def && /^mod\d+$/.test(String(key || ''))) {
    const modId = String(key).slice(3);
    const m = (loadCatalog().mods || []).find((x) => String(x.modId) === modId);
    def = { key, label: m ? m.name : `Mod ${modId}`, modId };
  }
  if (!def) throw new Error(`unknown framework: ${key}`);
  if (await isGameRunning()) {
    const err = new Error('Cyberpunk 2077 is running. Close the game before updating frameworks.');
    err.status = 409;
    throw err;
  }
  if (!process.env.CP2077_SKIP_VORTEX_CHECK && await isProcessRunning('Vortex.exe')) {
    const err = new Error('Vortex is running. Close Vortex first (it owns the staging folder), then press Update again — everything else is automatic.');
    err.status = 409;
    throw err;
  }
  const found = findExtractedForKey(key);
  if (!found) throw new Error(`no extracted update found for ${key} — download it first`);
  const payloadRoot = unwrapPayloadRoot(found.dir);

  const catalog = loadCatalog();
  const fw = (catalog.health.frameworks || []).find((f) => f.modId === def.modId);
  const folderMod = fw && fw.folder
    ? fw
    : (catalog.mods || []).find((m) => String(m.modId) === def.modId);
  const oldFolder = folderMod && folderMod.folder;
  if (!oldFolder) throw new Error(`${def.label} was not found in the Vortex staging folder`);
  const stagingFolder = path.resolve(STAGING, oldFolder);
  if (!stagingFolder.startsWith(path.resolve(STAGING) + path.sep) || !fs.existsSync(stagingFolder)) {
    throw new Error(`staging folder looks wrong: ${oldFolder}`);
  }

  const payloadFiles = walkFiles(payloadRoot, { skipMarker: true })
    .map((r) => r.replace(/\\/g, '/'))
    .filter((r) => !r.toLowerCase().endsWith('__folder_managed_by_vortex'));
  if (!payloadFiles.length) throw new Error(`extracted update for ${key} contains no files`);

  const oldFiles = walkFiles(stagingFolder, { skipMarker: true }).map((r) => r.replace(/\\/g, '/'));
  const oldInos = new Map();
  for (const rel of oldFiles) {
    try {
      const st = fs.statSync(path.join(stagingFolder, rel.replace(/\//g, path.sep)));
      oldInos.set(rel.toLowerCase(), { ino: st.ino, dev: st.dev });
    } catch { /* ignore */ }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRoot = path.join(FW_BACKUP_DIR, `${stamp}-${key}`);
  const stagingBackup = path.join(backupRoot, 'staging', oldFolder);
  const gameBackup = path.join(backupRoot, 'game');
  fs.mkdirSync(stagingBackup, { recursive: true });
  fs.cpSync(stagingFolder, stagingBackup, { recursive: true });
  const backupFileCount = walkFiles(stagingBackup, { skipMarker: true }).length;
  if (backupFileCount < oldFiles.length) {
    throw new Error(`staging backup incomplete (${backupFileCount}/${oldFiles.length} files) — aborted before changing anything`);
  }

  fwJob.step = `Updating ${def.label} in Vortex staging…`;
  // 1) Replace staging contents (folder name unchanged, so Vortex keeps tracking this mod).
  clearStagingFolder(stagingFolder);
  for (const rel of payloadFiles) {
    const src = path.join(payloadRoot, rel.replace(/\//g, path.sep));
    const dst = path.join(stagingFolder, rel.replace(/\//g, path.sep));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }

  fwJob.step = `Deploying ${def.label} to game…`;
  // 2) Deploy from staging into the game (hardlink like Vortex, copy fallback).
  const created = [];
  const backedUp = [];
  const removed = [];
  let copied = 0;
  let linked = 0;
  const payloadSet = new Set(payloadFiles.map((r) => r.toLowerCase()));
  for (const rel of payloadFiles) {
    const src = path.join(stagingFolder, rel.replace(/\//g, path.sep));
    const dst = path.join(GAME_PATH, rel.replace(/\//g, path.sep));
    if (fs.existsSync(dst)) {
      let same = false;
      try {
        const a = fs.statSync(src);
        const b = fs.statSync(dst);
        same = a.ino && b.ino && a.ino === b.ino && a.dev === b.dev;
      } catch { /* ignore */ }
      if (same) { linked += 1; continue; }
      const bak = path.join(gameBackup, rel.replace(/\//g, path.sep));
      fs.mkdirSync(path.dirname(bak), { recursive: true });
      fs.copyFileSync(dst, bak);
      backedUp.push(rel);
      fs.unlinkSync(dst);
    } else {
      created.push(rel);
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    try {
      fs.linkSync(src, dst);
      linked += 1;
    } catch {
      fs.copyFileSync(src, dst);
      copied += 1;
    }
  }
  // Files the new version dropped: remove from game only if still our old hardlink.
  for (const rel of oldFiles) {
    if (payloadSet.has(rel.toLowerCase())) continue;
    const dst = path.join(GAME_PATH, rel.replace(/\//g, path.sep));
    if (!fs.existsSync(dst)) continue;
    const oldIno = oldInos.get(rel.toLowerCase());
    let same = false;
    try {
      const b = fs.statSync(dst);
      same = oldIno && b.ino === oldIno.ino && b.dev === oldIno.dev;
    } catch { /* ignore */ }
    if (same) {
      fs.unlinkSync(dst);
      removed.push(rel);
    }
  }

  // Remember the applied version: the staging folder keeps its old name
  // (so Vortex keeps tracking the mod), so the folder name alone would
  // keep reporting the old version forever.
  try {
    const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
    settings.appliedFrameworkVersions = {
      ...(settings.appliedFrameworkVersions || {}),
      [def.modId]: { version: found.version, at: new Date().toISOString() },
    };
    writeJsonFile(NEXUS_SETTINGS_FILE, settings);
  } catch { /* best-effort; rescan below still works */ }

  const manifest = {
    key, version: found.version, createdAt: new Date().toISOString(),
    gamePath: GAME_PATH, extractedDir: found.dir, payloadRoot,
    stagingFolder: oldFolder, stagingBackup,
    created, backedUp, removed, undoneAt: null,
  };
  fs.mkdirSync(backupRoot, { recursive: true });
  fs.writeFileSync(path.join(backupRoot, 'fw-backup.json'), JSON.stringify(manifest, null, 2), 'utf8');

  // Optional: delete the older version everywhere (staging backup, older
  // extracted copies, older downloaded archives) after a verified deploy.
  // Default ON (settings.updateDeleteOldVersion !== false); no undo then.
  let deletedOldVersion = false;
  const deleteOld = (() => {
    try { return readJsonFile(NEXUS_SETTINGS_FILE, {}).updateDeleteOldVersion !== false; }
    catch { return true; }
  })();
  if (deleteOld && (linked > 0 || copied > 0)) {
    try {
      const extractedRoot = path.join(FW_UPDATE_DIR, 'extracted');
      for (const entry of fs.readdirSync(extractedRoot, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith(`${def.key}-`) && path.join(extractedRoot, entry.name) !== found.dir) {
          fs.rmSync(path.join(extractedRoot, entry.name), { recursive: true, force: true });
        }
      }
      const keepArchive = fwResults[def.key] && fwResults[def.key].archive;
      for (const entry of fs.readdirSync(FW_UPDATE_DIR, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.startsWith(`${def.key}-`)) {
          const full = path.join(FW_UPDATE_DIR, entry.name);
          if (full !== keepArchive) fs.unlinkSync(full);
        }
      }
      fs.rmSync(backupRoot, { recursive: true, force: true });
      deletedOldVersion = true;
    } catch { /* pruning is best-effort; update itself already succeeded */ }
  }

  // Refresh catalog + deploy manifest so the app shows the new state immediately.
  deployCache = { mtime: 0, settingsMtime: 0, manifest: null };
  let newVersion = '';
  try {
    const fresh = scan();
    writeCatalog(fresh);
    const nfw = (fresh.health.frameworks || []).find((f) => f.modId === def.modId);
    newVersion = nfw ? nfw.version : '';
  } catch { /* catalog refresh is best-effort */ }

  return {
    ok: true,
    id: path.basename(backupRoot),
    key, version: found.version, stagingVersion: newVersion,
    linked, copied, created: created.length, backedUp: backedUp.length, removed: removed.length,
    deletedOldVersion,
    backupRoot: deletedOldVersion ? null : backupRoot, stagingBackup,
  };
}

async function undoFrameworkDeploy(id) {
  if (!/^[A-Za-z0-9._-]+$/.test(String(id || ''))) throw new Error('invalid backup id');
  if (await isGameRunning()) {
    const err = new Error('Cyberpunk 2077 is running. Close the game first.');
    err.status = 409;
    throw err;
  }
  const root = path.join(FW_BACKUP_DIR, id);
  const manifestPath = path.join(root, 'fw-backup.json');
  if (!fs.existsSync(manifestPath)) throw new Error('framework backup not found');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.undoneAt) throw new Error('already undone');
  const gameRoot = path.resolve(manifest.gamePath || GAME_PATH);
  let restored = 0;
  let removed = 0;
  for (const rel of manifest.backedUp || []) {
    const candidates = [
      path.join(root, 'game', rel.replace(/\//g, path.sep)),
      path.join(root, rel.replace(/\//g, path.sep)),
    ];
    const src = candidates.find((c) => fs.existsSync(c));
    const dst = path.resolve(gameRoot, rel.replace(/\//g, path.sep));
    if (!dst.startsWith(gameRoot + path.sep)) continue;
    if (src) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      restored += 1;
    }
  }
  // Files the update removed: bring them back from the staging backup.
  for (const rel of manifest.removed || []) {
    if (!manifest.stagingBackup) break;
    const src = path.join(manifest.stagingBackup, rel.replace(/\//g, path.sep));
    const dst = path.resolve(gameRoot, rel.replace(/\//g, path.sep));
    if (!dst.startsWith(gameRoot + path.sep) || !fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    try { fs.linkSync(src, dst); } catch { fs.copyFileSync(src, dst); }
    restored += 1;
  }
  // Restore the Vortex staging folder itself (v1.6+ manifests).
  let stagingRestored = false;
  if (manifest.stagingBackup && manifest.stagingFolder && fs.existsSync(manifest.stagingBackup)) {
    const stagingFolder = path.resolve(STAGING, manifest.stagingFolder);
    if (stagingFolder.startsWith(path.resolve(STAGING) + path.sep) && fs.existsSync(stagingFolder)) {
      clearStagingFolder(stagingFolder);
      fs.cpSync(manifest.stagingBackup, stagingFolder, { recursive: true });
      stagingRestored = true;
      deployCache = { mtime: 0, settingsMtime: 0, manifest: null };
      try {
        const fresh = scan();
        writeCatalog(fresh);
      } catch { /* best-effort */ }
    }
  }
  for (const rel of manifest.created || []) {
    const dst = path.resolve(gameRoot, rel.replace(/\//g, path.sep));
    if (!dst.startsWith(gameRoot + path.sep)) continue;
    if (fs.existsSync(dst)) { fs.unlinkSync(dst); removed += 1; }
  }
  if (stagingRestored) {
    try {
      const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
      const def = FW_DEFS.find((d) => d.key === manifest.key)
        || (/^mod\d+$/.test(String(manifest.key || '')) ? { modId: String(manifest.key).slice(3) } : null);
      if (def && settings.appliedFrameworkVersions) {
        delete settings.appliedFrameworkVersions[def.modId];
        writeJsonFile(NEXUS_SETTINGS_FILE, settings);
      }
    } catch { /* best-effort */ }
  }
  manifest.undoneAt = new Date().toISOString();
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  if (stagingRestored) {
    // Rescan again now that the backup is marked undone and the applied
    // version cleared, so the catalog reflects the restored staging folder.
    try {
      const fresh = scan();
      writeCatalog(fresh);
    } catch { /* best-effort */ }
  }
  return { ok: true, id, restored, removed, stagingRestored };
}


// ---------------------------------------------------------------------------
// Standalone game launcher: start/stop Cyberpunk 2077 without Vortex/Steam.
// Direct exe launch loads mods natively (RED4ext/CET ASIs in bin\x64\plugins,
// REDmods in mods\) — no VFS needed because deployment puts real files there.
// ---------------------------------------------------------------------------

const { spawn: spawnProcess } = require('child_process');

async function gameLaunchWarnings(catalog) {
  const warnings = [];
  const outdated = (catalog.health && catalog.health.frameworks || []).filter((f) => f.outdated251);
  if (outdated.length) {
    warnings.push(`${outdated.length} framework(s) are outdated for game 2.51 (${outdated.map((f) => `${f.label} ${f.version}`).join(', ')}). The game will likely crash — update them in the Health tab first.`);
  }
  const fails = catalog.fixpack && catalog.fixpack.summary ? catalog.fixpack.summary.readinessFail : 0;
  if (fails) warnings.push(`${fails} launch-readiness check(s) are failing (Fix & Order tab).`);
  return warnings;
}

async function launchGame(catalog, via, force) {
  if (await isGameRunning()) {
    const err = new Error('Cyberpunk 2077 is already running.');
    err.status = 409;
    throw err;
  }
  const warnings = await gameLaunchWarnings(catalog);
  if (warnings.length && !force) {
    const err = new Error(warnings.join(' '));
    err.status = 409;
    err.needsConfirm = true;
    err.warnings = warnings;
    throw err;
  }
  if (via === 'steam') {
    const url = process.env.CP2077_STEAM_URL || 'steam://run/1091500';
    execFile('explorer.exe', [url], () => { /* fire and forget */ });
    return { ok: true, via: 'steam', url, started: true, warnings };
  }
  const exe = path.join(GAME_PATH, 'bin', 'x64', 'Cyberpunk2077.exe');
  if (!fs.existsSync(exe)) {
    const err = new Error(`game executable not found: ${exe}`);
    err.status = 500;
    throw err;
  }
  const child = spawnProcess(exe, [], {
    cwd: path.dirname(exe),
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
  return { ok: true, via: 'exe', exe, pid: child.pid, started: true, warnings };
}

function stopGame() {
  return new Promise((resolve, reject) => {
    execFile('taskkill', ['/IM', 'Cyberpunk2077.exe'], { timeout: 15000, windowsHide: true }, (err, stdout) => {
      if (err) return reject(err);
      resolve({ ok: true, output: String(stdout || '').trim() });
    });
  });
}


// ---------------------------------------------------------------------------
// Mod update scanner + one-click installer, and mod images (v1.9).
// Scan: for each active Nexus ID (deduped), compare installed version with
// the latest main file on Nexus. Results cached 24h in update-cache.json.
// Install: download latest via Nexus -> extract -> staging swap -> deploy
// (same machinery as framework updates).
// ---------------------------------------------------------------------------

const UPDATE_CACHE_FILE = path.join(DATA_DIR, 'update-cache.json');
const updateScanJob = {
  running: false, total: 0, done: 0, errors: 0, current: '', startedAt: null, finishedAt: null,
};
const modImagesCache = new Map();

function installedVersionForMod(catalog, modId) {
  const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
  const applied = settings.appliedFrameworkVersions && settings.appliedFrameworkVersions[modId];
  let best = applied && applied.version ? String(applied.version) : '';
  for (const m of catalog.mods || []) {
    if (String(m.modId) !== String(modId)) continue;
    const v = m.version || m.fileVersion || '';
    if (v && compareVersionStr(v, best) > 0) best = v;
  }
  // Core frameworks may carry a newer effective version from the scanner.
  const fw = ((catalog.health && catalog.health.frameworks) || []).find((f) => String(f.modId) === String(modId));
  if (fw && fw.version && compareVersionStr(fw.version, best) > 0) best = fw.version;
  return best;
}

function readUpdateCache() {
  return readJsonFile(UPDATE_CACHE_FILE, { results: {} });
}
function writeUpdateCache(cache) {
  writeJsonFile(UPDATE_CACHE_FILE, cache);
}

function computeOutdated(catalog) {
  const cache = readUpdateCache();
  const outdated = [];
  const byModId = new Map();
  for (const m of catalog.mods || []) {
    if (!m.modId) continue;
    if (!byModId.has(String(m.modId))) byModId.set(String(m.modId), m);
  }
  for (const [modId, entry] of Object.entries(cache.results || {})) {
    if (!entry || !entry.latestVersion) continue;
    const installed = installedVersionForMod(catalog, modId);
    if (entry.latestVersion && installed && compareVersionStr(entry.latestVersion, installed) > 0) {
      const m = byModId.get(modId);
      outdated.push({
        modId,
        name: m ? m.name : modId,
        folder: m ? m.folder : '',
        homepage: m ? m.homepage : `https://www.nexusmods.com/cyberpunk2077/mods/${modId}`,
        installedVersion: installed,
        latestVersion: entry.latestVersion,
        fileId: entry.fileId || '',
        active: m ? m.active : false,
      });
    }
  }
  outdated.sort((a, b) => a.name.localeCompare(b.name));
  return { outdated, scannedAt: cache.scannedAt || null, checked: Object.keys(cache.results || {}).length };
}

async function runUpdateScan(catalog, options = {}) {
  const force = Boolean(options.force);
  const limit = options.limit > 0 ? options.limit : 0;
  const cache = readUpdateCache();
  cache.results = cache.results || {};
  const userMeta = readJsonFile(path.join(DATA_DIR, 'nexus-meta-user.json'), {});
  const bundledMeta = readJsonFile(path.join(APP_DIR, 'data', 'nexus-meta.json'), {});
  const metaKnown = {};
  for (const id of Object.keys(bundledMeta)) metaKnown[id] = true;
  for (const id of Object.keys(userMeta)) metaKnown[id] = true;
  const ids = [...new Set((catalog.mods || []).filter((m) => m.active && m.modId).map((m) => String(m.modId)))];
  const DAY = 24 * 60 * 60 * 1000;
  const todo = ids.filter((id) => {
    const prev = cache.results[id];
    return force || !prev || !prev.checkedAt || (Date.now() - Date.parse(prev.checkedAt) > DAY);
  });
  const work = limit > 0 ? todo.slice(0, limit) : todo;
  updateScanJob.running = true;
  updateScanJob.total = work.length;
  updateScanJob.done = 0;
  updateScanJob.errors = 0;
  updateScanJob.current = '';
  updateScanJob.startedAt = new Date().toISOString();
  updateScanJob.finishedAt = null;
  try {
    for (const modId of work) {
      updateScanJob.current = `${(catalog.mods || []).find((m) => String(m.modId) === modId)?.name || modId} (${modId})`;
      try {
        let latest;
        try {
          latest = await latestNexusFile(modId);
        } catch (err) {
          if (/429/.test(String(err && err.message))) {
            await new Promise((r) => setTimeout(r, 2000));
            latest = await latestNexusFile(modId);
          } else throw err;
        }
        cache.results[modId] = {
          latestVersion: latest.version || '',
          fileId: latest.fileId,
          checkedAt: new Date().toISOString(),
        };
        // Enrich the per-user Nexus metadata cache for mods missing from
        // the bundled snapshot (descriptions/authors/categories/images).
        if (!metaKnown[modId]) {
          try {
            const detailRes = await nexusApiFetch(`https://api.nexusmods.com/v1/games/cyberpunk2077/mods/${encodeURIComponent(modId)}.json`);
            if (detailRes.ok) {
              const detail = await detailRes.json().catch(() => ({}));
              userMeta[modId] = {
                modId,
                fileName: latest.fileName || '',
                logicalFileName: String(detail.name || ''),
                fileVersion: latest.version || '',
                author: String(detail.author || ''),
                description: String(detail.summary || detail.description || '').slice(0, 4000),
                category: detail.category_id != null ? String(detail.category_id) : '',
                homepage: `https://www.nexusmods.com/cyberpunk2077/mods/${modId}`,
                fileId: latest.fileId,
                picture_url: detail.picture_url || '',
              };
              metaKnown[modId] = true;
            }
          } catch { /* best-effort enrichment */ }
        }
      } catch {
        updateScanJob.errors += 1;
        cache.results[modId] = { latestVersion: '', fileId: '', checkedAt: new Date().toISOString(), error: true };
      }
      updateScanJob.done += 1;
      if (updateScanJob.done % 25 === 0) {
        writeUpdateCache(cache);
        try { writeJsonFile(path.join(DATA_DIR, 'nexus-meta-user.json'), userMeta); } catch { /* ignore */ }
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    cache.scannedAt = new Date().toISOString();
    writeUpdateCache(cache);
    try { writeJsonFile(path.join(DATA_DIR, 'nexus-meta-user.json'), userMeta); } catch { /* ignore */ }
  } finally {
    updateScanJob.running = false;
    updateScanJob.current = '';
    updateScanJob.finishedAt = new Date().toISOString();
  }
}

async function installModUpdate(catalog, modId) {
  if (fwJob.running) {
    const err = new Error('another download/update is already running');
    err.status = 409;
    throw err;
  }
  const signedIn = nexusSignedIn();
  if (!signedIn) {
    const err = new Error('sign in with Nexus in the Updates tab first');
    err.status = 400;
    throw err;
  }
  const m = (catalog.mods || []).find((x) => String(x.modId) === String(modId));
  if (!m) {
    const err = new Error('mod not found in collection');
    err.status = 404;
    throw err;
  }
  const def = { key: `mod${modId}`, label: m.name, modId: String(modId) };
  await runFrameworkDownload(def);
  if (fwJob.error) {
    const err = new Error(fwJob.error);
    err.status = 502;
    throw err;
  }
  const result = await deployFramework(def.key);
  if (!result.linked && !result.copied) {
    const err = new Error(`update for ${m.name} deployed 0 files — something is wrong; staging backup is in the Health tab backups`);
    err.status = 500;
    throw err;
  }
  result.verified = true;
  // Refresh the update cache entry so the row clears immediately.
  try {
    const cache = readUpdateCache();
    cache.results[String(modId)] = {
      latestVersion: result.version || '',
      fileId: (fwResults[def.key] || {}).fileId || '',
      checkedAt: new Date().toISOString(),
    };
    writeUpdateCache(cache);
  } catch { /* best-effort */ }
  return { ...result, modId: String(modId), name: m.name };
}

async function getModImages(modId) {
  const id = String(modId);
  const cached = modImagesCache.get(id);
  if (cached && Date.now() - cached.at < 60 * 60 * 1000) return cached.data;
  const signedIn = nexusSignedIn();
  const headers = await nexusAuthHeaders();
  let mainImage = '';
  const images = [];
  try {
    const res = await fetch(`https://api.nexusmods.com/v1/games/cyberpunk2077/mods/${encodeURIComponent(id)}.json`, { headers });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data && data.picture_url) mainImage = String(data.picture_url);
    }
  } catch { /* fall through */ }
  try {
    const res = await fetch(`https://api.nexusmods.com/v1/games/cyberpunk2077/mods/${encodeURIComponent(id)}/images.json`, { headers });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const list = Array.isArray(data) ? data : (data && Array.isArray(data.images) ? data.images : []);
      for (const item of list) {
        const url = item && (item.url || item.image_url || item.picture_url || item.src);
        if (url && /^https?:\/\//i.test(String(url)) && !images.includes(String(url))) images.push(String(url));
      }
    }
  } catch { /* gallery is best-effort */ }
  if (mainImage && !images.includes(mainImage)) images.unshift(mainImage);
  const data = {
    modId: id,
    mainImage: mainImage || images[0] || '',
    images: images.slice(0, 24),
    signedIn,
  };
  // Only cache positive/signed-in results: a signed-out empty response must not
  // stick after the user signs in a minute later.
  if (signedIn || images.length) modImagesCache.set(id, { at: Date.now(), data });
  return data;
}


// ---------------------------------------------------------------------------
// Setup & detection (v2.0): find the game / Vortex staging on any machine,
// persist paths in settings.json, and degrade to a wizard-friendly stub
// catalog when nothing is configured yet.
// ---------------------------------------------------------------------------

function requiredForGameV(gameVersion) {
  const v = String(gameVersion || '');
  if (v.startsWith('2.5') && !v.startsWith('2.51')) {
    return { '2380': '1.31.1', '107': '1.38.1', '4198': '1.28.13', '4197': '1.12.2', '7780': '1.21.6', '1511': '0.5.32' };
  }
  // Default (2.51 and newer/unknown): latest known minimums.
  return { '2380': '1.32.0', '107': '1.39.0', '4198': '1.29.0', '4197': '1.13.0', '7780': '1.22.0', '1511': '0.5.32' };
}

function steamLibraryRoots() {
  const roots = [];
  const add = (p) => { if (p && !roots.includes(p)) roots.push(p); };
  const defaultSteam = 'C:\\Program Files (x86)\\Steam';
  add(defaultSteam);
  try {
    const vdf = fs.readFileSync(path.join(defaultSteam, 'steamapps', 'libraryfolders.vdf'), 'utf8');
    for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) {
      add(m[1].replace(/\\\\/g, '\\'));
    }
  } catch { /* Steam not in the default spot */ }
  return roots;
}

function gameExeExists(gamePath) {
  return Boolean(gamePath) && fs.existsSync(path.join(gamePath, 'bin', 'x64', 'Cyberpunk2077.exe'));
}

function detectGameCandidates() {
  const out = [];
  const seen = new Set();
  const add = (p, source) => {
    const norm = path.resolve(p);
    if (seen.has(norm.toLowerCase())) return;
    seen.add(norm.toLowerCase());
    if (gameExeExists(norm)) out.push({ path: norm, source });
  };
  for (const lib of steamLibraryRoots()) {
    add(path.join(lib, 'steamapps', 'common', 'Cyberpunk 2077'), 'Steam library');
  }
  for (const drive of ['C', 'D', 'E', 'F', 'G', 'H']) {
    add(`${drive}:\\Program Files\\Epic Games\\Cyberpunk 2077`, 'Epic Games');
    add(`${drive}:\\Program Files (x86)\\GOG Galaxy\\Games\\Cyberpunk 2077`, 'GOG Galaxy');
    add(`${drive}:\\GOG Games\\Cyberpunk 2077`, 'GOG');
  }
  return out;
}

function detectGameViaRegistry() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve([]);
    const cmd = "Get-ItemProperty 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Cyberpunk 2077*' } | Select-Object DisplayName,InstallLocation | ConvertTo-Json -Compress";
    execFile('powershell.exe', ['-NoProfile', '-Command', cmd], { timeout: 15000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve([]);
      const found = [];
      try {
        const parsed = JSON.parse(String(stdout || '[]'));
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        for (const row of rows) {
          if (row && row.InstallLocation && gameExeExists(String(row.InstallLocation))) {
            found.push({ path: path.resolve(String(row.InstallLocation)), source: 'Registry (installed app)' });
          }
        }
      } catch { /* ignore */ }
      resolve(found);
    });
  });
}

function detectStagingCandidates() {
  const out = [];
  const seen = new Set();
  const add = (p, source) => {
    const norm = path.resolve(p);
    if (seen.has(norm.toLowerCase())) return;
    seen.add(norm.toLowerCase());
    if (fs.existsSync(norm)) out.push({ path: norm, source });
  };
  for (const drive of ['C', 'D', 'E', 'F', 'G', 'H']) {
    add(`${drive}:\\Vortex Mods\\cyberpunk2077`, 'Vortex Mods folder');
    add(`${drive}:\\Vortex\\Mods\\cyberpunk2077`, 'Vortex Mods folder');
  }
  add(path.join(os.homedir(), 'Documents', 'Vortex Mods', 'cyberpunk2077'), 'Vortex Mods folder');
  return out;
}

function listVortexProfiles(vortexDir) {
  const out = [];
  try {
    const backup = JSON.parse(fs.readFileSync(path.join(vortexDir, 'temp', 'state_backups_full', 'hourly.json'), 'utf8'));
    const profiles = (backup.persistent && backup.persistent.profiles) || {};
    for (const [id, prof] of Object.entries(profiles)) {
      out.push({
        id,
        name: (prof && prof.name) || id,
        gameId: (prof && prof.gameId) || '',
        mods: prof && prof.modState ? Object.keys(prof.modState).length : 0,
      });
    }
  } catch { /* no backup found */ }
  return out.filter((p) => p.gameId === 'cyberpunk2077');
}

async function detectSetup() {
  const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
  const known = detectGameCandidates();
  const fromRegistry = await detectGameViaRegistry();
  for (const c of fromRegistry) {
    if (!known.some((k) => k.path.toLowerCase() === c.path.toLowerCase())) known.push(c);
  }
  const vortexDir = process.env.VORTEX_DIR || settings.vortex || path.join(os.homedir(), 'AppData', 'Roaming', 'Vortex');
  return {
    ok: true,
    gameCandidates: known,
    stagingCandidates: detectStagingCandidates(),
    vortexDir,
    vortexFound: fs.existsSync(vortexDir),
    profiles: listVortexProfiles(vortexDir),
    current: {
      game: GAME_PATH,
      staging: STAGING,
      vortex: vortexDir,
      profile: settings.profile || '',
      gameVersion: settings.gameVersion || '',
    },
  };
}

function emptyCatalogStub(message) {
  return {
    generatedAt: new Date().toISOString(),
    profile: '',
    gameVersion: 'unknown',
    error: String(message || 'No catalog yet. Point the app at your game and Vortex staging folder to get started.'),
    features: [],
    counts: {
      total: 0, active: 0, inactive: 0, deployed: 0, deployedFiles: 0, backupEnabled: 0,
      disabledInBackup: 0, notInBackup: 0, emptyStaging: 0, obsolete: 0, review: 0, keep: 0,
      framework: 0, none: 0, collisions: 0, collisionFiles: 0, collisionsDeployed: 0, collisionsDormant: 0,
      redmod: 0, archive: 0, reds: 0, lua: 0, cet: 0, staleDeployment: 0,
      unmanagedFiles: 0, unmanagedGroups: 0, unmanagedActionable: 0,
      duplicateGroups: 0, brokenDeps: 0, syncIssues: 0, logErrorLines: 0, readinessFail: 0, outdatedFrameworks: 0,
    },
    mods: [],
    collisions: [],
    redmod: { folderCount: 0, orderCount: 0, rows: [], stored: [], missing: [], extras: [], populatedExtras: [], empty: [], export: { entriesInOrderWithEarlierWinning: [] } },
    health: {
      game: { path: GAME_PATH, version: 'unknown' },
      staging: { path: STAGING, folders: 0 },
      deployment: { path: '', timestamp: '', ageDays: null, entries: 0, sources: 0, staleSources: 0 },
      backup: { path: '', timestamp: '', ageDays: null, profile: '', mods: 0, enabled: 0 },
      frameworkSummary: { total: 0, deployed: 0, unmanaged: 0, absent: 0, notInstalled: 0, criticalGaps: [], activeCET: 0, activeReds: 0, activeArchive: 0 },
      frameworks: [], staleDeployment: [], disabledInBackup: [], notInBackup: [], emptyStaging: [],
      unmanaged: { totalFiles: 0, totalGroups: 0, shown: 0, groups: [], byClass: [], actionableFiles: 0 },
    },
    unmanaged: { totalFiles: 0, totalGroups: 0, shown: 0, groups: [], byClass: [], actionableFiles: 0 },
    fixpack: {
      duplicates: [], dependencies: { broken: [], dependantCounts: {} },
      sync: { enabledNotDeployed: [], disabledButActive: [], presentOnly: [], untrackedActive: [] },
      staleCandidates: [], logs: [], logSummary: { sources: 0, errorLines: 0, newestLogAt: '', withErrors: 0 },
      logDoctor: { groups: [], summary: { groups: 0, totalErrorLines: 0, benignLines: 0, modBugLines: 0, falsePositives: 0, newestLogAt: '', staleDays: null } },
      readiness: [], quarantineCandidates: [], steps: [],
      summary: { duplicateGroups: 0, duplicateExtras: 0, brokenDeps: 0, syncIssues: 0, quarantineCandidates: 0, steps: 0, readinessFail: 0, readinessWarn: 0 },
    },
  };
}

function buildAuditMarkdown(c) {
  const lines = [];
  lines.push('# Cyberpunk 2077 mod audit');
  lines.push('');
  lines.push(`Generated: ${c.generatedAt}`);
  lines.push(`Game version: ${c.gameVersion}`);
  lines.push(`Staging: \`${c.health.staging.path}\``);
  lines.push(`Profile: \`${c.profile}\``);
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(markdownTable(['Metric', 'Value'], [
    ['Total staging folders', c.counts.total],
    ['Active (deployed or files present)', c.counts.active],
    ['Inactive', c.counts.inactive],
    ['Likely obsolete', c.counts.obsolete],
    ['Review / partial overlap', c.counts.review],
    ['Related but still useful', c.counts.keep],
    ['Framework / dependency', c.counts.framework],
    ['Direct file collisions', `${c.counts.collisions} (${c.counts.collisionsDeployed} deployed, ${c.counts.collisionsDormant} dormant)`],
    ['Unmanaged game files', `${c.counts.unmanagedFiles} (${c.counts.unmanagedActionable} non-vanilla)`],
    ['Framework binaries deployed', `${c.health.frameworkSummary.deployed}/${c.health.frameworkSummary.total}`],
  ]));
  lines.push('');
  lines.push('## Obsolete or superseded by vanilla');
  lines.push('');
  const obsolete = c.mods.filter((m) => m.tier === 'obsolete');
  if (!obsolete.length) {
    lines.push('No mods were confirmed obsolete.');
  } else {
    lines.push(markdownTable(['Mod', 'Nexus', 'Status', 'Why', 'Action'], obsolete.map((m) => [
      m.name, m.modId, m.active ? 'active' : 'inactive', m.audit.reason, m.audit.action,
    ])));
  }
  lines.push('');
  lines.push('Only mods whose functionality is fully replaced by a vanilla feature belong here.');
  lines.push(`The other ${c.counts.keep} feature-adjacent mods are additive (cosmetics, bodies, poses, frameworks, bug fixes) and are not removal candidates.`);
  lines.push('');
  lines.push('## Review: partial overlap');
  lines.push('');
  const review = c.mods.filter((m) => m.tier === 'review');
  if (!review.length) lines.push('None.');
  else {
    lines.push(markdownTable(['Mod', 'Nexus', 'Status', 'Why', 'Action'], review.map((m) => [
      m.name, m.modId, m.active ? 'active' : 'inactive', m.audit.reason, m.audit.action,
    ])));
  }
  lines.push('');
  lines.push('## Framework deployment health');
  lines.push('');
  lines.push(markdownTable(
    ['Framework', 'Version', 'Status', 'Deployed files', 'Binaries found', 'Backup enabled'],
    c.health.frameworks.map((f) => [
      f.label, f.version || '-', f.status, f.deployedFiles,
      f.binariesExpected ? `${f.binariesFound}/${f.binariesExpected}` : 'n/a',
      f.backupEnabled ? 'yes' : 'no',
    ]),
  ));
  if (c.health.frameworkSummary.criticalGaps.length) {
    lines.push('');
    lines.push(`**Critical gaps:** ${c.health.frameworkSummary.criticalGaps.join(', ')}. ` +
      `${c.health.frameworkSummary.activeCET} active mods deploy CET files, ${c.health.frameworkSummary.activeReds} deploy .reds scripts and ${c.health.frameworkSummary.activeArchive} deploy archives. ` +
      'Verify these frameworks are installed and deployed in Vortex before playing.');
  }
  lines.push('');
  lines.push('## Direct file collisions');
  lines.push('');
  if (!c.collisions.length) lines.push('None.');
  else {
    lines.push(markdownTable(['Winning file', 'Winner', 'Losers'], c.collisions.map((x) => [
      x.rel, x.winnerName || '(not deployed)', x.losers.join(', '),
    ])));
    lines.push('');
    lines.push('Direct path collisions only. Conflicts inside .archive files are not visible without parsing archives.');
  }
  lines.push('');
  lines.push('## REDmod load order');
  lines.push('');
  lines.push(markdownTable(['#', 'Folder', 'Name', 'In stored order', 'Status'], c.redmod.rows.map((r) => [
    r.order + 1, r.folder, r.name, r.inOrder ? `yes (${r.storedIndex})` : 'no', r.status,
  ])));
  if (c.redmod.missing.length) {
    lines.push('');
    lines.push('Missing folders referenced by the stored Vortex order:');
    lines.push('');
    lines.push(markdownTable(['Folder', 'Name', 'Index'], c.redmod.missing.map((m) => [m.folder, m.name, m.index])));
  }
  if (c.redmod.empty && c.redmod.empty.length) {
    lines.push('');
    lines.push('Empty REDmod folders (remove these instead of adding them to the order):');
    lines.push('');
    lines.push(markdownTable(['Folder', 'In stored order', 'Stored index'], c.redmod.empty.map((m) => [
      m.folder, m.inOrder ? 'yes' : 'no', m.inOrder ? m.storedIndex : '-',
    ])));
  }
  lines.push('');
  lines.push(`Recommended order exported separately as \`V2077-load-order-recommended.json\` (${c.redmod.rows.length} populated folders, earlier winning).`);
  lines.push('');
  lines.push('## Stale deployment');
  lines.push('');
  if (!c.health.staleDeployment.length) lines.push('None.');
  else {
    lines.push(markdownTable(['Mod', 'Nexus', 'Deployed entries'], c.health.staleDeployment.map((m) => [m.name, m.modId, m.deployedFiles])));
    lines.push('');
    lines.push('These mods have deployment entries but none of their staged files exist in the game folder. Re-deploy in Vortex or reinstall them.');
  }
  lines.push('');
  lines.push('## Unmanaged game files');
  lines.push('');
  lines.push(`${c.unmanaged.totalFiles} files in ${c.unmanaged.totalGroups} groups are in the game folder but not in \`vortex.deployment.json\`.`);
  lines.push(`The game ships files Vortex never deployed, so they are classified: ${c.unmanaged.actionableFiles} files are in mod, plugin, framework or generated categories.`);
  lines.push('These are **not** automatically orphaned (framework configs, logs and manual installs are expected). Review before deleting anything.');
  lines.push('');
  lines.push(markdownTable(['Class', 'Files', 'Groups'], c.unmanaged.byClass.map((x) => [x.key, x.files, x.groups])));
  lines.push('');
  lines.push(markdownTable(['Group', 'Class', 'Files', 'Samples'], c.unmanaged.groups.slice(0, 40).map((g) => [
    g.key, g.cls, g.count, g.sample.join(', '),
  ])));
  lines.push('');
  lines.push('## Backup drift');
  lines.push('');
  lines.push(`Enabled flags come from the full Vortex backup at \`${c.health.backup.path}\` (${Math.round(c.health.backup.ageDays)} days old, profile \`${c.profile}\`).`);
  lines.push('');
  if (c.health.disabledInBackup.length) {
    lines.push('Disabled in that backup:');
    lines.push('');
    lines.push(markdownTable(['Mod', 'Nexus', 'Currently active'], c.health.disabledInBackup.map((m) => [
      m.name, m.modId, m.active ? 'yes' : 'no',
    ])));
    lines.push('');
  }
  if (c.health.notInBackup.length) {
    lines.push(`${c.health.notInBackup.length} staging folders are absent from that backup (newer installs are expected).`);
    lines.push('');
  }
  lines.push('## Notes');
  lines.push('');
  lines.push('- Activity is taken from the current `vortex.deployment.json`; enabled flags come from the newest full Vortex backup and may be older.');
  lines.push('- Nothing in this report deletes or moves files. Confirm changes in Vortex and keep a backup.');
  lines.push('');
  return lines.join('\n');
}

function buildRulesCsv(c) {
  const rows = [['source', 'target', 'relation', 'reason']];
  for (const col of c.collisions) {
    if (!col.winner) continue;
    for (const loser of col.losers) {
      const loserName = (c.mods.find((m) => m.folder === loser) || {}).name || loser;
      rows.push([col.winnerName || col.winner, loserName, 'after', `wins ${col.rel}`]);
    }
  }
  return csv(rows);
}

function buildCatalogCsv(c) {
  const rows = [[
    'name', 'mod_id', 'version', 'folder', 'category', 'active', 'deployed_files',
    'present_files', 'backup_enabled', 'tier', 'audit_reason', 'nexus_url',
  ]];
  for (const m of c.mods) {
    rows.push([
      m.name, m.modId, m.version, m.folder, m.category, m.active ? 'yes' : 'no',
      m.deployedFiles, m.presentFiles, m.backupEnabled ? 'yes' : 'no',
      m.tier, m.audit ? m.audit.reason : '', m.homepage,
    ]);
  }
  return csv(rows);
}

function buildConflictsCsv(c) {
  const rows = [['type', 'path', 'winner', 'losers', 'deployed', 'class', 'files']];
  for (const col of c.collisions) {
    rows.push(['direct-file', col.rel, col.winnerName || '(none)', col.losers.join('; '), col.deployed ? 'yes' : 'no', '', col.mods.length]);
  }
  for (const group of c.unmanaged.groups) {
    rows.push(['unmanaged-game-files', group.key, '', '', '', group.cls || '', group.count]);
  }
  return csv(rows);
}

function serveFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  try {
    const stream = fs.createReadStream(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.json' ? 'no-store' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    stream.pipe(res);
    stream.on('error', () => send(res, 500, 'read error'));
  } catch {
    send(res, 404, 'not found');
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = decodeURIComponent(url.pathname);

  try {
    if (pathname === '/api/catalog' && req.method === 'GET') {
      return sendJson(res, 200, { ...loadCatalog(), appVersion: APP_VERSION });
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        version: APP_VERSION,
        generatedAt: loadCatalog().generatedAt,
        port: PORT,
      });
    }

    if (pathname === '/api/rescan' && req.method === 'POST') {
      const started = Date.now();
      const fresh = scan();
      writeCatalog(fresh);
      catalog = fresh;
      return sendJson(res, 200, {
        ok: true,
        ms: Date.now() - started,
        generatedAt: fresh.generatedAt,
        counts: fresh.counts,
      });
    }

    if (pathname === '/api/snapshots' && req.method === 'GET') {
      return sendJson(res, 200, { snapshots: listSnapshots() });
    }

    if (pathname === '/api/snapshots/diff' && req.method === 'GET') {
      const from = loadSnapshot(url.searchParams.get('from') || '');
      const to = loadSnapshot(url.searchParams.get('to') || '');
      if (!from || !to) return sendJson(res, 404, { ok: false, error: 'snapshot not found' });
      return sendJson(res, 200, diffSnapshots(from, to));
    }

    if (pathname === '/api/snapshots' && req.method === 'POST') {
      return readBodyJson(req).then((body) => {
        fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
        const snap = snapshotFromCatalog(loadCatalog(), body && body.name ? String(body.name).slice(0, 120) : undefined);
        fs.writeFileSync(path.join(SNAPSHOT_DIR, `${snap.id}.json`), JSON.stringify(snap), 'utf8');
        return sendJson(res, 200, { ok: true, snapshot: { id: snap.id, name: snap.name, createdAt: snap.createdAt, counts: snap.counts } });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname.startsWith('/api/snapshots/') && req.method === 'DELETE') {
      const id = pathname.slice('/api/snapshots/'.length);
      if (!/^[A-Za-z0-9._-]+$/.test(id)) return sendJson(res, 400, { ok: false, error: 'invalid id' });
      const file = path.join(SNAPSHOT_DIR, `${id}.json`);
      if (!fs.existsSync(file)) return sendJson(res, 404, { ok: false, error: 'snapshot not found' });
      fs.unlinkSync(file);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/quarantine' && req.method === 'GET') {
      return sendJson(res, 200, { quarantines: listQuarantines(), dataDir: DATA_DIR });
    }

    if (pathname === '/api/quarantine' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        if (await isGameRunning()) {
          return sendJson(res, 409, { ok: false, error: 'Cyberpunk 2077 is running. Close the game before quarantining files.' });
        }
        const result = quarantineItems(loadCatalog(), (body && body.items) || []);
        return sendJson(res, 200, { ok: true, ...result });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/quarantine/restore' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        if (await isGameRunning()) {
          return sendJson(res, 409, { ok: false, error: 'Cyberpunk 2077 is running. Close the game before restoring files.' });
        }
        const result = restoreQuarantine(body && body.id);
        return sendJson(res, 200, { ok: true, ...result });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/export/fix-plan.md') {
      return send(res, 200, buildFixPlanMarkdown(loadCatalog()), {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': 'attachment; filename="cyberpunk-fix-plan.md"',
      });
    }

    if (pathname === '/api/deploy-kit/info' && req.method === 'GET') {
      return isGameRunning().then((running) => {
        const m = getDeployManifest(loadCatalog());
        return sendJson(res, 200, {
          ok: true,
          generatedAt: m.generatedAt,
          summary: m.summary,
          gamePath: GAME_PATH,
          stagingPath: STAGING,
          gameRunning: running,
        });
      }).catch((err) => sendJson(res, 500, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/deploy/dryrun' && req.method === 'POST') {
      return isGameRunning().then((running) => {
        if (running) {
          return sendJson(res, 409, { ok: false, error: 'Cyberpunk 2077 is running. Close the game before deploying.' });
        }
        return sendJson(res, 200, { ok: true, ...deployDryRun(loadCatalog()) });
      }).catch((err) => sendJson(res, 500, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/export/deploy-kit.zip') {
      try {
        const zip = buildDeployKitZip(loadCatalog());
        return send(res, 200, zip, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="cyberpunk-deploy-kit.zip"',
          'Content-Length': String(zip.length),
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: String(err.message || err) });
      }
    }

    if (pathname === '/api/redmod/order' && req.method === 'GET') {
      const cat = loadCatalog();
      const eff = effectiveRedmodOrder(cat);
      return sendJson(res, 200, {
        ok: true,
        order: eff.folders,
        source: eff.source,
        savedAt: eff.savedAt,
        vortexOrder: populatedRedmodFolders(cat),
        empty: (cat.redmod.empty || []).map((e) => e.folder),
        gamePath: GAME_PATH,
      });
    }

    if (pathname === '/api/redmod/order' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        const result = await saveRedmodOrder(loadCatalog(), body && body.folders);
        return sendJson(res, 200, result);
      }).catch((err) => sendJson(res, err.status || 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/redmod/order/reset' && req.method === 'POST') {
      return resetRedmodOrder(loadCatalog())
        .then((result) => sendJson(res, 200, result))
        .catch((err) => sendJson(res, err.status || 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/nexus/oauth/start' && req.method === 'POST') {
      return startNexusOAuth()
        .then((data) => sendJson(res, 200, { ok: true, ...data }))
        .catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/nexus/key') {
      return sendJson(res, 410, { ok: false, error: 'personal Nexus API keys are no longer used — sign in with Nexus OAuth instead (Updates tab)' });
    }

    if (pathname === '/api/nexus/oauth/status' && req.method === 'GET') {
      return sendJson(res, 200, nexusOAuthStatus());
    }

    if (pathname === '/api/nexus/oauth' && (req.method === 'DELETE' || req.method === 'POST')) {
      return signOutNexus()
        .then(() => sendJson(res, 200, { ok: true, signedIn: false }))
        .catch((err) => sendJson(res, 500, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/app-update-check' && req.method === 'GET') {
      const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
      const appModId = String(process.env.OVERLOAD_NEXUS_MOD_ID || settings.appModId || '41400').trim();
      if (!/^\d+$/.test(appModId)) {
        return sendJson(res, 200, { ok: true, configured: false });
      }
      if (!nexusSignedIn()) {
        return sendJson(res, 200, { ok: true, configured: true, signedIn: false, currentVersion: APP_VERSION, updateAvailable: false });
      }
      return latestNexusFile(appModId)
        .then((latest) => sendJson(res, 200, {
          ok: true,
          configured: true,
          signedIn: true,
          currentVersion: APP_VERSION,
          latestVersion: latest.version || '',
          updateAvailable: Boolean(latest.version) && compareVersionStr(latest.version, APP_VERSION) > 0,
          url: `https://www.nexusmods.com/cyberpunk2077/mods/${appModId}?tab=files`,
        }))
        .catch((err) => sendJson(res, 200, { ok: true, configured: true, signedIn: nexusSignedIn(), updateAvailable: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/nexus/plan' && req.method === 'GET') {
      const plan = nexusDownloadPlan(loadCatalog());
      return sendJson(res, 200, {
        ok: true,
        total: plan.total,
        downloadable: plan.downloadable,
        skipped: plan.skipped,
        signedIn: nexusSignedIn(),
        downloadDir: NEXUS_DOWNLOAD_DIR,
        collectionDir: NEXUS_COLLECTION_DIR,
        extractor: findExtractor(),
      });
    }

    if (pathname === '/api/collection/export' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, manifest: buildCollectionManifest(loadCatalog()) });
    }

    if (pathname === '/api/collection/import-plan' && req.method === 'POST') {
      return readBodyJson(req).then((body) => {
        const plan = collectionImportPlan(loadCatalog(), body && body.manifest);
        return sendJson(res, 200, { ok: true, ...plan, signedIn: nexusSignedIn() });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/collection/import-download' && req.method === 'POST') {
      if (nexusJob.running) return sendJson(res, 409, { ok: false, error: 'a download job is already running' });
      if (!nexusSignedIn()) return sendJson(res, 400, { ok: false, error: 'sign in with Nexus in the Updates tab first' });
      return readBodyJson(req).then((body) => {
        const catalog = loadCatalog();
        const { valid } = validateCollectionManifest(body && body.manifest);
        const installed = new Set((catalog.mods || []).map((m) => String(m.modId || '')));
        const items = valid.filter((it) => !installed.has(it.modId));
        if (!items.length) return sendJson(res, 200, { ok: true, total: 0 });
        runNexusJob({ items }, true).catch(() => { /* recorded in job state */ });
        return sendJson(res, 200, { ok: true, total: items.length, extract: true });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/log-doctor/report' && req.method === 'GET') {
      const report = buildDiagnosticsReport(loadCatalog());
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="overload-diagnostics.txt"' });
      return res.end(report);
    }

    if (pathname === '/api/disk-usage' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, dataDir: DATA_DIR, ...diskUsageReport() });
    }

    if (pathname === '/api/disk/cleanup' && req.method === 'POST') {
      return readBodyJson(req).then((body) => {
        const cat = String((body && body.category) || '');
        const allow = { downloads: NEXUS_DOWNLOAD_DIR, 'framework-updates': FW_UPDATE_DIR };
        if (!allow[cat]) return sendJson(res, 400, { ok: false, error: 'category is not cleanable' });
        if (cat === 'downloads' && nexusJob.running) return sendJson(res, 409, { ok: false, error: 'a download job is running' });
        if (cat === 'framework-updates' && fwJob.running) return sendJson(res, 409, { ok: false, error: 'a framework download is running' });
        const dir = allow[cat];
        const before = dirUsage(dir).bytes;
        try {
          for (const name of fs.readdirSync(dir)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
        } catch { /* partial cleanup still reported below */ }
        const freed = Math.max(before - dirUsage(dir).bytes, 0);
        return sendJson(res, 200, { ok: true, category: cat, freed });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/nexus/job' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, job: { ...nexusJob } });
    }

    if (pathname === '/api/nexus/download/cancel' && req.method === 'POST') {
      nexusJob.cancelRequested = true;
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/nexus/download' && req.method === 'POST') {
      if (nexusJob.running) return sendJson(res, 409, { ok: false, error: 'a download job is already running' });
      if (!nexusSignedIn()) return sendJson(res, 400, { ok: false, error: 'sign in with Nexus in the Updates tab first' });
      return readBodyJson(req).then((body) => {
        const plan = nexusDownloadPlan(loadCatalog());
        const limit = body && Number.isFinite(Number(body.limit)) ? Math.max(1, Math.floor(Number(body.limit))) : 0;
        if (limit > 0) plan.items = plan.items.slice(0, limit);
        const extract = !(body && body.extract === false);
        runNexusJob(plan, extract).catch(() => { /* recorded in job state */ });
        return sendJson(res, 200, { ok: true, total: plan.items.length, extract });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/logs/clear' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        if (await isGameRunning()) return sendJson(res, 409, { ok: false, error: 'Cyberpunk 2077 is running. Close the game first.' });
        const catalog = loadCatalog();
        const known = new Map((catalog.fixpack.logs || []).map((l) => [l.file.replace(/\\/g, '/').toLowerCase(), l.file]));
        const requested = (body && Array.isArray(body.files) && body.files.length)
          ? body.files
          : (catalog.fixpack.logs || []).map((l) => l.file);
        const items = [];
        for (const f of requested) {
          const hit = known.get(String(f).replace(/\\/g, '/').toLowerCase());
          if (hit) items.push({ rel: hit, kind: 'log', label: hit.split('/').pop() });
        }
        const result = quarantineGamePaths(items, 'quar-logs-');
        return sendJson(res, 200, { ok: true, ...result });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/cache/clear' && req.method === 'POST') {
      return (async () => {
        if (await isGameRunning()) return sendJson(res, 409, { ok: false, error: 'Cyberpunk 2077 is running. Close the game first.' });
        const rels = [
          'r6/cache/modded/final.redscripts',
          'r6/cache/modded/final.redscripts.modded',
          'r6/cache/modded/tweakdb.bin',
          'r6/cache/modded/tweakdb_ep1.bin',
          'r6/cache/modded/mods.json',
        ];
        const result = quarantineGamePaths(rels.map((rel) => ({ rel, kind: 'cache', label: rel.split('/').pop() })), 'quar-cache-');
        return sendJson(res, 200, { ok: true, ...result });
      })().catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/deploy/excluded' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, excluded: readExcludedMods() });
    }

    if (pathname === '/api/deploy/exclude' && req.method === 'POST') {
      return readBodyJson(req).then((body) => {
        const folder = String((body && body.folder) || '');
        const catalog = loadCatalog();
        if (!catalog.mods.some((m) => m.folder === folder)) return sendJson(res, 404, { ok: false, error: 'mod folder not found' });
        const list = readExcludedMods();
        if (!list.includes(folder)) list.push(folder);
        writeExcludedMods(list);
        return sendJson(res, 200, { ok: true, excluded: list });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/deploy/exclude' && req.method === 'DELETE') {
      return readBodyJson(req).then((body) => {
        const folder = String((body && body.folder) || '');
        const list = readExcludedMods().filter((f) => f !== folder);
        writeExcludedMods(list);
        return sendJson(res, 200, { ok: true, excluded: list });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/tweak-patch/preview' && req.method === 'POST') {
      return readBodyJson(req).then((body) => {
        const candidates = findTweakPatchCandidates((body && (body.records || body.record)), body && body.property);
        return sendJson(res, 200, {
          ok: true,
          candidates: candidates.map((c) => ({
            stagingRel: c.stagingRel,
            folder: c.folder,
            modName: (loadCatalog().mods.find((m) => m.folder === c.folder) || {}).name || c.folder,
            removalCount: c.removalCount,
            sample: (c.removals[0] && c.removals[0].lines[0]) || '',
          })),
          totalFiles: candidates.length,
          totalRemovals: candidates.reduce((n, c) => n + c.removalCount, 0),
        });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/tweak-patch/apply' && req.method === 'POST') {
      return readBodyJson(req).then((body) => {
        const result = applyTweakPatch(loadCatalog(), (body && (body.records || body.record)), body && body.property, body && body.files);
        return sendJson(res, 200, { ok: true, ...result });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/frameworks/status' && req.method === 'GET') {
      return frameworkStatus(loadCatalog())
        .then((data) => sendJson(res, 200, data))
        .catch((err) => sendJson(res, 500, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/frameworks/download' && req.method === 'POST') {
      if (fwJob.running) return sendJson(res, 409, { ok: false, error: 'a framework download is already running' });
      return readBodyJson(req).then((body) => {
        const def = FW_DEFS.find((d) => d.key === String((body && body.key) || ''));
        if (!def) return sendJson(res, 400, { ok: false, error: 'unknown framework key' });
        if (!nexusSignedIn()) return sendJson(res, 400, { ok: false, error: 'sign in with Nexus in the Updates tab first' });
        runFrameworkDownload(def).catch(() => { /* recorded in fwJob */ });
        return sendJson(res, 200, { ok: true, started: def.key });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/frameworks/deploy' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        const result = await deployFramework(String((body && body.key) || ''));
        return sendJson(res, 200, result);
      }).catch((err) => sendJson(res, err.status || 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/frameworks/undo' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        const catalog = loadCatalog();
        void catalog;
        const result = await undoFrameworkDeploy(String((body && body.id) || ''));
        return sendJson(res, 200, result);
      }).catch((err) => sendJson(res, err.status || 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/game/status' && req.method === 'GET') {
      return Promise.all([isGameRunning(), getGameExeVersion()]).then(([running, exeVersion]) => {
        const cat = loadCatalog();
        return sendJson(res, 200, {
          ok: true,
          running,
          exeVersion: exeVersion || cat.gameVersion,
          outdatedFrameworks: cat.counts.outdatedFrameworks || 0,
          exePath: path.join(GAME_PATH, 'bin', 'x64', 'Cyberpunk2077.exe'),
        });
      }).catch((err) => sendJson(res, 500, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/game/launch' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        const via = body && body.via === 'steam' ? 'steam' : 'exe';
        const result = await launchGame(loadCatalog(), via, Boolean(body && body.force));
        return sendJson(res, 200, result);
      }).catch((err) => sendJson(res, err.status || 400, {
        ok: false,
        error: String(err.message || err),
        needsConfirm: Boolean(err.needsConfirm),
        warnings: err.warnings || [],
      }));
    }

    if (pathname === '/api/game/stop' && req.method === 'POST') {
      return isGameRunning().then(async (running) => {
        if (!running) return sendJson(res, 409, { ok: false, error: 'Cyberpunk 2077 is not running.' });
        const result = await stopGame();
        return sendJson(res, 200, result);
      }).catch((err) => sendJson(res, 500, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/plugins/disable' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        if (await isGameRunning()) return sendJson(res, 409, { ok: false, error: 'Cyberpunk 2077 is running. Close the game first.' });
        const rel = String((body && body.rel) || '').replace(/\\/g, '/');
        if (!/^red4ext\/plugins\/[^/]+$/.test(rel)) {
          return sendJson(res, 400, { ok: false, error: 'rel must be a single plugin folder like red4ext/plugins/in_world_navigation' });
        }
        const result = quarantineGamePaths([{ rel, kind: 'plugin', label: rel.split('/').pop() }], 'quar-plugin-');
        return sendJson(res, 200, { ok: true, ...result });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/cet-mods/disable' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        if (await isGameRunning()) return sendJson(res, 409, { ok: false, error: 'Cyberpunk 2077 is running. Close the game first.' });
        const rel = String((body && body.rel) || '').replace(/\\/g, '/');
        if (!/^bin\/x64\/plugins\/cyber_engine_tweaks\/mods\/[^/]+$/.test(rel)) {
          return sendJson(res, 400, { ok: false, error: 'rel must be a single CET mod folder like bin/x64/plugins/cyber_engine_tweaks/mods/<name>' });
        }
        const result = quarantineGamePaths([{ rel, kind: 'cet-mod', label: rel.split('/').pop() }], 'quar-cetmod-');
        return sendJson(res, 200, { ok: true, ...result });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/mods/update-job' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, job: { ...fwJob }, results: fwResults });
    }

    if (pathname === '/api/mods/update-download' && req.method === 'POST') {
      if (fwJob.running) return sendJson(res, 409, { ok: false, error: 'a download is already running' });
      return readBodyJson(req).then((body) => {
        const modId = String((body && body.modId) || '');
        if (!/^\d+$/.test(modId)) return sendJson(res, 400, { ok: false, error: 'invalid modId' });
        if (!nexusSignedIn()) return sendJson(res, 400, { ok: false, error: 'sign in with Nexus in the Updates tab first' });
        const m = (loadCatalog().mods || []).find((x) => String(x.modId) === modId);
        const def = { key: `mod${modId}`, label: m ? m.name : `Mod ${modId}`, modId };
        runFrameworkDownload(def).catch(() => { /* recorded in fwJob */ });
        return sendJson(res, 200, { ok: true, started: def.key });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/mods/deploy-update' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        const modId = String((body && body.modId) || '');
        if (!/^\d+$/.test(modId)) return sendJson(res, 400, { ok: false, error: 'invalid modId' });
        const result = await deployFramework(`mod${modId}`);
        return sendJson(res, 200, result);
      }).catch((err) => sendJson(res, err.status || 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/mods/updates' && req.method === 'GET') {
      const cat = loadCatalog();
      const { outdated, scannedAt, checked } = computeOutdated(cat);
      return sendJson(res, 200, {
        ok: true,
        scannedAt,
        checked,
        job: { ...updateScanJob },
        signedIn: nexusSignedIn(),
        outdated,
        deleteOldVersion: (() => { try { return readJsonFile(NEXUS_SETTINGS_FILE, {}).updateDeleteOldVersion !== false; } catch { return true; } })(),
      });
    }

    if (pathname === '/api/mods/scan-updates' && req.method === 'POST') {
      if (updateScanJob.running) return sendJson(res, 409, { ok: false, error: 'an update scan is already running' });
      if (!nexusSignedIn()) return sendJson(res, 400, { ok: false, error: 'sign in with Nexus in the Updates tab first' });
      return readBodyJson(req).then((body) => {
        const limit = body && Number.isFinite(Number(body.limit)) ? Math.max(1, Math.floor(Number(body.limit))) : 0;
        runUpdateScan(loadCatalog(), { force: Boolean(body && body.force), limit })
          .catch(() => { /* recorded in job state */ });
        return sendJson(res, 200, { ok: true, started: true });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/mods/update-install' && req.method === 'POST') {
      return readBodyJson(req).then(async (body) => {
        const modId = String((body && body.modId) || '');
        if (!/^\d+$/.test(modId)) return sendJson(res, 400, { ok: false, error: 'invalid modId' });
        const result = await installModUpdate(loadCatalog(), modId);
        return sendJson(res, 200, { ok: true, ...result });
      }).catch((err) => sendJson(res, err.status || 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname.startsWith('/api/mods/') && pathname.endsWith('/images') && req.method === 'GET') {
      const modId = pathname.slice('/api/mods/'.length, -'/images'.length);
      if (!/^\d+$/.test(modId)) return sendJson(res, 400, { ok: false, error: 'invalid modId' });
      return getModImages(modId)
        .then((data) => sendJson(res, 200, { ok: true, ...data }))
        .catch((err) => sendJson(res, 200, { ok: true, modId, mainImage: '', images: [], signedIn: nexusSignedIn(), error: String(err.message || err) }));
    }

    if (pathname === '/api/priority/order' && req.method === 'GET') {
      const cat = loadCatalog();
      const eff = effectivePriorityOrder(cat);
      return sendJson(res, 200, {
        ok: true,
        order: eff.folders,
        source: eff.source,
        savedAt: eff.savedAt,
        total: eff.folders.length,
        active: cat.mods.filter((m) => m.active).length,
      });
    }

    if (pathname === '/api/priority/order' && req.method === 'POST') {
      return readBodyJson(req).then((body) => {
        const cat = loadCatalog();
        const folders = (body && Array.isArray(body.folders)) ? body.folders.map((f) => String(f)) : [];
        const catalogSet = new Set(cat.mods.map((m) => m.folder.toLowerCase()));
        const cleanSet = new Set(folders.map((f) => f.toLowerCase()));
        if (folders.length !== cat.mods.length || cleanSet.size !== catalogSet.size || ![...catalogSet].every((f) => cleanSet.has(f))) {
          return sendJson(res, 400, { ok: false, error: 'order must list every mod in the collection exactly once' });
        }
        const byLower = new Map(cat.mods.map((m) => [m.folder.toLowerCase(), m.folder]));
        const ordered = folders.map((f) => byLower.get(f.toLowerCase()));
        writeJsonFile(PRIORITY_FILE, { folders: ordered, savedAt: new Date().toISOString() });
        deployCache = { mtime: 0, settingsMtime: 0, priorityMtime: 0, manifest: null };
        return sendJson(res, 200, { ok: true, count: ordered.length, savedAt: new Date().toISOString() });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/priority/reset' && req.method === 'POST') {
      try { fs.unlinkSync(PRIORITY_FILE); } catch { /* none */ }
      deployCache = { mtime: 0, settingsMtime: 0, priorityMtime: 0, manifest: null };
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/export/priority-order.json') {
      const cat = loadCatalog();
      const eff = effectivePriorityOrder(cat);
      return send(res, 200, JSON.stringify({
        format: 'night-city-priority-order',
        version: 1,
        source: eff.source,
        savedAt: eff.savedAt,
        generatedAt: new Date().toISOString(),
        profile: cat.profile,
        foldersInOrder: eff.folders,
      }, null, 2), {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="priority-order.json"',
      });
    }

    if (pathname === '/api/mods/update-settings' && req.method === 'GET') {
      let value = true;
      try { value = readJsonFile(NEXUS_SETTINGS_FILE, {}).updateDeleteOldVersion !== false; } catch { /* default */ }
      return sendJson(res, 200, { ok: true, deleteOldVersion: value });
    }

    if (pathname === '/api/mods/update-settings' && req.method === 'POST') {
      return readBodyJson(req).then((body) => {
        if (!body || typeof body.deleteOldVersion !== 'boolean') {
          return sendJson(res, 400, { ok: false, error: 'deleteOldVersion must be a boolean' });
        }
        const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
        settings.updateDeleteOldVersion = body.deleteOldVersion;
        writeJsonFile(NEXUS_SETTINGS_FILE, settings);
        deployCache = { mtime: 0, settingsMtime: 0, priorityMtime: 0, manifest: null };
        return sendJson(res, 200, { ok: true, deleteOldVersion: body.deleteOldVersion });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/settings' && req.method === 'GET') {
      const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
      return sendJson(res, 200, {
        ok: true,
        game: GAME_PATH,
        staging: STAGING,
        vortex: settings.vortex || '',
        profile: settings.profile || '',
        gameVersion: settings.gameVersion || '',
        deleteOldVersion: settings.updateDeleteOldVersion !== false,
      });
    }

    if (pathname === '/api/settings' && req.method === 'POST') {
      return readBodyJson(req).then((body) => {
        const settings = readJsonFile(NEXUS_SETTINGS_FILE, {});
        for (const field of ['game', 'staging', 'vortex', 'profile', 'gameVersion']) {
          if (body && typeof body[field] === 'string') settings[field] = body[field].trim();
        }
        writeJsonFile(NEXUS_SETTINGS_FILE, settings);
        return sendJson(res, 200, { ok: true, needsRestart: true, settings: {
          game: settings.game || GAME_PATH,
          staging: settings.staging || STAGING,
          vortex: settings.vortex || '',
          profile: settings.profile || '',
          gameVersion: settings.gameVersion || '',
        } });
      }).catch((err) => sendJson(res, 400, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/settings/detect' && req.method === 'GET') {
      return detectSetup()
        .then((data) => sendJson(res, 200, data))
        .catch((err) => sendJson(res, 500, { ok: false, error: String(err.message || err) }));
    }

    if (pathname === '/api/export/audit.md') {
      return send(res, 200, buildAuditMarkdown(loadCatalog()), {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': 'attachment; filename="cyberpunk-mod-audit.md"',
      });
    }

    if (pathname === '/api/export/catalog.csv') {
      return send(res, 200, buildCatalogCsv(loadCatalog()), {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="cyberpunk-mod-catalog.csv"',
      });
    }

    if (pathname === '/api/export/conflicts.csv') {
      return send(res, 200, buildConflictsCsv(loadCatalog()), {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="cyberpunk-conflicts.csv"',
      });
    }

    if (pathname === '/api/export/vortex-rules.csv') {
      return send(res, 200, buildRulesCsv(loadCatalog()), {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="vortex-rules-worksheet.csv"',
      });
    }

    if (pathname === '/api/export/redmod-order.json') {
      return send(res, 200, JSON.stringify(effectiveRedmodExport(loadCatalog()), null, 2), {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="V2077-load-order-recommended.json"',
      });
    }

    if (pathname.startsWith('/data/')) {
      const filePath = path.join(DATA_DIR, pathname.slice('/data/'.length));
      if (!filePath.startsWith(DATA_DIR + path.sep)) return send(res, 403, 'forbidden');
      if (!fs.existsSync(filePath)) return send(res, 404, 'not found');
      return serveFile(res, filePath);
    }

    let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname.slice(1));
    if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
      return send(res, 403, 'forbidden');
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }
    return serveFile(res, filePath);
  } catch (err) {
    console.error('[server]', err);
    return sendJson(res, 500, { ok: false, error: String(err.message || err) });
  }
});

function start(port = PORT, host = HOST) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('error', onError);
      reject(err);
    };
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      const address = server.address();
      const actualPort = address && typeof address === 'object' ? address.port : port;
      console.log('');
      console.log('  Overload — Cyberpunk 2077 Mod Manager');
      console.log(`  http://${host}:${actualPort}`);
      console.log(`  catalog: ${CATALOG_PATH}`);
      console.log('');
      resolve({ server, host, port: actualPort });
    });
  });
}

if (require.main === module) {
  loadCatalog();
  start(PORT).catch((err) => {
    console.error('[server]', err);
    process.exit(1);
  });
}

module.exports = { start, server, loadCatalog, buildAuditMarkdown, CATALOG_PATH, extractArchive, downloadToFile };
