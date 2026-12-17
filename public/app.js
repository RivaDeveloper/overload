'use strict';

const state = {
  catalog: null,
  tab: 'overview',
  q: '',
  status: 'all',
  category: 'all',
  tier: 'all',
  feature: 'all',
  frameworkOnly: false,
  sort: 'name',
  dir: 1,
  page: 1,
  perPage: 50,
  nexusSignedIn: false,
  _oauthPolling: false,
  _oauthUrl: '',
  _nexusJobRunning: false,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmt(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function modsLabel(n) {
  return `${fmt(n)} mod${Number(n) === 1 ? '' : 's'}`;
}

function fmtSize(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function fmtDate(iso) {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function pct(part, total) {
  return total ? Math.round((part / total) * 100) : 0;
}

function tierPill(tier) {
  const map = {
    obsolete: ['obsolete', 'Obsolete'],
    review: ['review', 'Review'],
    keep: ['keep', 'Keep'],
    framework: ['framework', 'Framework'],
    none: ['dim', 'Unaffected'],
  };
  const [cls, label] = map[tier] || map.none;
  return `<span class="pill ${cls}">${label}</span>`;
}

function statusPill(m) {
  if (m.stale) return '<span class="pill red">stale</span>';
  if (m.active) return '<span class="pill green">active</span>';
  return '<span class="pill inactive">inactive</span>';
}

function backupPill(m) {
  if (!m.inBackup) return '<span class="pill dim" title="Not found in the newest full Vortex backup">not tracked</span>';
  if (m.backupEnabled) return '<span class="pill green">enabled</span>';
  return '<span class="pill orange">disabled</span>';
}

function featureName(id) {
  const f = (state.catalog.features || []).find((x) => x.id === id);
  return f ? f.label : id;
}

function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('error', isError);
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 4200);
}

const TAB_TITLES = {
  overview: 'Overview', updates: 'Updates', fixpack: 'Fix & Order',
  catalog: 'Catalog', loadorder: 'Load Order', conflicts: 'Conflicts',
  audit: 'Audit', health: 'Health',
};

function setTab(tab) {
  state.tab = tab;
  const pageTitle = $('#page-title');
  if (pageTitle) pageTitle.textContent = TAB_TITLES[tab] || tab;
  $$('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
  $$('.panel').forEach((p) => p.classList.toggle('is-active', p.id === `tab-${tab}`));
  renderTab(tab);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderTab(tab) {
  if (!state.catalog) return;
  if (state.catalog.error) { renderWizard(); return; }
  if (tab === 'overview') renderOverview();
  if (tab === 'audit') renderAudit();
  if (tab === 'catalog') renderCatalog();
  if (tab === 'loadorder') renderLoadOrder();
  if (tab === 'conflicts') renderConflicts();
  if (tab === 'fixpack') renderFixpack();
  if (tab === 'health') renderHealth();
  if (tab === 'updates') renderUpdates();
}

async function loadCatalog() {
  const res = await fetch('/api/catalog', { cache: 'no-store' });
  if (!res.ok) throw new Error(`catalog request failed (${res.status})`);
  state.catalog = await res.json();
  const c = state.catalog;
  $('#generated-at').textContent = `Scanned ${fmtDate(c.generatedAt)}`;
  $('#profile-line').textContent = `profile ${c.profile} · ${fmt(c.counts.total)} folders · game ${c.gameVersion}`;
  $('#game-version').textContent = c.gameVersion;
  const av = $('#app-version');
  if (av && c.appVersion) av.textContent = `v${c.appVersion}`;
}

function renderOverview() {
  const c = state.catalog;
  const n = c.counts;
  const fw = c.health.frameworkSummary;
  const coreGaps = c.health.frameworks.filter((f) => f.core && f.status !== 'deployed');
  const extras = c.redmod.populatedExtras || [];
  const emptyRedmod = c.redmod.empty || [];
  const missing = c.redmod.missing || [];

  const actions = [];
  if (coreGaps.length) {
    actions.push({
      title: `Deploy ${coreGaps.length} core framework${coreGaps.length > 1 ? 's' : ''} before playing`,
      detail: `${coreGaps.map((f) => f.label).join(', ')} ${coreGaps.length > 1 ? 'are' : 'is'} absent from both the Vortex deployment and the game folder. ${fmt(fw.activeCET)} active mods deploy CET content, ${fmt(fw.activeReds)} deploy .reds and ${fmt(fw.activeArchive)} deploy archives.`,
      tag: '<span class="pill red">critical</span>',
      goto: 'health',
    });
  }
  if (n.obsolete) {
    actions.push({
      title: 'Disable the one confirmed obsolete mod',
      detail: 'Stash Filters (5298): the author confirms 2.5 added the same stash-filter feature. Keep the staging copy until you have tested vanilla filters.',
      tag: '<span class="pill obsolete">obsolete</span>',
      goto: 'audit',
    });
  }
  if (n.review) {
    actions.push({
      title: `Test ${n.review} partial-overlap mod${n.review > 1 ? 's' : ''}`,
      detail: 'Vehicle Customizer overlaps CrystalCoat/TWINTONE but may still cover unsupported vehicles and persist looks. Test before removing anything.',
      tag: '<span class="pill review">review</span>',
      goto: 'audit',
    });
  }
  if (n.staleDeployment) {
    actions.push({
      title: `Fix ${n.staleDeployment} stale deployment${n.staleDeployment > 1 ? 's' : ''}`,
      detail: `${c.health.staleDeployment.slice(0, 3).map((m) => m.name).join(', ')}${n.staleDeployment > 3 ? ', …' : ''} have deployment entries but zero files present in the game folder. Re-deploy or reinstall in Vortex.`,
      tag: '<span class="pill orange">deployment</span>',
      goto: 'health',
    });
  }
  if (extras.length || emptyRedmod.length || missing.length) {
    actions.push({
      title: `Reconcile REDmod: ${emptyRedmod.length} empty, ${extras.length} unlisted, ${missing.length} missing`,
      detail: `${emptyRedmod.length ? `Empty folders: ${emptyRedmod.map((x) => x.name).join(', ')}. Remove them instead of appending. ` : ''}${extras.length ? `Unlisted folders with files: ${extras.map((x) => x.name).join(', ')}. Append them after the stored order. ` : ''}${missing.length ? `Dead order entries: ${missing.map((x) => x.name).join(', ')}.` : ''}`,
      tag: '<span class="pill cyan">load order</span>',
      goto: 'loadorder',
    });
  }
  if (n.collisions) {
    actions.push({
      title: `Resolve ${n.collisionsDeployed} deployed collision${n.collisionsDeployed === 1 ? '' : 's'}${n.collisionsDormant ? ` + ${n.collisionsDormant} dormant` : ''}`,
      detail: 'The 8 Peachu packs share codes.txt; the three vehicle/prop pairs share archive paths, and Vortex currently deploys the winners shown in Conflicts. Two further .reds collisions involve inactive traffic mods, so they are dormant until one is re-enabled.',
      tag: '<span class="pill pink">conflicts</span>',
      goto: 'conflicts',
    });
  }
  if (n.disabledInBackup) {
    actions.push({
      title: `${n.disabledInBackup} mod${n.disabledInBackup === 1 ? ' was' : 's were'} disabled in the backup`,
      detail: 'Enabled flags come from the newest full Vortex backup (not the locked live database), so verify the current state in Vortex before mass changes.',
      tag: '<span class="pill dim">verify</span>',
      goto: 'health',
    });
  }
  actions.push({
    title: 'Check for mod & framework updates',
    detail: 'Scan compares every active mod and the core frameworks against the latest Nexus versions. Updates install in one click (staging + game, backed up).',
    tag: '<span class="pill cyan">updates</span>',
    goto: 'updates',
  });
  if (n.duplicateGroups) {
    actions.push({
      title: `Resolve ${n.duplicateGroups} duplicate mod install${n.duplicateGroups === 1 ? '' : 's'}`,
      detail: 'Same Nexus ID installed multiple times. Fix & Order lists each copy with a suggested keep and the extras to disable.',
      tag: '<span class="pill orange">duplicates</span>',
      goto: 'fixpack',
    });
  }
  if (n.brokenDeps) {
    actions.push({
      title: `Fix ${n.brokenDeps} broken dependencies`,
      detail: 'Active mods whose inferred framework requirement is not deployed. See Fix & Order for the per-mod list.',
      tag: '<span class="pill red">critical</span>',
      goto: 'fixpack',
    });
  }
  if (n.syncIssues) {
    actions.push({
      title: `${n.syncIssues} enabled/deployed sync mismatch${n.syncIssues === 1 ? '' : 'es'}`,
      detail: 'Backup enabled flags disagree with the live deployment. Fix & Order itemises them; re-deploy in Vortex to reconcile.',
      tag: '<span class="pill orange">sync</span>',
      goto: 'fixpack',
    });
  }

  const tiers = [
    ['obsolete', n.obsolete, 'var(--red)'],
    ['review', n.review, 'var(--orange)'],
    ['keep', n.keep, 'var(--green)'],
    ['framework', n.framework, 'var(--cyan)'],
    ['none', n.none, 'var(--dim)'],
  ];
  const total = n.total || 1;

  const featureCards = c.features
    .map((f) => ({ ...f, count: c.mods.filter((m) => (m.tags || []).includes(f.id)).length }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  $('#tab-overview').innerHTML = `
    ${state.appUpdate && state.appUpdate.updateAvailable ? `
      <div class="banner" style="border-color:var(--yellow)">
        <div class="banner-icon">&#8593;</div>
        <div>
          <h3>Overload ${esc(state.appUpdate.latestVersion)} is available</h3>
          <p>You are on v${esc(state.appUpdate.currentVersion || '')}. Grab the update from Nexus — your settings and collection data carry over.</p>
        </div>
        <div class="banner-actions"><a class="btn small" href="${esc(state.appUpdate.url || '#')}" target="_blank" rel="noopener">Open Nexus page</a></div>
      </div>` : ''}
    ${coreGaps.length ? `
      <div class="banner danger">
        <div class="banner-icon">&#9888;</div>
        <div>
          <h3>Framework deployment gap</h3>
          <p>${esc(coreGaps.map((f) => f.label).join(', '))} ${coreGaps.length > 1 ? 'have' : 'has'} staging folders and backup-enabled flags, but no deployed files and no expected binary in the game folder. The 2.51 install cannot load CET, redscript, ArchiveXL, TweakXL, Codeware, or RED4ext content until this is fixed. Verify in Vortex that these frameworks are enabled and deployed, then launch the game once to regenerate logs.</p>
        </div>
        <div class="banner-actions"><button class="btn small" data-goto="health">Open health</button></div>
      </div>` : `
      <div class="banner good">
        <div class="banner-icon">&#10003;</div>
        <div><h3>Core frameworks deployed</h3><p>All six core framework binaries were found in the game folder. Continue with the audit and load-order review.</p></div>
      </div>`}

    <div class="section-head"><h2>Collection at a glance</h2><div class="hint">Deployment is authoritative for activity · enabled flags come from the newest full Vortex backup</div></div>
    <div class="grid stats">
      <div class="card stat cyan"><div class="label">Staging folders</div><div class="value">${fmt(n.total)}</div><div class="foot">${fmt(n.deployed)} with deployment entries · ${fmt(n.active - n.deployed)} file-only</div></div>
      <div class="card stat green"><div class="label">Active mods</div><div class="value">${fmt(n.active)}</div><div class="foot">${fmt(n.deployedFiles)} deployed file entries</div></div>
      <div class="card stat"><div class="label">Inactive</div><div class="value">${fmt(n.inactive)}</div><div class="foot">${fmt(n.notInBackup)} absent from backup</div></div>
      <div class="card stat red"><div class="label">Obsolete</div><div class="value">${fmt(n.obsolete)}</div><div class="foot">confirmed by the mod author</div></div>
      <div class="card stat orange"><div class="label">Review</div><div class="value">${fmt(n.review)}</div><div class="foot">partial official-feature overlap</div></div>
      <div class="card stat pink"><div class="label">Direct collisions</div><div class="value">${fmt(n.collisions)}</div><div class="foot">${fmt(n.collisionsDeployed)} deployed · ${fmt(n.collisionsDormant)} dormant</div></div>
    </div>

    <div class="grid grid-4" style="margin-top:14px">
      <div class="card stat ${fw.deployed ? 'green' : 'red'}"><div class="label">Frameworks deployed</div><div class="value">${fw.deployed}/${fw.total}</div><div class="foot">${fw.absent} absent · ${fw.unmanaged} unmanaged</div></div>
      <div class="card stat ${coreGaps.length ? 'red' : 'green'}"><div class="label">Core framework gaps</div><div class="value">${coreGaps.length}</div><div class="foot">CET · RED4ext · redscript · ArchiveXL · TweakXL · Codeware</div></div>
      <div class="card stat orange"><div class="label">Backup-disabled</div><div class="value">${fmt(n.disabledInBackup)}</div><div class="foot">current state may differ</div></div>
      <div class="card stat"><div class="label">Unmanaged, non-vanilla</div><div class="value">${fmt(n.unmanagedActionable)}</div><div class="foot">${fmt(n.unmanagedFiles)} total outside deployment</div></div>
    </div>

    <div class="grid grid-2" style="margin-top:22px">
      <div>
        <div class="section-head"><h2>Start here</h2></div>
        <div class="card">
          <div class="actions">
            ${actions.map((a, i) => `
              <div class="action">
                <div class="num">${i + 1}</div>
                <div class="body"><strong>${esc(a.title)}</strong><span>${esc(a.detail)}</span></div>
                <div class="tag">${a.tag}</div>
                <button class="btn ghost small" data-goto="${a.goto}">Open</button>
              </div>`).join('') || '<div class="empty">Nothing urgent found.</div>'}
          </div>
        </div>
      </div>
      <div>
        <div class="section-head"><h2>Audit distribution</h2></div>
        <div class="card">
          <div class="chart-bar" role="img" aria-label="Audit tier distribution">
            ${tiers.map(([label, value, color]) => `<span style="width:${(value / total) * 100}%;background:${color}" title="${label}: ${fmt(value)}"></span>`).join('')}
          </div>
          <div class="chart-legend">
            ${tiers.map(([label, value, color]) => `<span><i style="background:${color}"></i>${label} ${fmt(value)} (${pct(value, total)}%)</span>`).join('')}
          </div>
          <p class="muted small" style="margin-top:14px">
            “Keep” means the mod is adjacent to an official feature but adds content or options vanilla does not provide.
            “Unaffected” means no official feature was found that overlaps it. This is not a judgment about quality or whether you use it.
          </p>
          <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn small" data-goto="audit">Open audit</button>
            <button class="btn ghost small" data-goto="catalog">Browse catalog</button>
          </div>
        </div>
      </div>
    </div>

    <div class="section-head"><h2>Official feature coverage</h2><div class="hint">${fmt(c.mods.filter((m) => (m.tags || []).length).length)} mods touch a feature that CDPR added or changed</div></div>
    <div class="grid grid-4">
      ${featureCards.map((f) => `
        <div class="card feature-card">
          <div class="version">Patch ${esc(f.version)}</div>
          <div class="count">${fmt(f.count)} mods</div>
          <h4>${esc(f.label)}</h4>
          <p>${esc(f.note)}</p>
          <a href="${esc(f.url)}" target="_blank" rel="noopener">Patch notes &rarr;</a>
        </div>`).join('')}
    </div>

    <div class="section-head"><h2>What this audit actually found</h2></div>
    <div class="card">
      <p style="font-size:13px;color:var(--muted);max-width:1100px">
        Only <strong style="color:var(--red)">one mod is confirmed obsolete</strong> by an official feature: <strong style="color:var(--text)">Stash Filters</strong>.
        CDPR added stash item filters in 2.5 and the author says the mod is no longer needed.
        Another mod, <strong style="color:var(--text)">Vehicle Customizer</strong>, overlaps CrystalCoat/TWINTONE but is not proven redundant.
        The other ${fmt(n.keep)} “keep” mods are cosmetic, body, pose, framework, bug-fix, or game-option mods that the official updates did not replace.
        The bigger problem is not obsolescence — it is that ${coreGaps.length} core frameworks appear undeployed while ${fmt(n.active)} mods remain active.
      </p>
    </div>
  `;
}

function renderAudit() {
  const c = state.catalog;
  const obsolete = c.mods.filter((m) => m.tier === 'obsolete');
  const review = c.mods.filter((m) => m.tier === 'review');
  const keep = c.mods.filter((m) => m.tier === 'keep');
  const curatedKeepIds = new Set(Object.keys({
    3400: 1, 23157: 1, 4319: 1, 16565: 1, 14945: 1, 24914: 1, 18837: 1, 24253: 1, 22872: 1, 15449: 1,
  }));
  const reviewedKeep = keep.filter((m) => curatedKeepIds.has(String(m.modId)));
  const featureKeep = keep.filter((m) => !curatedKeepIds.has(String(m.modId)));

  const auditCard = (m) => `
    <div class="card audit-card ${m.tier}">
      <h3>${esc(m.name)} ${statusPill(m)} ${m.stale ? '<span class="pill red">stale deployment</span>' : ''}</h3>
      <div class="muted small">Nexus ${esc(m.modId || '—')} · v${esc(m.version || m.fileVersion || '—')} · ${esc(m.category)} · folder <span class="mono">${esc(m.folder)}</span></div>
      <p class="reason">${esc(m.audit ? m.audit.reason : '')}</p>
      <p class="action"><strong>Action:</strong> ${esc(m.audit ? m.audit.action : '')}</p>
      <div class="links">
        ${m.homepage ? `<a href="${esc(m.homepage)}" target="_blank" rel="noopener">Nexus page</a>` : ''}
        ${m.audit && m.audit.source ? `<a href="${esc(m.audit.source)}" target="_blank" rel="noopener">Source / patch notes</a>` : ''}
        <span class="dim">confidence: ${esc((m.audit && m.audit.confidence) || 'n/a')}</span>
      </div>
    </div>`;

  $('#tab-audit').innerHTML = `
    <div class="notice">
      The audit compares each mod against features CDPR added in 2.0, 2.2, 2.3 and 2.5. A related official feature is <em>not</em> enough to call a mod obsolete:
      it must offer the same functionality and no meaningful extra. Cosmetic, body, pose, framework and bug-fix mods are explicitly treated as still useful unless proven otherwise.
    </div>

    <div class="section-head"><h2>Confirmed obsolete</h2><div class="hint">${modsLabel(obsolete.length)}</div></div>
    <div class="grid grid-2">
      ${obsolete.map(auditCard).join('') || '<div class="card empty">No confirmed obsolete mods.</div>'}
    </div>

    <div class="section-head"><h2>Review before removing</h2><div class="hint">${modsLabel(review.length)} · partial overlap only</div></div>
    <div class="grid grid-2">
      ${review.map(auditCard).join('') || '<div class="card empty">No partial-overlap mods.</div>'}
    </div>

    <div class="section-head"><h2>Hand-reviewed and kept</h2><div class="hint">${modsLabel(reviewedKeep.length)}</div></div>
    <div class="grid grid-2">
      ${reviewedKeep.map(auditCard).join('') || '<div class="card empty">None.</div>'}
    </div>

    <div class="section-head"><h2>Official-feature adjacent, but additive</h2><div class="hint">${modsLabel(featureKeep.length)} · automatic tag, not obsolete</div></div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Mod</th><th>Nexus</th><th>Status</th><th>Related feature</th><th>Why it stays</th></tr></thead>
        <tbody>
          ${featureKeep.map((m) => `
            <tr class="clickable" data-folder="${esc(m.folder)}">
              <td class="name-cell"><strong>${esc(m.name)}</strong><span class="folder">${esc(m.folder)}</span></td>
              <td class="mono">${esc(m.modId || '—')}</td>
              <td>${statusPill(m)}</td>
              <td>${esc(featureName((m.tags || [])[0]) || '—')}</td>
              <td class="muted small">${esc(m.audit ? m.audit.reason : '')}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <p class="muted small" style="margin-top:10px">Click a row for the full rationale, deployment counts and Nexus link. ${fmt(c.counts.none)} further mods had no detectable official-feature overlap and are marked unaffected.</p>
  `;
}

function catalogSkeleton() {
  const c = state.catalog;
  const categories = [...new Set(c.mods.map((m) => m.category))].sort((a, b) => a.localeCompare(b));
  const tiers = [
    ['obsolete', 'Obsolete'], ['review', 'Review'], ['keep', 'Keep'],
    ['framework', 'Framework'], ['none', 'Unaffected'],
  ];
  $('#tab-catalog').innerHTML = `
    <div class="toolbar">
      <div class="grow"><input id="cat-q" type="search" placeholder="Search name, folder, Nexus ID, author, description, plugin…" value="${esc(state.q)}" autocomplete="off"></div>
      <select id="cat-status" aria-label="Status">
        ${[['all', 'All statuses'], ['active', 'Active'], ['inactive', 'Inactive'], ['stale', 'Stale deployment']].map(([v, l]) => `<option value="${v}" ${state.status === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <select id="cat-category" aria-label="Category">
        <option value="all">All categories</option>
        ${categories.map((cat) => `<option value="${esc(cat)}" ${state.category === cat ? 'selected' : ''}>${esc(cat)}</option>`).join('')}
      </select>
      <select id="cat-tier" aria-label="Audit tier">
        <option value="all">All tiers</option>
        ${tiers.map(([v, l]) => `<option value="${v}" ${state.tier === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <select id="cat-feature" aria-label="Official feature">
        <option value="all">All features</option>
        ${c.features.map((f) => `<option value="${f.id}" ${state.feature === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}
      </select>
      <label class="check"><input id="cat-fw" type="checkbox" ${state.frameworkOnly ? 'checked' : ''}> Frameworks only</label>
      <button class="btn ghost small" id="cat-reset">Reset</button>
    </div>

    <div class="section-head" style="margin-top:0"><h2>Catalog</h2><div class="hint" id="cat-count"></div></div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            ${sortTh('name', 'Mod')}
            ${sortTh('modId', 'Nexus')}
            ${sortTh('category', 'Category')}
            ${sortTh('active', 'Status')}
            ${sortTh('deployedFiles', 'Deployed')}
            ${sortTh('backupEnabled', 'Backup')}
            ${sortTh('tier', 'Audit')}
            ${sortTh('version', 'Version')}
            ${sortTh('installed', 'Installed')}
          </tr>
        </thead>
        <tbody id="cat-body"></tbody>
      </table>
    </div>
    <div class="pager" id="cat-pager"></div>
  `;

  $('#cat-q').addEventListener('input', (e) => { state.q = e.target.value; state.page = 1; updateCatalog(); });
  $('#cat-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; updateCatalog(); });
  $('#cat-category').addEventListener('change', (e) => { state.category = e.target.value; state.page = 1; updateCatalog(); });
  $('#cat-tier').addEventListener('change', (e) => { state.tier = e.target.value; state.page = 1; updateCatalog(); });
  $('#cat-feature').addEventListener('change', (e) => { state.feature = e.target.value; state.page = 1; updateCatalog(); });
  $('#cat-fw').addEventListener('change', (e) => { state.frameworkOnly = e.target.checked; state.page = 1; updateCatalog(); });
  $('#cat-reset').addEventListener('click', () => {
    state.q = ''; state.status = 'all'; state.category = 'all'; state.tier = 'all';
    state.feature = 'all'; state.frameworkOnly = false; state.page = 1; state.sort = 'name'; state.dir = 1;
    catalogSkeleton();
  });
  $$('th.sortable', $('#tab-catalog')).forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.sort === key) state.dir *= -1;
      else { state.sort = key; state.dir = 1; }
      updateCatalog();
      $$('th.sortable', $('#tab-catalog')).forEach((x) => x.classList.toggle('sorted', x.dataset.sort === key));
      updateCatalog();
    });
  });
}

function sortTh(key, label) {
  const arrow = state.sort === key ? `<span class="arrow">${state.dir === 1 ? '↑' : '↓'}</span>` : '';
  return `<th class="sortable" data-sort="${key}">${label}${arrow}</th>`;
}

function filteredMods() {
  const c = state.catalog;
  const q = state.q.trim().toLowerCase();
  let list = c.mods;
  if (state.status === 'active') list = list.filter((m) => m.active && !m.stale);
  else if (state.status === 'inactive') list = list.filter((m) => !m.active);
  else if (state.status === 'stale') list = list.filter((m) => m.stale);
  if (state.category !== 'all') list = list.filter((m) => m.category === state.category);
  if (state.tier !== 'all') list = list.filter((m) => m.tier === state.tier);
  if (state.feature !== 'all') list = list.filter((m) => (m.tags || []).includes(state.feature));
  if (state.frameworkOnly) list = list.filter((m) => m.tier === 'framework');
  if (q) {
    list = list.filter((m) => {
      const hay = [m.name, m.folder, m.modId, m.author, m.description, m.category, (m.plugins || []).join(' '), (m.archives || []).join(' ')].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }
  const key = state.sort;
  const dir = state.dir;
  return list.slice().sort((a, b) => {
    let av = a[key];
    let bv = b[key];
    if (key === 'active') { av = a.active ? 2 : 1; bv = b.active ? 2 : 1; }
    if (key === 'backupEnabled') { av = a.backupEnabled ? 2 : a.inBackup ? 1 : 0; bv = b.backupEnabled ? 2 : b.inBackup ? 1 : 0; }
    if (key === 'tier') {
      const rank = { obsolete: 5, review: 4, keep: 3, framework: 2, none: 1 };
      av = rank[a.tier] || 0; bv = rank[b.tier] || 0;
    }
    if (key === 'modId' || key === 'deployedFiles' || key === 'presentFiles') { av = Number(av) || 0; bv = Number(bv) || 0; }
    if (key === 'installed') { av = Number(a.installedTs) || 0; bv = Number(b.installedTs) || 0; }
    if (typeof av === 'string' || typeof bv === 'string') {
      return String(av || '').localeCompare(String(bv || '')) * dir;
    }
    return ((av > bv) - (av < bv)) * dir;
  });
}

function updateCatalog() {
  if (state.tab !== 'catalog' || !$('#cat-body')) return;
  const list = filteredMods();
  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / state.perPage));
  if (state.page > pages) state.page = pages;
  const start = (state.page - 1) * state.perPage;
  const slice = list.slice(start, start + state.perPage);

  $('#cat-count').textContent = `${fmt(total)} of ${fmt(state.catalog.mods.length)} mods · ${fmt(state.catalog.counts.active)} active in collection`;
  $('#cat-body').innerHTML = slice.map((m) => `
    <tr class="clickable" data-folder="${esc(m.folder)}">
      <td class="name-cell"><strong>${esc(m.name)}</strong><span class="folder">${esc(m.folder)}</span></td>
      <td class="mono">${esc(m.modId || '—')}</td>
      <td>${esc(m.category)}</td>
      <td>${statusPill(m)}${m.emptyStaging ? ' <span class="pill orange">empty</span>' : ''}${m.tier === 'framework' ? ' <span class="pill cyan">framework</span>' : ''}</td>
      <td class="num">${fmt(m.deployedFiles)}</td>
      <td>${backupPill(m)}</td>
      <td>${tierPill(m.tier)}</td>
      <td class="mono">${esc(m.version || m.fileVersion || '—')}</td>
      <td class="mono nowrap">${m.installedDate ? esc(m.installedDate.slice(0, 10)) : '—'}</td>
    </tr>`).join('') || '<tr><td colspan="9" class="empty">No mods match these filters.</td></tr>';

  $('#cat-pager').innerHTML = `
    <span>Page ${state.page} of ${pages}</span>
    <button class="btn ghost small" data-page="prev" ${state.page <= 1 ? 'disabled' : ''}>Previous</button>
    <button class="btn ghost small" data-page="next" ${state.page >= pages ? 'disabled' : ''}>Next</button>
  `;
  $$('[data-page]', $('#cat-pager')).forEach((btn) => btn.addEventListener('click', () => {
    state.page += btn.dataset.page === 'next' ? 1 : -1;
    updateCatalog();
  }));
}

function renderCatalog() {
  catalogSkeleton();
  updateCatalog();
}

function renderLoadOrder() {
  const c = state.catalog;
  const r = c.redmod;
  const unlisted = r.populatedExtras || [];
  const empty = r.empty || [];
  const eff = state.redmodEffective || null;
  const byFolder = new Map(r.rows.map((row) => [row.folder, row]));
  const orderedFolders = eff ? eff.order : r.rows.map((row) => row.folder);
  const rowsHtml = orderedFolders.map((folder) => byFolder.get(folder)).filter(Boolean);

  $('#tab-loadorder').innerHTML = `
    <div class="notice">
      <strong>Edit the order right here.</strong> Drag rows (or use the ↑ / ↓ buttons), then click
      <strong>Save order to game</strong>. Earlier entries win conflicts in REDmod. Saving writes the
      <span class="mono">V2077\\Load Order</span> JSON in your game folder (previous file backed up next to it)
      and remembers your order in this app. Vortex keeps its own copy in its database — if you re-deploy in
      Vortex afterwards it may overwrite this file, so after saving here, avoid a Vortex deploy or re-save the order.
      Cyberpunk 2077 must be closed to save.
      <span id="ro-source">${eff ? (eff.source === 'app' ? `<span class="pill green">app-saved order</span>` : `<span class="pill cyan">Vortex order</span>`) : ''}</span>
    </div>

    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px;align-items:center">
      <button class="btn small" id="ro-save">Save order to game</button>
      <button class="btn ghost small" id="ro-reset">Restore Vortex order</button>
      <span class="muted small" id="ro-note">Earlier = higher priority (wins conflicts).</span>
    </div>

    <div class="grid grid-4" style="margin-top:16px">
      <div class="card stat cyan"><div class="label">Game mod folders</div><div class="value">${fmt(r.folderCount)}</div><div class="foot">actual folders on disk</div></div>
      <div class="card stat yellow"><div class="label">Stored order entries</div><div class="value">${fmt(r.orderCount)}</div><div class="foot">Vortex backup profile ${esc(c.profile)}</div></div>
      <div class="card stat orange"><div class="label">Unlisted with files</div><div class="value">${fmt(unlisted.length)}</div><div class="foot">${unlisted.map((x) => esc(x.name)).join(', ') || 'none'}</div></div>
      <div class="card stat red"><div class="label">Empty folders</div><div class="value">${fmt(empty.length)}</div><div class="foot">${empty.map((x) => esc(x.name)).join(', ') || 'none'} · remove, do not append</div></div>
    </div>

    ${r.missing.length ? `<div class="notice danger" style="margin-top:14px"><strong>${fmt(r.missing.length)} dead order entr${r.missing.length === 1 ? 'y' : 'ies'}:</strong> ${r.missing.map((x) => esc(x.name)).join(', ')}. Vortex references ${r.missing.length === 1 ? 'a folder' : 'folders'} that no longer exist on disk. Remove ${r.missing.length === 1 ? 'it' : 'them'} from the load order.</div>` : ''}

    <div class="section-head"><h2>REDmod order editor</h2><div class="hint">drag to reorder · populated folders only</div></div>
    <div class="table-wrap">
      <table>
        <thead><tr><th></th><th>#</th><th>Folder</th><th>REDmod name</th><th>Files</th><th>Stored index</th><th>Status</th><th>Move</th></tr></thead>
        <tbody id="ro-body">
          ${rowsHtml.map((row, idx) => `
            <tr draggable="true" data-folder="${esc(row.folder)}" data-idx="${idx}">
              <td class="mono dim" style="cursor:grab" title="Drag to reorder">⠿</td>
              <td class="num mono ro-num">${idx + 1}</td>
              <td class="mono">${esc(row.folder)}</td>
              <td><strong>${esc(row.name)}</strong><div class="dim small">${esc(row.folder)}</div></td>
              <td class="num">${fmt(row.files)}</td>
              <td class="num">${row.inOrder ? fmt(row.storedIndex) : '—'}</td>
              <td>${row.status === 'ordered' ? '<span class="pill cyan">ordered</span>' : '<span class="pill orange">append</span>'}</td>
              <td class="nowrap"><button class="btn ghost small" data-move="-1" title="Move up">↑</button> <button class="btn ghost small" data-move="1" title="Move down">↓</button></td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>

    <div class="section-head"><h2>Global priority order (all mods)</h2><div class="hint">like Vortex's mod list · bottom wins file conflicts</div></div>
    <div class="notice">
      This is the deployment priority for the <strong>whole collection</strong> (frameworks included — put ArchiveXL at the top if you want it to load first).
      When two mods ship the same game file, the one <strong>lower</strong> in this list wins. Saving applies to deploy-kit manifests generated from now on
      (winners are resolved in this order instead of Vortex's last deployment). Vortex keeps its own priority in its database — use
      <span class="mono">Export priority JSON</span> to mirror this order there manually if you still deploy in Vortex.
      <span id="prio-source"></span>
    </div>
    <div class="toolbar" style="margin-top:12px">
      <div class="grow"><input id="prio-q" type="search" placeholder="Search mods to find one (e.g. ArchiveXL)…" autocomplete="off"></div>
      <button class="btn small" id="prio-save">Save priority order</button>
      <button class="btn ghost small" id="prio-reset">Reset to default</button>
      <a class="btn ghost small" href="/api/export/priority-order.json" download>Export priority JSON</a>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>#</th><th>Mod</th><th>Nexus</th><th>Version</th><th>Status</th><th>Move</th></tr></thead>
        <tbody id="prio-body"><tr><td colspan="6" class="empty">Loading priority order…</td></tr></tbody>
      </table>
    </div>

    ${empty.length ? `
      <div class="section-head"><h2>Empty REDmod folders</h2><div class="hint">No files · not part of the order</div></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Folder</th><th>Stored index</th><th>Recommendation</th></tr></thead>
          <tbody>
            ${empty.map((x) => `
              <tr>
                <td><strong>${esc(x.name)}</strong><div class="dim small mono">${esc(x.folder)}</div></td>
                <td class="num">${x.inOrder ? fmt(x.storedIndex) : '—'}</td>
                <td>${x.inOrder ? '<span class="pill orange">dead order entry</span>' : '<span class="pill dim">stray folder</span>'} Quarantine it from the Fix &amp; Order tab, then remove the dead Vortex entry and re-deploy.</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>` : ''}

    <div class="grid grid-2" style="margin-top:18px">
      <div class="card">
        <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">Two places store this order</h3>
        <p class="muted small" style="margin-top:10px">
          <strong style="color:var(--text)">Vortex</strong> keeps its order in its own database and rewrites
          <span class="mono">V2077\\Load Order\\V2077-load-order-${esc(c.profile)}.json</span> on every deploy.
          <strong style="color:var(--text)">This app</strong> writes that same JSON file directly (with a timestamped backup).
          If you edit here and later deploy in Vortex, copy your order into Vortex's Load Order page first — or just press
          <strong>Save order to game</strong> again after deploying.
        </p>
        <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
          <a class="btn ghost small" href="/api/export/redmod-order.json" download>Download order JSON</a>
          <a class="btn ghost small" href="/api/export/audit.md" download>Download audit</a>
        </div>
      </div>
      <div class="card">
        <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">Unlisted and empty folders</h3>
        <p class="muted small" style="margin-top:10px">
          Vortex’s stored order contains ${fmt(r.orderCount)} entries but the game has ${fmt(r.folderCount)} REDmod folders.
          A folder that is not in the stored order has no declared precedence. If it contains files, append it after the stored order; if it is empty, remove it.
        </p>
        ${unlisted.length ? `<div class="chips" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${unlisted.map((x) => `<span class="pill cyan">append: ${esc(x.name)} (${fmt(x.files)} files)</span>`).join('')}</div>` : '<p class="muted small" style="margin-top:10px">No populated folder is missing from the stored order.</p>'}
        ${empty.length ? `<p class="muted small" style="margin-top:12px"><strong style="color:var(--orange)">Empty:</strong> ${empty.map((x) => esc(x.name)).join(', ')}. These are leftovers, not load-order candidates.</p>` : ''}
      </div>
    </div>
  `;

  bindRedmodEditor();
  loadPriorityEditor();
  if (!eff) loadRedmodOrder();
}

function renumberRedmodRows() {
  $$('#ro-body tr').forEach((tr, i) => {
    const cell = tr.querySelector('.ro-num');
    if (cell) cell.textContent = String(i + 1);
    tr.dataset.idx = String(i);
  });
}

function bindRedmodEditor() {
  const body = $('#ro-body');
  if (!body) return;
  let dragged = null;
  body.querySelectorAll('tr[data-folder]').forEach((tr) => {
    tr.addEventListener('dragstart', (e) => {
      dragged = tr;
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', tr.dataset.folder); } catch { /* noop */ }
      tr.style.opacity = '0.45';
    });
    tr.addEventListener('dragend', () => {
      tr.style.opacity = '';
      dragged = null;
      renumberRedmodRows();
    });
    tr.addEventListener('dragover', (e) => {
      if (!dragged || dragged === tr) return;
      e.preventDefault();
      const rect = tr.getBoundingClientRect();
      const after = (e.clientY - rect.top) > rect.height / 2;
      if (after) tr.after(dragged); else tr.before(dragged);
      renumberRedmodRows();
    });
  });
  $$('#ro-body [data-move]').forEach((btn) => btn.addEventListener('click', () => {
    const tr = btn.closest('tr');
    if (!tr) return;
    const dir = Number(btn.dataset.move);
    if (dir < 0) tr.previousElementSibling && tr.parentNode.insertBefore(tr, tr.previousElementSibling);
    if (dir > 0) tr.nextElementSibling && tr.parentNode.insertBefore(tr.nextElementSibling, tr);
    renumberRedmodRows();
  }));

  const saveBtn = $('#ro-save');
  if (saveBtn) saveBtn.addEventListener('click', async () => {
    const folders = $$('#ro-body tr').map((tr) => tr.dataset.folder);
    if (!window.confirm(`Save this REDmod order into the game?\n\n${folders.map((f, i) => `${i + 1}. ${f}`).join('\n')}\n\nCyberpunk 2077 must be closed. The previous load-order file will be backed up.`)) return;
    saveBtn.disabled = true;
    try {
      const res = await fetch('/api/redmod/order', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folders }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `save failed (${res.status})`);
      state.redmodEffective = { order: data.order, source: 'app', savedAt: new Date().toISOString() };
      toast(`Load order saved to game (${fmt(data.count)} folders). Backup: ${data.backup ? 'created' : 'none needed'}.`);
      renderLoadOrder();
    } catch (err) {
      toast(String(err.message || err), true);
    } finally { saveBtn.disabled = false; }
  });

  const resetBtn = $('#ro-reset');
  if (resetBtn) resetBtn.addEventListener('click', async () => {
    if (!window.confirm('Restore the Vortex REDmod order and discard the app-saved order?')) return;
    resetBtn.disabled = true;
    try {
      const res = await fetch('/api/redmod/order/reset', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `reset failed (${res.status})`);
      state.redmodEffective = { order: data.order, source: 'vortex', savedAt: '' };
      toast('Vortex REDmod order restored to the game file.');
      renderLoadOrder();
    } catch (err) {
      toast(String(err.message || err), true);
    } finally { resetBtn.disabled = false; }
  });
}

async function loadRedmodOrder() {
  try {
    const res = await fetch('/api/redmod/order', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    state.redmodEffective = { order: data.order, source: data.source, savedAt: data.savedAt };
    if (state.tab === 'loadorder') renderLoadOrder();
  } catch { /* keep catalog order */ }
}


function renderConflicts() {
  const c = state.catalog;
  const u = c.unmanaged;
  const isMeta = (rel) => /^fomod[\\/]/i.test(rel) || /(^|[\\/])(info|moduleconfig)\.xml$/i.test(rel) || /readme/i.test(rel);
  const all = c.collisions || [];
  const live = all.filter((x) => x.deployed);
  const metaCollisions = all.filter((x) => isMeta(x.rel));
  const inactiveCollisions = all.filter((x) => !x.deployed && !isMeta(x.rel));
  const showInactive = Boolean(state.confShowInactive);
  const showMeta = Boolean(state.confShowMeta);
  const visible = all.filter((x) =>
    (x.deployed || showInactive) && (showMeta || !isMeta(x.rel)));

  const classLabel = {
    'mod-archive': 'mod archive',
    'plugin': 'ASI/plugin',
    'framework-config': 'framework config',
    'framework-log': 'framework log',
    'framework-file': 'framework file',
    'mod-generated': 'mod-generated',
    'redmod': 'REDmod',
    'reshade': 'ReShade',
    'manual-install': 'manual install',
    'cet-runtime': 'CET runtime',
    'cet-leftover': 'CET leftover',
    'mixed': 'mixed',
    'other': 'other',
    'vanilla-archive': 'vanilla archive',
    'game-runtime': 'game runtime',
  };
  const noisy = ['vanilla-archive', 'game-runtime', 'cet-runtime', 'framework-log', 'mod-generated'];
  const actionableClasses = (u.byClass || []).filter((x) => !noisy.includes(x.key));
  const modName = (folder) => (c.mods.find((x) => x.folder === folder) || {}).name || folder;

  $('#tab-conflicts').innerHTML = `
    <div class="notice">
      <strong>What is a conflict?</strong> Two or more mods try to install the <em>same file</em>. Only one can win — the one currently in your game.
      Below, “in your game now” is that winner; the others are loaded only if you enable them. Installer leftovers (fomod/readme files) and conflicts between mods you have <em>disabled</em> are hidden by default because they can't hurt your game right now.
    </div>

    <div class="grid grid-4" style="margin-top:16px">
      <div class="card stat pink"><div class="label">Live conflicts in your game</div><div class="value">${fmt(live.length)}</div><div class="foot">files claimed by 2+ enabled mods</div></div>
      <div class="card stat"><div class="label">Inactive-only clashes</div><div class="value">${fmt(inactiveCollisions.length)}</div><div class="foot">matter only if you enable those mods</div></div>
      <div class="card stat"><div class="label">Installer metadata files</div><div class="value">${fmt(metaCollisions.length)}</div><div class="foot">fomod/readme files — harmless, hidden by default</div></div>
      <div class="card stat"><div class="label">Extra files in game folder</div><div class="value">${fmt(c.counts.unmanagedActionable)}</div><div class="foot">not managed by Vortex (details below)</div></div>
    </div>

    <div class="toolbar" style="margin-top:14px">
      <label class="check"><input type="checkbox" id="conf-show-inactive" ${showInactive ? 'checked' : ''}> Also show conflicts for mods that aren't enabled</label>
      <label class="check"><input type="checkbox" id="conf-show-meta" ${showMeta ? 'checked' : ''}> Also show installer files (fomod/readme)</label>
      <span class="muted small">Showing ${fmt(visible.length)} of ${fmt(all.length)} shared files</span>
    </div>

    <div class="section-head"><h2>Files claimed by more than one mod</h2><div class="hint">click a mod name for details</div></div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Shared file</th><th>In your game now</th><th>Also wants this file</th><th>Status</th></tr></thead>
        <tbody>
          ${visible.map((col) => {
            const loserNames = col.losers.map(modName);
            const shown = loserNames.slice(0, 4).join(', ');
            const extra = loserNames.length > 4 ? ` <span class="dim">+${fmt(loserNames.length - 4)} more</span>` : '';
            return `
            <tr>
              <td class="mono">${esc(col.rel)}</td>
              <td>${col.deployed && col.winnerName ? `<strong>${esc(col.winnerName)}</strong><div class="dim small mono">${esc(col.winner)}</div>` : '<span class="dim">Nothing — this file is not in the game right now</span>'}</td>
              <td class="small">${esc(shown)}${extra}</td>
              <td>${col.deployed ? '<span class="pill green">Live</span>' : '<span class="pill dim">Not enabled</span>'}</td>
            </tr>`;
          }).join('') || '<tr><td colspan="4" class="empty">Nothing to show with the current filters — enable “also show…” above to see inactive/installer clashes.</td></tr>'}
        </tbody>
      </table>
    </div>
    <p class="muted small" style="margin-top:10px">
      Conflicts <em>inside</em> archive files (same internal mesh/material in different archives) can't be seen from file paths alone, so this list is a floor, not the full count.
      To change a winner: enable/disable the mods in Vortex (or set global priority in Load Order for deploy-kit installs), then redeploy.
    </p>
    <div class="pager"><a class="btn ghost small" href="/api/export/conflicts.csv" download>Download conflicts CSV</a><a class="btn ghost small" href="/api/export/vortex-rules.csv" download>Download Vortex rule worksheet</a></div>

    <div class="section-head"><h2>Extra files in your game folder</h2><div class="hint">not managed by Vortex — classified, never auto-deleted</div></div>
    <div class="notice">
      The game ships files Vortex never deployed, so the full count (${fmt(c.counts.unmanagedFiles)}) is mostly vanilla/runtime noise.
      ${fmt(c.counts.unmanagedActionable)} files sit in mod/plugin/framework/generated categories — logs, configs and generated caches are expected; review anything marked “plugin” or “manual install”.
    </div>
    <div class="grid grid-4" style="margin-top:12px">
      ${actionableClasses.map((x) => `
        <div class="card stat">
          <div class="label">${esc(classLabel[x.key] || x.key)}</div>
          <div class="value">${fmt(x.files)}</div>
          <div class="foot">${fmt(x.groups)} group${x.groups === 1 ? '' : 's'}</div>
        </div>`).join('')}
    </div>
    <details class="adv-details" style="margin-top:12px">
      <summary class="adv-summary">Show all ${fmt(u.totalGroups)} groups in detail</summary>
      <div class="table-wrap" style="margin-top:10px">
        <table>
          <thead><tr><th>Group</th><th>Class</th><th>Files</th><th>Samples</th></tr></thead>
          <tbody>
            ${u.groups.map((g) => `
              <tr>
                <td class="mono">${esc(g.key)}</td>
                <td><span class="pill ${['vanilla-archive', 'game-runtime'].includes(g.cls) ? 'dim' : 'cyan'}">${esc(classLabel[g.cls] || g.cls)}</span></td>
                <td class="num">${fmt(g.count)}</td>
                <td class="dim small mono">${g.sample.map(esc).join('<br>')}</td>
              </tr>`).join('') || '<tr><td colspan="4" class="empty">None.</td></tr>'}
          </tbody>
        </table>
      </div>
    </details>
  `;

  const inactiveCb = $('#conf-show-inactive');
  if (inactiveCb) inactiveCb.addEventListener('change', () => { state.confShowInactive = inactiveCb.checked; renderConflicts(); });
  const metaCb = $('#conf-show-meta');
  if (metaCb) metaCb.addEventListener('change', () => { state.confShowMeta = metaCb.checked; renderConflicts(); });
}

function renderFixpack() {
  const c = state.catalog;
  const f = c.fixpack;
  if (!f) {
    $('#tab-fixpack').innerHTML = '<div class="notice warn">This catalog predates the Fix &amp; Order pack. Click <strong>Rescan</strong> to rebuild it.</div>';
    return;
  }
  const s = f.summary;
  const pillFor = (status) => status === 'pass'
    ? '<span class="pill green">pass</span>'
    : status === 'fail' ? '<span class="pill red">fail</span>' : '<span class="pill orange">warn</span>';
  const syncRows = []
    .concat((f.sync.enabledNotDeployed || []).map((m) => [m, 'enabled, not deployed']))
    .concat((f.sync.disabledButActive || []).map((m) => [m, 'disabled in backup, but active']))
    .concat((f.sync.presentOnly || []).map((m) => [m, 'present in game, no deployment entry']));

  $('#tab-fixpack').innerHTML = `
    <div class="notice">
      <strong>Work this page top to bottom.</strong> The fix plan is ordered by importance — steps marked “In Vortex” are done in Vortex with the game closed; everything else happens here with the buttons provided. File removals go through the reversible Quarantine.
    </div>

    <div class="grid grid-4" style="margin-top:16px">
      <div class="card stat ${s.readinessFail ? 'red' : 'green'}"><div class="label">Readiness fails</div><div class="value">${fmt(s.readinessFail)}</div><div class="foot">${fmt(s.readinessWarn)} warnings</div></div>
      <div class="card stat orange"><div class="label">Duplicate groups</div><div class="value">${fmt(s.duplicateGroups)}</div><div class="foot">${fmt(s.duplicateExtras)} extra copies</div></div>
      <div class="card stat ${s.brokenDeps ? 'red' : 'green'}"><div class="label">Broken dependencies</div><div class="value">${fmt(s.brokenDeps)}</div><div class="foot">inferred framework requirements</div></div>
      <div class="card stat cyan"><div class="label">Log error lines</div><div class="value">${fmt(f.logSummary.errorLines)}</div><div class="foot">${fmt(f.logSummary.withErrors)} of ${fmt(f.logSummary.sources)} sources · newest ${esc(fmtDate(f.logSummary.newestLogAt).split(',')[0])}</div></div>
    </div>

    <div class="section-head"><h2>Launch readiness</h2><div class="hint">Live checks from frameworks, caches, logs and ordering</div></div>
    <div class="grid grid-4">
      ${f.readiness.map((r) => `
        <div class="card">
          <div style="display:flex;align-items:center;gap:8px">${pillFor(r.status)}<strong style="font-size:12.5px">${esc(r.label)}</strong></div>
          <p class="muted small" style="margin-top:8px">${esc(r.detail)}</p>
        </div>`).join('')}
    </div>

    <div class="section-head"><h2>Ordered fix plan</h2><div class="hint">${fmt(f.steps.length)} steps · <a href="/api/export/fix-plan.md" download>download plan</a></div></div>
    <div class="card"><div class="actions">
      ${f.steps.map((step) => `
        <div class="action">
          <div class="num">${step.order}</div>
          <div class="body"><strong>${esc(step.title)}</strong><span>${esc(step.detail)}</span></div>
          <span class="pill ${step.priority === 'high' ? 'red' : step.priority === 'medium' ? 'orange' : 'dim'}">${esc(step.priority)}</span>
          <span class="pill cyan">${esc(({ vortex: 'In Vortex', quarantine: 'Below ↓', manual: 'Manual', test: 'Test in game', 'patch-or-vortex': 'Patch or Vortex', updater: 'Updates tab' })[step.action] || step.action)}</span>
          ${step.action === 'quarantine' ? '<button class="btn ghost small" data-scrollto="quarantine-sec">Go there ↓</button>' : ''}
          ${step.kind === 'logs' ? '<button class="btn ghost small" data-scrollto="log-doctor-sec">View in Log Doctor ↓</button>' : ''}
        </div>`).join('')}
    </div></div>

    <div class="section-head" id="log-doctor-sec"><h2>Log Doctor</h2><div class="hint">${fmt(f.logDoctor.summary.groups)} grouped issues from ${fmt(f.logDoctor.summary.totalErrorLines)} error lines</div></div>
    ${f.logDoctor.summary.staleDays > 30 ? `<div class="notice warn">These logs are <strong>${fmt(Math.round(f.logDoctor.summary.staleDays))} days old</strong> (newest ${esc(fmtDate(f.logDoctor.summary.newestLogAt))}). Launch the game once so fresh logs are written, then Rescan — some of these errors may already be gone. Clearing stale logs (below) is optional and reversible.</div>` : ''}
    <div class="card">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <button class="btn small" id="ld-clear-logs">Quarantine stale logs</button>
        <button class="btn ghost small" id="ld-clear-cache">Clear redscript/TweakDB caches</button>
        <button class="btn ghost small" id="ld-copy-report">Copy diagnostics report</button>
        <button class="btn ghost small" id="ld-download-report">Download report (.txt)</button>
        <span class="muted small">${fmt(f.logDoctor.summary.modBugLines)} lines in real mod bugs · ${fmt(f.logDoctor.summary.benignLines)} harmless · ${fmt(f.logDoctor.summary.falsePositives)} false positive(s) filtered</span>
      </div>
      <p class="muted small" style="margin-top:8px">
        Quarantining moves files to the app's quarantine folder with a restore option (Fix &amp; Order tab, Quarantine history).
        Caches rebuild automatically on next launch. Game must be closed.
      </p>
    </div>
    <div style="display:grid;gap:10px;margin-top:12px">
      ${f.logDoctor.groups.filter((g) => g.severity !== 'benign').map((g, gi) => `
        <div class="card" style="border-left:3px solid ${g.severity === 'mod-bug' ? 'var(--red)' : g.severity === 'benign' ? 'var(--green)' : 'var(--orange)'}">
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <span class="pill ${g.severity === 'mod-bug' ? 'red' : g.severity === 'benign' ? 'green' : 'orange'}">${esc(g.severity === 'mod-bug' ? 'mod bug' : g.severity === 'benign' ? 'harmless' : 'check')}</span>
            <span class="pill dim">×${fmt(g.count)}</span>
            <strong style="font-size:13px">${esc(g.title)}</strong>
            <span class="dim small">${esc(g.source)}</span>
          </div>
          ${g.culpritMods && g.culpritMods.length ? `<div style="margin-top:7px;display:flex;gap:6px;flex-wrap:wrap">${g.culpritMods.map((m) => `<span class="pill orange" title="${esc(m.folder)}">${esc(m.name)}</span>`).join('')}</div>` : ''}
          ${g.loadedBefore && g.loadedBefore.length ? `<div class="mono dim small" style="margin-top:5px">Loaded just before: ${esc(g.loadedBefore.join(' → '))}</div>` : ''}
          <p class="muted small" style="margin-top:7px">${esc(g.action)}</p>
          <details style="margin-top:6px"><summary class="muted small" style="cursor:pointer">Sample line${g.records && g.records.length ? ` · ${fmt(g.records.length)} record(s) shown` : ''}</summary>
            <div class="mono dim small" style="margin-top:6px;overflow-wrap:anywhere">${esc(g.sample)}</div>
            ${(g.records || []).length ? `<div class="mono dim small" style="margin-top:4px">${esc(g.records.slice(0, 8).join(', '))}${g.records.length > 8 ? '…' : ''}</div>` : ''}
            ${(g.targets || []).length ? `<div class="mono dim small" style="margin-top:4px">targets: ${esc(g.targets.slice(0, 6).join(', '))}${g.targets.length > 6 ? '…' : ''}</div>` : ''}
          </details>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:9px">
            ${g.culpritMod ? `<button class="btn ghost small ld-exclude-btn" data-exclude="${esc(g.culpritMod.folder)}" data-modname="${esc(g.culpritMod.name)}">Exclude from deploy kit</button>` : ''}
            ${g.tweakPatch ? `<button class="btn ghost small ld-patch-btn" data-record="${esc(g.tweakPatch.records[0] || '')}" data-property="${esc(g.tweakPatch.property)}">Preview tweak patch</button>` : ''}
            ${g.pluginRel ? `<button class="btn ghost small ld-plugin-disable" data-plugin-rel="${esc(g.pluginRel)}">Disable plugin (quarantine)</button>` : ''}
            ${g.cetModRel ? `<button class="btn ghost small ld-cet-disable" data-cet-rel="${esc(g.cetModRel)}">Disable CET mod (quarantine)</button>` : ''}
            ${g.culpritMod && g.culpritMod.modId ? `<button class="btn ghost small ld-mod-download" data-mod-id="${esc(g.culpritMod.modId)}" data-mod-name="${esc(g.culpritMod.name)}">Update mod to latest</button>` : ''}
          </div>
        </div>`).join('') || '<div class="card empty">No log issues found.</div>'}
    </div>
    ${f.logDoctor.groups.some((g) => g.severity === 'benign') ? `<details class="adv-details"><summary class="adv-summary">Harmless items (${fmt(f.logDoctor.groups.filter((g) => g.severity === 'benign').reduce((n, g) => n + g.count, 0))} lines) — safe to ignore</summary><div class="muted small" style="margin-top:8px">${f.logDoctor.groups.filter((g) => g.severity === 'benign').map((g) => esc(g.title)).join(' · ')}</div></details>` : ''}
    <div id="ld-patch-result" style="margin-top:12px"></div>
    <div id="ld-modupdate-result" style="margin-top:12px"></div>

    <div class="section-head"><h2>Duplicate installs</h2><div class="hint">${fmt(s.duplicateGroups)} Nexus IDs installed more than once</div></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Nexus</th><th>Mod</th><th>Copies</th><th>Suggested keep</th></tr></thead>
      <tbody>
        ${f.duplicates.map((d) => `
          <tr>
            <td class="mono">${esc(d.modId)}</td>
            <td><strong>${esc(d.name)}</strong></td>
            <td>${d.copies.map((x) => `<div style="margin:2px 0"><span class="pill ${x.folder === d.keepFolder ? 'green' : 'dim'}">${x.folder === d.keepFolder ? 'keep' : x.active ? 'active extra' : 'inactive extra'}</span> <span class="mono dim small">${esc(x.folder)}</span></div>`).join('')}</td>
            <td class="mono small">${esc(d.keepFolder)}</td>
          </tr>`).join('') || '<tr><td colspan="4" class="empty">No duplicate Nexus IDs.</td></tr>'}
      </tbody>
    </table></div>
    <p class="muted small" style="margin-top:8px">Some duplicates are deliberate variants (different body types/files under one Nexus page). Disable extras in Vortex only when you are sure; the plan step lists them.</p>

    <div class="section-head"><h2>Dependencies &amp; sync</h2><div class="hint">requirements inferred from file types and mod text</div></div>
    <div class="grid grid-2">
      <div class="card">
        <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">Broken dependencies (${fmt(f.dependencies.broken.length)})</h3>
        ${f.dependencies.broken.length ? `<div class="table-wrap" style="margin-top:10px;max-height:300px"><table>
          <thead><tr><th>Mod</th><th>Missing</th></tr></thead><tbody>
          ${f.dependencies.broken.slice(0, 40).map((d) => `<tr><td><strong>${esc(d.name)}</strong><div class="dim small mono">${esc(d.folder)}</div></td><td>${d.missing.map((x) => `<span class="pill red">${esc(x.label)} (${esc(x.status)})</span>`).join(' ')}</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="muted small" style="margin-top:10px">Every active CET, redscript, archive and RED4ext mod has its framework deployed.</p>'}
        <p class="muted small" style="margin-top:10px">Framework dependants: ${Object.entries(f.dependencies.dependantCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(k)} ${fmt(v)}`).join(' · ') || 'none'}</p>
      </div>
      <div class="card">
        <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">Sync mismatches (${fmt(syncRows.length)})</h3>
        ${syncRows.length ? `<div class="table-wrap" style="margin-top:10px;max-height:300px"><table>
          <thead><tr><th>Mod</th><th>Nexus</th><th>Issue</th></tr></thead><tbody>
          ${syncRows.slice(0, 40).map(([m, issue]) => `<tr><td><strong>${esc(m.name)}</strong><div class="dim small mono">${esc(m.folder)}</div></td><td class="mono">${esc(m.modId)}</td><td><span class="pill orange">${esc(issue)}</span></td></tr>`).join('')}
          </tbody></table></div>` : '<p class="muted small" style="margin-top:10px">Backup enabled flags agree with the live deployment.</p>'}
        <p class="muted small" style="margin-top:10px">Backup flags are from ${fmtDate(c.health.backup.timestamp)} (profile ${esc(c.profile)}); the deployment manifest is authoritative.</p>
      </div>
    </div>

    <details class="adv-details"><summary class="adv-summary">Snapshots &amp; diff (advanced)</summary>    <div class="card">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <input id="snap-name" type="search" placeholder="Snapshot name (optional)" style="max-width:320px" autocomplete="off">
        <button class="btn small" id="snap-save">Save snapshot</button>
        <select id="diff-from" aria-label="Diff from"></select>
        <span class="muted">&rarr;</span>
        <select id="diff-to" aria-label="Diff to"></select>
        <button class="btn ghost small" id="diff-run">Compare</button>
      </div>
      <div id="fp-snapshots" style="margin-top:12px"><p class="muted small">Loading snapshots…</p></div>
      <div id="fp-diff-result" style="margin-top:14px"></div>
    </div>

    </details>

    <div class="section-head" id="quarantine-sec"><h2>Quarantine (reversible)</h2><div class="hint">game must be closed · moves files with an undo manifest</div></div>
    <div class="notice warn">
      Only empty REDmod folders and CET runtime leftovers listed here can be quarantined — nothing else is touchable.
      Files move to <span class="mono">%APPDATA%\\Night City Mod Audit\\quarantine</span> with a manifest; restore puts them back exactly.
    </div>
    <div class="card" style="margin-top:12px">
      ${f.quarantineCandidates.length ? `
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button class="btn small danger" id="quar-run">Quarantine selected</button>
          <label class="check"><input type="checkbox" id="quar-all"> Select all</label>
          <span class="muted small" id="quar-count">${fmt(f.quarantineCandidates.length)} candidates</span>
        </div>
        <div style="margin-top:10px;max-height:320px;overflow:auto">
          ${f.quarantineCandidates.map((q) => `<label class="check" style="display:flex;padding:3px 0"><input type="checkbox" class="quar-item" value="${esc(q.path)}"> <span class="mono">${esc(q.path)}</span> <span class="pill dim">${esc(q.kind)}</span></label>`).join('')}
        </div>` : '<p class="muted small">No quarantine candidates in the current scan.</p>'}
      <div id="fp-quarantines" style="margin-top:14px"><p class="muted small">Loading quarantine history…</p></div>
    </div>

    <details class="adv-details"><summary class="adv-summary">Vortex-free deploy kit — install this collection without Vortex (advanced)</summary>    <div class="card">
      <p class="muted small" style="max-width:1000px">
        Downloads a kit (<span class="mono">manifest.json</span> + <span class="mono">install.ps1</span> + load order) generated from the live
        <span class="mono">vortex.deployment.json</span>: every deployed file, its game path, and the staging folder it came from — collision
        winners already resolved. On this machine or a fresh one (copy the staging folder over), one command redeploys the whole collection:
        <span class="mono">powershell -ExecutionPolicy Bypass -File .\\install.ps1 -WhatIf</span> to preview, then without <span class="mono">-WhatIf</span> to deploy.
        Overwritten files are backed up with a one-click undo. The game must be closed.
      </p>
      <div id="dk-info" style="margin-top:10px"><p class="muted small">Loading deploy-kit info…</p></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;align-items:center">
        <a class="btn small" href="/api/export/deploy-kit.zip" download>Download deploy kit (.zip)</a>
        <button class="btn ghost small" id="dk-dryrun">Dry-run check</button>
        <span class="muted small" id="dk-result"></span>
      </div>
    </div>


    </details>

    <div class="section-head"><h2>Old-upload spot-checks</h2><div class="hint">uploaded before 2025 · confirm 2.51 support on Nexus</div></div>
    <div class="card">
      ${f.staleCandidates.length ? `<p class="muted small">${fmt(f.staleCandidates.length)} shown (oldest first): ${f.staleCandidates.slice(0, 15).map((m) => esc(m.name)).join(', ')}${f.staleCandidates.length > 15 ? ', …' : ''}. Old uploads often still work — this is a check-list, not a removal list.</p>` : '<p class="muted small">None.</p>'}
    </div>
  `;

  const quarAll = $('#quar-all');
  if (quarAll) {
    quarAll.addEventListener('change', () => {
      $$('.quar-item').forEach((cb) => { cb.checked = quarAll.checked; });
      updateQuarCount();
    });
  }
  $$('.quar-item').forEach((cb) => cb.addEventListener('change', updateQuarCount));
  const quarBtn = $('#quar-run');
  if (quarBtn) {
    quarBtn.addEventListener('click', async () => {
      const items = $$('.quar-item').filter((cb) => cb.checked).map((cb) => cb.value);
      if (!items.length) { toast('Select at least one item to quarantine.', true); return; }
      if (!window.confirm(`Quarantine ${items.length} item(s)? They move out of the game folder and can be restored. Make sure Cyberpunk 2077 is closed.`)) return;
      quarBtn.disabled = true;
      try {
        const res = await fetch('/api/quarantine', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || `quarantine failed (${res.status})`);
        toast(`Quarantined ${fmt((data.moved || []).length)} item(s). Re-scan after closing Vortex changes are done.`);
        await loadCatalog();
        renderFixpack();
      } catch (err) {
        toast(String(err.message || err), true);
      } finally { quarBtn.disabled = false; }
    });
  }
  $('#snap-save').addEventListener('click', async () => {
    const name = $('#snap-name').value.trim();
    try {
      const res = await fetch('/api/snapshots', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `snapshot failed (${res.status})`);
      toast(`Snapshot saved: ${data.snapshot.name}`);
      loadFixpackDynamic();
    } catch (err) { toast(String(err.message || err), true); }
  });
  $('#diff-run').addEventListener('click', () => {
    const from = $('#diff-from').value;
    const to = $('#diff-to').value;
    if (from && to && from !== to) runDiff(from, to);
  });
  const dryBtn = $('#dk-dryrun');
  if (dryBtn) {
    dryBtn.addEventListener('click', async () => {
      const out = $('#dk-result');
      dryBtn.disabled = true;
      out.textContent = 'Dry-run checking 13k files…';
      try {
        const res = await fetch('/api/deploy/dryrun', { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || `dry run failed (${res.status})`);
        out.innerHTML = `Would create <strong>${fmt(data.create)}</strong>, overwrite <strong>${fmt(data.overwrite)}</strong>, skip <strong>${fmt(data.alreadyDeployed)}</strong> already deployed, <strong>${fmt(data.missingInStaging)}</strong> missing in staging (${fmtSize(data.bytesToWrite)} to write). Game closed: required and checked.`;
      } catch (err) {
        out.innerHTML = `<span style="color:var(--red)">${esc(err.message || err)}</span>`;
      } finally { dryBtn.disabled = false; }
    });
  }
  loadDeployKitInfo();
  bindLogDoctor();
  loadFixpackDynamic();
}

async function loadDeployKitInfo() {
  const box = $('#dk-info');
  if (!box) return;
  try {
    const res = await fetch('/api/deploy-kit/info', { cache: 'no-store' });
    if (!res.ok) throw new Error(`info failed (${res.status})`);
    const d = await res.json();
    const s = d.summary || {};
    box.innerHTML = `<div class="chips" style="display:flex;gap:6px;flex-wrap:wrap">
      <span class="pill cyan">${fmt(s.entries)} files</span>
      <span class="pill cyan">${fmt(s.sources)} source mods</span>
      <span class="pill cyan">${fmtSize(s.bytes)}</span>
      <span class="pill ${s.missingInStaging ? 'red' : 'green'}">${fmt(s.missingInStaging)} missing in staging</span>
      <span class="pill ${d.gameRunning ? 'red' : 'green'}">game ${d.gameRunning ? 'RUNNING — close it to deploy' : 'closed'}</span>
    </div>
    <p class="muted small" style="margin-top:8px">Manifest generated ${esc(fmtDate(d.generatedAt))} from <span class="mono">${esc(d.gamePath)}\\vortex.deployment.json</span>; staging: <span class="mono">${esc(d.stagingPath)}</span></p>`;
  } catch (err) {
    box.innerHTML = `<p class="muted small">Could not load deploy-kit info: ${esc(err.message || err)}</p>`;
  }
}

function updateQuarCount() {
  const el = $('#quar-count');
  if (!el) return;
  const n = $$('.quar-item').filter((cb) => cb.checked).length;
  el.textContent = `${fmt(n)} selected`;
}

async function loadFixpackDynamic() {
  try {
    const [snapsRes, quarRes] = await Promise.all([
      fetch('/api/snapshots', { cache: 'no-store' }),
      fetch('/api/quarantine', { cache: 'no-store' }),
    ]);
    const snaps = snapsRes.ok ? (await snapsRes.json()).snapshots || [] : [];
    const quars = quarRes.ok ? (await quarRes.json()).quarantines || [] : [];
    state.snapshots = snaps;
    renderSnapshotList(snaps);
    renderQuarantineList(quars);
    if (snaps.length >= 2) {
      $('#diff-from').value = snaps[snaps.length - 2].id;
      $('#diff-to').value = snaps[snaps.length - 1].id;
      runDiff(snaps[snaps.length - 2].id, snaps[snaps.length - 1].id);
    }
  } catch (err) {
    const el = $('#fp-snapshots');
    if (el) el.innerHTML = `<p class="muted small">Could not load snapshots: ${esc(err.message || err)}</p>`;
  }
}

function renderSnapshotList(snaps) {
  const box = $('#fp-snapshots');
  const fromSel = $('#diff-from');
  const toSel = $('#diff-to');
  if (!box || !fromSel || !toSel) return;
  const opts = snaps.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} — ${esc(fmtDate(s.createdAt))}</option>`).join('');
  fromSel.innerHTML = opts || '<option value="">No snapshots yet</option>';
  toSel.innerHTML = opts || '<option value="">No snapshots yet</option>';
  if (!snaps.length) {
    box.innerHTML = '<p class="muted small">No snapshots yet. Save one now (e.g. “before fixes”), change mods in Vortex, save another, then compare.</p>';
    $('#fp-diff-result').innerHTML = '';
    return;
  }
  box.innerHTML = `<div class="table-wrap" style="max-height:220px"><table>
    <thead><tr><th>Snapshot</th><th>Saved</th><th>Active</th><th></th></tr></thead><tbody>
    ${snaps.map((s) => `<tr><td><strong>${esc(s.name)}</strong></td><td class="nowrap">${esc(fmtDate(s.createdAt))}</td><td class="num">${fmt(s.counts && s.counts.active)}</td><td><button class="btn ghost small" data-del-snap="${esc(s.id)}">Delete</button></td></tr>`).join('')}
    </tbody></table></div>`;
  $$('[data-del-snap]', box).forEach((btn) => btn.addEventListener('click', async () => {
    try {
      const res = await fetch(`/api/snapshots/${encodeURIComponent(btn.dataset.delSnap)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`delete failed (${res.status})`);
      toast('Snapshot deleted.');
      loadFixpackDynamic();
    } catch (err) { toast(String(err.message || err), true); }
  }));
}

function renderQuarantineList(quars) {
  const box = $('#fp-quarantines');
  if (!box) return;
  if (!quars.length) {
    box.innerHTML = '<p class="muted small">Nothing quarantined yet.</p>';
    return;
  }
  box.innerHTML = `<h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">Quarantine history</h3>
    <div class="table-wrap" style="margin-top:10px;max-height:260px"><table>
    <thead><tr><th>When</th><th>Items</th><th>Status</th><th></th></tr></thead><tbody>
    ${quars.map((q) => `<tr>
      <td class="nowrap">${esc(fmtDate(q.createdAt))}</td>
      <td class="mono small">${(q.moved || []).map((m) => esc(m.rel)).join('<br>')}</td>
      <td>${q.restoredAt ? '<span class="pill green">restored</span>' : '<span class="pill orange">quarantined</span>'}</td>
      <td>${q.restoredAt ? '' : `<button class="btn ghost small" data-restore-quar="${esc(q.id)}">Restore</button>`}</td>
    </tr>`).join('')}
    </tbody></table></div>`;
  $$('[data-restore-quar]', box).forEach((btn) => btn.addEventListener('click', async () => {
    if (!window.confirm('Restore these items to the game folder? Make sure Cyberpunk 2077 is closed.')) return;
    btn.disabled = true;
    try {
      const res = await fetch('/api/quarantine/restore', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: btn.dataset.restoreQuar }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `restore failed (${res.status})`);
      toast(`Restored ${fmt((data.restored || []).length)} item(s).`);
      await loadCatalog();
      renderFixpack();
    } catch (err) {
      toast(String(err.message || err), true);
      btn.disabled = false;
    }
  }));
}

async function runDiff(fromId, toId) {
  const box = $('#fp-diff-result');
  if (!box) return;
  box.innerHTML = '<p class="muted small">Comparing…</p>';
  try {
    const res = await fetch(`/api/snapshots/diff?from=${encodeURIComponent(fromId)}&to=${encodeURIComponent(toId)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`diff failed (${res.status})`);
    const d = await res.json();
    const miniList = (title, items, render) => items.length
      ? `<div class="card" style="padding:12px 14px"><h4 style="font-size:12px;letter-spacing:.08em;text-transform:uppercase">${title} (${fmt(items.length)})</h4><div class="muted small" style="margin-top:6px">${items.slice(0, 30).map(render).join('<br>')}${items.length > 30 ? `<br>… and ${fmt(items.length - 30)} more` : ''}</div></div>`
      : '';
    const total = d.added.length + d.removed.length + d.activated.length + d.deactivated.length +
      d.tierChanged.length + d.redmodMoved.length + d.winnerChanged.length + d.frameworksChanged.length;
    box.innerHTML = `
      <div class="notice ${total ? 'warn' : ''}">
        <strong>${esc(d.from.name)}</strong> → <strong>${esc(d.to.name)}</strong>:
        active ${fmt(d.from.counts.active)} → ${fmt(d.to.counts.active)},
        deployed files ${fmt(d.from.counts.deployedFiles)} → ${fmt(d.to.counts.deployedFiles)}.
        ${total ? `${fmt(total)} change group(s) below.` : 'No changes detected.'}
      </div>
      <div class="grid grid-2" style="margin-top:12px">
        ${miniList('Added mods', d.added, (m) => `${esc(m.name)} <span class="dim mono">${esc(m.folder)}</span>`)}
        ${miniList('Removed mods', d.removed, (m) => `${esc(m.name)} <span class="dim mono">${esc(m.folder)}</span>`)}
        ${miniList('Activated', d.activated, (m) => esc(m.name))}
        ${miniList('Deactivated', d.deactivated, (m) => esc(m.name))}
        ${miniList('Audit tier changed', d.tierChanged, (m) => `${esc(m.name)}: ${esc(m.from)} → ${esc(m.to)}`)}
        ${miniList('REDmod order moved', d.redmodMoved, (m) => `<span class="mono">${esc(m.folder)}</span> #${m.from + 1} → #${m.to + 1}`)}
        ${miniList('Collision winners changed', d.winnerChanged, (m) => `<span class="mono">${esc(m.rel)}</span>: ${esc(m.from || '(none)')} → ${esc(m.to || '(none)')}`)}
        ${miniList('Framework status changed', d.frameworksChanged, (m) => `${esc(m.key)}: ${esc(m.from)} → ${esc(m.to)}`)}
        ${miniList('New collisions', d.collisionsNew.map((r) => ({ rel: r })), (m) => `<span class="mono">${esc(m.rel)}</span>`)}
        ${miniList('Collisions gone', d.collisionsRemoved.map((r) => ({ rel: r })), (m) => `<span class="mono">${esc(m.rel)}</span>`)}
      </div>`;
  } catch (err) {
    box.innerHTML = `<div class="notice danger">${esc(err.message || err)}</div>`;
  }
}



async function renderNexusOAuth(d) {
  const box = $('#nx-oauth-box');
  if (!box) return;
  state.nexusSignedIn = Boolean(d && d.signedIn);
  if (d && d.signedIn) {
    const user = (d.user && d.user.username) || 'Nexus account';
    state._oauthUrl = '';
    box.innerHTML = `
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <span class="pill green">signed in as ${esc(user)}</span>
        ${d.user && d.user.premium ? '<span class="pill cyan">Premium</span>' : ''}
        ${d.pending ? '<span class="pill cyan">finishing sign-in…</span>' : ''}
        <button class="btn ghost small" data-oauth-signout>Sign out</button>
        ${d.expiresAt ? `<span class="dim small">token refreshes automatically · current token expires ${esc(fmtDate(d.expiresAt))}</span>` : ''}
      </div>
      ${d.error ? `<div class="notice warn small" style="margin-top:10px">${esc(d.error)}</div>` : ''}`;
  } else {
    const notReady = d && d.clientReady === false;
    box.innerHTML = `
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <span class="pill orange">${notReady ? 'sign-in coming soon' : 'not signed in'}</span>
        <button class="btn small" data-oauth-signin ${notReady || (d && d.pending) ? 'disabled' : ''}>${notReady ? 'Sign in with Nexus (pending approval)' : (d && d.pending ? 'Waiting for browser…' : 'Sign in with Nexus')}</button>
        ${!notReady && d && d.pending && state._oauthUrl ? `<a class="btn ghost small" href="${esc(state._oauthUrl)}" target="_blank" rel="noopener">Open sign-in page</a>` : ''}
      </div>
      ${notReady ? '<p class="muted small" style="margin-top:8px">Nexus Mods is still approving Overload\'s sign-in app (OAuth 2.0 — no API key needed). Sign-in will be switched on in a small update as soon as it\'s approved. Auditing, load order, fixes and launching work without it.</p>' : ''}
      ${!notReady && d && d.pending ? '<p class="muted small" style="margin-top:8px">Finish signing in in the browser tab that opened. This tab updates by itself when you are done.</p>' : ''}
      ${d && d.error ? `<div class="notice warn small" style="margin-top:10px">${esc(d.error)}</div>` : ''}`;
  }
  const startBtn = $('#nx-start');
  if (startBtn && !(state._nexusJobRunning)) startBtn.disabled = !state.nexusSignedIn;
  const importStart = $('#col-import-start');
  if (importStart && importStart.hidden === false) importStart.disabled = !state.nexusSignedIn;
}

async function startNexusOAuthFlow() {
  try {
    const res = await fetch('/api/nexus/oauth/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `could not start Nexus sign-in (${res.status})`);
    state._oauthUrl = data.authUrl || '';
    let opened = false;
    if (window.nca && window.nca.openExternal) {
      const r = await window.nca.openExternal(data.authUrl).catch(() => null);
      opened = Boolean(r && r.ok);
    }
    if (!opened) {
      const w = window.open(data.authUrl, '_blank');
      if (w) { try { w.opener = null; } catch { /* ignore */ } }
    }
    toast('Finish signing in to Nexus in your browser — Overload updates automatically.');
    const st = await fetch('/api/nexus/oauth/status', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
    if (st) renderNexusOAuth(st);
    pollNexusOAuth();
  } catch (err) { toast(String(err.message || err), true); }
}

async function signOutNexusFlow() {
  if (!window.confirm('Sign out of Nexus?\n\nUpdate scans, framework downloads and collection downloads will pause until you sign in again. Local mods and settings are not touched.')) return;
  try {
    const res = await fetch('/api/nexus/oauth', { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `sign out failed (${res.status})`);
    state._oauthUrl = '';
    toast('Signed out of Nexus.');
    const st = await fetch('/api/nexus/oauth/status', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
    if (st) renderNexusOAuth(st);
    loadNexusUi();
    loadModUpdates();
    loadFrameworkUpdater();
  } catch (err) { toast(String(err.message || err), true); }
}

async function pollNexusOAuth() {
  if (state._oauthPolling) return;
  state._oauthPolling = true;
  try {
    for (let i = 0; i < 240; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (state.tab !== 'updates') return;
      const res = await fetch('/api/nexus/oauth/status', { cache: 'no-store' });
      if (!res.ok) continue;
      const d = await res.json();
      renderNexusOAuth(d);
      if (d.signedIn) {
        toast(`Signed in to Nexus${d.user && d.user.username ? ` as ${d.user.username}` : ''}.`);
        loadNexusUi();
        loadModUpdates();
        loadFrameworkUpdater();
        return;
      }
      if (d.error) { toast(d.error, true); return; }
      if (!d.pending) return;
    }
  } catch { /* next manual refresh shows the state */ } finally { state._oauthPolling = false; }
}

async function loadNexusUi() {
  const statusEl = $('#nx-status');
  if (!statusEl) return;
  try {
    const [planRes, authRes, jobRes] = await Promise.all([
      fetch('/api/nexus/plan', { cache: 'no-store' }),
      fetch('/api/nexus/oauth/status', { cache: 'no-store' }),
      fetch('/api/nexus/job', { cache: 'no-store' }),
    ]);
    const plan = planRes.ok ? await planRes.json() : {};
    const auth = authRes.ok ? await authRes.json() : { signedIn: false };
    const job = jobRes.ok ? (await jobRes.json()).job : null;
    renderNexusOAuth(auth);
    if (!state._oauthPolling && auth.pending) pollNexusOAuth();
    statusEl.innerHTML = plan.ok
      ? `<p class="muted small">Plan: <strong style="color:var(--text)">${fmt(plan.downloadable)}</strong> downloadable active mods (${fmt(plan.skipped)} skipped — no pinned file).${plan.signedIn ? '' : (auth.clientReady === false ? ' <span class="pill orange">Nexus sign-in is pending approval — downloads will be enabled once Nexus approves the app</span>' : ' <span class="pill orange">sign in above to start downloads</span>')} Archives go to <span class="mono">${esc(plan.downloadDir || '')}</span>, extracted mod folders to <span class="mono">${esc(plan.collectionDir || '')}</span>. Extractor: <span class="mono">${esc(plan.extractor || 'none found')}</span></p>`
      : '<p class="muted small">Could not build the download plan. Rescan first.</p>';
    updateNexusJobUi(job, Boolean(auth.signedIn));
  } catch (err) {
    statusEl.innerHTML = `<p class="muted small">Could not load the Nexus downloader: ${esc(err.message || err)}</p>`;
  }
}

function updateNexusJobUi(job, signedIn = state.nexusSignedIn) {
  const progress = $('#nx-progress');
  const result = $('#nx-result');
  const cancelBtn = $('#nx-cancel');
  const startBtn = $('#nx-start');
  if (!progress || !job) return;
  state._nexusJobRunning = Boolean(job.running);
  if (cancelBtn) cancelBtn.hidden = !job.running;
  if (startBtn) startBtn.disabled = Boolean(job.running) || !signedIn;
  if (job.running) {
    progress.textContent = `Downloading ${fmt(job.done + job.failed)}/${fmt(job.total)} — ${job.current || '…'}`;
  } else if (job.finishedAt) {
    progress.textContent = `Last job: ${fmt(job.done)} downloaded, ${fmt(job.failed)} failed (of ${fmt(job.total)}).`;
    if (result) {
      const failures = (job.results || []).filter((r) => !r.ok);
      const extracted = (job.results || []).filter((r) => r.extracted).length;
      result.innerHTML = `
        ${extracted ? `<p class="muted small">${fmt(extracted)} mod(s) downloaded and extracted into the collection folder.</p>` : ''}
        ${failures.length ? `<div class="notice danger" style="margin-top:8px"><strong>${fmt(failures.length)} failed</strong> — usually an expired sign-in, a removed file, or free-account limits. Open each Nexus page to grab it manually:${failures.slice(0, 12).map((r) => `<div class="small" style="margin-top:4px">${esc(r.name)} (${esc(r.modId)}) — ${esc(r.error || '')} · <a href="https://www.nexusmods.com/cyberpunk2077/mods/${esc(r.modId)}" target="_blank" rel="noopener">Nexus page</a></div>`).join('')}${failures.length > 12 ? `<div class="small dim">…and ${fmt(failures.length - 12)} more (see audit export)</div>` : ''}</div>` : '<p class="muted small" style="margin-top:8px">No failures in the last job.</p>'}`;
    }
  } else {
    progress.textContent = '';
  }
}

async function pollNexusJob() {
  try {
    const res = await fetch('/api/nexus/job', { cache: 'no-store' });
    if (!res.ok) return false;
    const job = (await res.json()).job;
    updateNexusJobUi(job);
    return Boolean(job && job.running);
  } catch {
    return false;
  }
}

function bindNexusUi() {
  const tabEl = $('#tab-updates');
  if (tabEl && !tabEl.dataset.oauthBound) {
    tabEl.dataset.oauthBound = '1';
    tabEl.addEventListener('click', (e) => {
      if (e.target.closest('[data-oauth-signin]')) { startNexusOAuthFlow(); return; }
      if (e.target.closest('[data-oauth-signout]')) { signOutNexusFlow(); }
    });
  }
  const startBtn = $('#nx-start');
  if (startBtn) startBtn.addEventListener('click', async () => {
    if (!window.confirm('Download every active mod from Nexus (about 1,400 files, ~50 GiB)? This uses your Nexus sign-in and can take a long time on a free account.')) return;
    startBtn.disabled = true;
    try {
      const res = await fetch('/api/nexus/download', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extract: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `start failed (${res.status})`);
      toast(`Download started: ${fmt(data.total)} mods. Progress appears below.`);
      pollNexusJobLoop();
    } catch (err) {
      toast(String(err.message || err), true);
      startBtn.disabled = !state.nexusSignedIn;
    }
  });
  const cancelBtn = $('#nx-cancel');
  if (cancelBtn) cancelBtn.addEventListener('click', async () => {
    try { await fetch('/api/nexus/download/cancel', { method: 'POST' }); toast('Cancel requested — the current file will finish, then the job stops.'); }
    catch (err) { toast(String(err.message || err), true); }
  });

  let importedManifest = null;
  const exportBtn = $('#col-export');
  if (exportBtn) exportBtn.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/collection/export', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `export failed (${res.status})`);
      const blob = new Blob([JSON.stringify(data.manifest, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'overload-collection.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`Exported ${fmt(data.manifest.mods.length)} pinned mods (${fmt((data.manifest.skipped || []).length)} skipped — no pinned file).`);
    } catch (err) { toast(String(err.message || err), true); }
  });
  const importFile = $('#col-import-file');
  const importResult = $('#col-import-result');
  const importStart = $('#col-import-start');
  if (importFile) importFile.addEventListener('change', async () => {
    const file = importFile.files && importFile.files[0];
    if (!file) return;
    try {
      const manifest = JSON.parse(await file.text());
      const res = await fetch('/api/collection/import-plan', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manifest }),
      });
      const plan = await res.json().catch(() => ({}));
      if (!res.ok || !plan.ok) throw new Error(plan.error || `import plan failed (${res.status})`);
      importedManifest = manifest;
      if (importResult) importResult.innerHTML = `<p class="muted small">Import plan: <strong style="color:var(--text)">${fmt(plan.total)}</strong> mods — ${fmt(plan.present)} already installed, ${fmt(plan.downloadable)} to download${plan.invalid ? `, ${fmt(plan.invalid)} invalid entries` : ''}.${plan.signedIn ? '' : ' <span class="pill orange">sign in to Nexus above to download</span>'}</p>` + (plan.downloadableList && plan.downloadableList.length ? `<p class="muted small">First missing: ${plan.downloadableList.slice(0, 12).map((m) => esc(m.name)).join(', ')}${plan.downloadableList.length > 12 ? '…' : ''}</p>` : '');
      if (importStart) importStart.hidden = !(plan.downloadable > 0);
      if (importStart) importStart.disabled = !plan.signedIn;
    } catch (err) {
      if (importResult) importResult.innerHTML = `<div class="notice danger">${esc(err.message || err)}</div>`;
    }
    importFile.value = '';
  });
  if (importStart) importStart.addEventListener('click', async () => {
    if (!importedManifest) return;
    if (!window.confirm('Download the missing mods from this manifest with your signed-in Nexus account? Archives go to the downloads folder and extract into the collection folder (same as Download all above).')) return;
    importStart.disabled = true;
    try {
      const res = await fetch('/api/collection/import-download', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manifest: importedManifest }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `start failed (${res.status})`);
      toast(data.total ? `Download started: ${fmt(data.total)} missing mods. Progress appears above.` : 'Nothing to download — everything is already installed.');
      pollNexusJobLoop();
    } catch (err) { toast(String(err.message || err), true); }
    importStart.disabled = false;
  });
}

async function pollNexusJobLoop() {
  let running = await pollNexusJob();
  while (running) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (state.tab !== 'fixpack') break;
    running = await pollNexusJob();
  }
  if (!running) {
    const startBtn = $('#nx-start');
    if (startBtn) startBtn.disabled = !state.nexusSignedIn;
    const cancelBtn = $('#nx-cancel');
    if (cancelBtn) cancelBtn.hidden = true;
  }
}


function bindLogDoctor() {
  const fixTabEl = $('#tab-fixpack');
  if (fixTabEl && !fixTabEl.dataset.scrollBound) {
    fixTabEl.dataset.scrollBound = '1';
    fixTabEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-scrollto]');
      if (b) document.getElementById(b.dataset.scrollto)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
  const refreshExcludeLabels = async () => {
    try {
      const res = await fetch('/api/deploy/excluded', { cache: 'no-store' });
      const data = res.ok ? await res.json() : { excluded: [] };
      const excluded = new Set(data.excluded || []);
      $$('.ld-exclude-btn').forEach((btn) => {
        const isExcluded = excluded.has(btn.dataset.exclude);
        btn.textContent = isExcluded ? 'Include in deploy kit again' : 'Exclude from deploy kit';
        btn.dataset.state = isExcluded ? 'excluded' : 'included';
      });
    } catch { /* labels stay default */ }
  };
  refreshExcludeLabels();

  $$('.ld-exclude-btn').forEach((btn) => btn.addEventListener('click', async () => {
    const folder = btn.dataset.exclude;
    const isExcluded = btn.dataset.state === 'excluded';
    btn.disabled = true;
    try {
      const res = await fetch('/api/deploy/exclude', {
        method: isExcluded ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `exclude failed (${res.status})`);
      toast(isExcluded
        ? `${btn.dataset.modname} is back in the deploy kit.`
        : `${btn.dataset.modname} excluded from the deploy kit. It also stays active in Vortex until you disable it there — this only affects Vortex-free installs.`);
      refreshExcludeLabels();
      loadDeployKitInfo();
    } catch (err) {
      toast(String(err.message || err), true);
    } finally { btn.disabled = false; }
  }));

  const clearLogsBtn = $('#ld-clear-logs');
  if (clearLogsBtn) clearLogsBtn.addEventListener('click', async () => {
    if (!window.confirm('Quarantine the newest log file from each source? They move to the app quarantine (restorable) and fresh logs are written on next launch. Close the game first.')) return;
    clearLogsBtn.disabled = true;
    try {
      const res = await fetch('/api/logs/clear', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `clear failed (${res.status})`);
      toast(`Quarantined ${fmt((data.moved || []).length)} log file(s). Launch the game, then Rescan for fresh logs.`);
      await loadCatalog();
      renderFixpack();
    } catch (err) {
      toast(String(err.message || err), true);
      clearLogsBtn.disabled = false;
    }
  });

  const clearCacheBtn = $('#ld-clear-cache');
  if (clearCacheBtn) clearCacheBtn.addEventListener('click', async () => {
    if (!window.confirm('Quarantine the redscript/TweakDB caches? The game rebuilds them automatically on next launch (first launch may take longer). Close the game first.')) return;
    clearCacheBtn.disabled = true;
    try {
      const res = await fetch('/api/cache/clear', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `clear failed (${res.status})`);
      toast(`Quarantined ${fmt((data.moved || []).length)} cache file(s). They rebuild on next launch.`);
      await loadCatalog();
      renderFixpack();
    } catch (err) {
      toast(String(err.message || err), true);
      clearCacheBtn.disabled = false;
    }
  });

  $$('.ld-plugin-disable').forEach((btn) => btn.addEventListener('click', async () => {
    if (!window.confirm(`Disable the plugin at ${btn.dataset.pluginRel}?\n\nIts folder moves to the app quarantine (restorable from Quarantine history below). The game must be closed. Mods depending on this plugin may lose that feature until you install its update.`)) return;
    btn.disabled = true;
    try {
      const res = await fetch('/api/plugins/disable', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rel: btn.dataset.pluginRel }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `disable failed (${res.status})`);
      toast('Plugin disabled (quarantined). Relaunch the game; restore it from Quarantine history after installing its update.');
      await loadCatalog();
      renderFixpack();
    } catch (err) {
      toast(String(err.message || err), true);
      btn.disabled = false;
    }
  }));

  const fetchReport = async () => {
    const res = await fetch('/api/log-doctor/report', { cache: 'no-store' });
    if (!res.ok) throw new Error(`report failed (${res.status})`);
    return res.text();
  };
  const copyReportBtn = $('#ld-copy-report');
  if (copyReportBtn) copyReportBtn.addEventListener('click', async () => {
    try {
      const text = await fetchReport();
      try { await navigator.clipboard.writeText(text); }
      catch {
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
      }
      toast('Diagnostics report copied — paste it into a bug report.');
    } catch (err) { toast(String(err.message || err), true); }
  });
  const downloadReportBtn = $('#ld-download-report');
  if (downloadReportBtn) downloadReportBtn.addEventListener('click', async () => {
    try {
      const text = await fetchReport();
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'overload-diagnostics.txt'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) { toast(String(err.message || err), true); }
  });

  $$('.ld-cet-disable').forEach((btn) => btn.addEventListener('click', async () => {
    if (!window.confirm(`Disable the CET mod at ${btn.dataset.cetRel}?\n\nIts folder moves to the app quarantine (restorable from Quarantine history below). The game must be closed. Relaunch to confirm the Lua errors are gone; restore it after installing an update.`)) return;
    btn.disabled = true;
    try {
      const res = await fetch('/api/cet-mods/disable', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rel: btn.dataset.cetRel }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `disable failed (${res.status})`);
      toast('CET mod disabled (quarantined). Relaunch the game to confirm; restore it from Quarantine history after installing its update.');
      await loadCatalog();
      renderFixpack();
    } catch (err) {
      toast(String(err.message || err), true);
      btn.disabled = false;
    }
  }));

  $$('.ld-mod-download').forEach((btn) => btn.addEventListener('click', async () => {
    const modId = btn.dataset.modId;
    const modName = btn.dataset.modName;
    if (!window.confirm(`Update ${modName} to the latest Nexus version?\n\nDownloads it, replaces it in Vortex staging, and deploys it to the game.${deleteOldNote()} Close Cyberpunk 2077 and Vortex first.`)) return;
    updateModDirect(modId, modName, btn);
  }));

  $$('.ld-patch-btn').forEach((btn) => btn.addEventListener('click', async () => {
    const property = btn.dataset.property;
    const group = ((state.catalog.fixpack.logDoctor || {}).groups || []).find((g) => g.tweakPatch && g.tweakPatch.property === property);
    const records = group ? group.tweakPatch.records : [btn.dataset.record];
    const record = records[0];
    const box = $('#ld-patch-result');
    if (!box) return;
    btn.disabled = true;
    box.innerHTML = '<div class="notice">Scanning staging tweaks…</div>';
    try {
      const res = await fetch('/api/tweak-patch/preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ records, property }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `preview failed (${res.status})`);
      state.ldPatch = { records, record, property, files: (data.candidates || []).map((c) => c.stagingRel) };
      box.innerHTML = `
        <div class="notice warn">
          <strong>Tweak patch preview:</strong> remove <span class="mono">${esc(property)}</span> lines from
          <strong>${fmt(data.totalFiles)} file(s)</strong>, <strong>${fmt(data.totalRemovals)} line block(s)</strong> total.
          Originals are backed up under the app-data <span class="mono">tweak-backups</span> folder first.
          After patching, redeploy (Vortex Deploy or the deploy kit) for the game to pick it up.
          <div style="margin-top:8px;max-height:180px;overflow:auto">
            ${(data.candidates || []).slice(0, 25).map((c) => `<div class="mono small">${esc(c.modName)} — ${esc(c.stagingRel)} <span class="dim">(${fmt(c.removalCount)} block(s))</span></div>`).join('')}
            ${data.candidates.length > 25 ? `<div class="dim small">…and ${fmt(data.candidates.length - 25)} more files</div>` : ''}
          </div>
          <div style="display:flex;gap:8px;margin-top:10px">
            <button class="btn small" id="ld-patch-apply">Apply patch to staging</button>
            <button class="btn ghost small" id="ld-patch-cancel">Cancel</button>
          </div>
        </div>`;
      $('#ld-patch-cancel').addEventListener('click', () => { box.innerHTML = ''; });
      $('#ld-patch-apply').addEventListener('click', async (ev) => {
        const pending = state.ldPatch;
        if (!window.confirm(`Apply the patch to ${fmt(pending.files.length)} staging file(s)? Backups are saved so this is reversible.`)) return;
        ev.target.disabled = true;
        try {
          const applyRes = await fetch('/api/tweak-patch/apply', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ records: pending.records, record: pending.record, property: pending.property, files: pending.files }),
          });
          const applied = await applyRes.json().catch(() => ({}));
          if (!applyRes.ok || !applied.ok) throw new Error(applied.error || `apply failed (${applyRes.status})`);
          toast(`Patched ${fmt((applied.patched || []).length)} file(s). Redeploy in Vortex (or re-run the deploy kit), then launch and Rescan.`);
          box.innerHTML = `<div class="notice good">Patch applied. Backups: <span class="mono">${esc(applied.backupRoot || '')}</span></div>`;
        } catch (err) {
          toast(String(err.message || err), true);
          ev.target.disabled = false;
        }
      });
    } catch (err) {
      box.innerHTML = `<div class="notice danger">${esc(err.message || err)}</div>`;
    } finally { btn.disabled = false; }
  }));
}



async function loadFrameworkUpdater() {
  const body = $('#fu-body');
  if (!body) return;
  try {
    const res = await fetch('/api/frameworks/status', { cache: 'no-store' });
    if (!res.ok) throw new Error(`status failed (${res.status})`);
    const d = await res.json();
    renderFrameworkUpdater(d);
    if (d.job && d.job.running) pollFrameworkJob();
  } catch (err) {
    body.innerHTML = `<p class="muted small">Could not check frameworks: ${esc(err.message || err)}</p>`;
  }
}

function renderFrameworkUpdater(d) {
  const body = $('#fu-body');
  const evidenceBox = $('#fu-evidence');
  const backupsBox = $('#fu-backups');
  if (!body) return;
  const ev = d.evidence || {};
  if (evidenceBox) {
    evidenceBox.innerHTML = (ev.red4extBroken || ev.cetBroken) ? `
      <div class="notice danger" style="margin-bottom:12px">
        <strong>Launch failure detected in today's logs:</strong>
        ${ev.red4extBroken ? `<div class="mono small" style="margin-top:4px">${esc(ev.red4extLine)}</div>` : ''}
        ${ev.cetBroken ? `<div class="mono small" style="margin-top:2px">${esc(ev.cetLine)}</div>` : ''}
        <div style="margin-top:6px">This is the 2.51 version mismatch. Update the frameworks below, clear caches, then launch again. Click <strong>No</strong> on the Steam verify prompt — your game files are fine.</div>
      </div>` : '';
  }
  const statusPill = (r) => {
    if (r.logBroken) return '<span class="pill red">broken on 2.51</span>';
    if (r.status === 'outdated') return '<span class="pill orange">outdated</span>';
    if (r.status === 'not-installed') return '<span class="pill dim">not in collection</span>';
    return '<span class="pill green">ok for 2.51</span>';
  };
  body.innerHTML = `
    <p class="muted small">Game executable version: <strong style="color:var(--text)">${esc(d.gameVersionExe || d.gameVersionCatalog || 'unknown')}</strong>
    ${d.signedIn ? '<span class="pill green">signed in to Nexus</span>' : '<span class="pill orange">not signed in — use Sign in with Nexus above to download updates here</span>'}
    ${d.job && d.job.running ? `<span class="pill cyan">${esc(d.job.step || 'working…')}</span>` : ''}
    ${d.job && d.job.error ? `<span class="pill red">${esc(d.job.error)}</span>` : ''}</p>
    <div class="table-wrap" style="margin-top:12px;max-height:340px"><table>
      <thead><tr><th>Framework</th><th>Installed</th><th>Required (2.51)</th><th>Status</th><th>Downloaded update</th><th>Actions</th></tr></thead>
      <tbody>
        ${(d.rows || []).map((r) => `
          <tr>
            <td><strong>${esc(r.label)}</strong><div class="dim small mono">${esc(r.folder || '')}</div></td>
            <td class="mono">${esc(r.currentVersion || '—')}${r.versionSource === 'app-updater' ? '<div class="dim small">via app updater</div>' : ''}</td>
            <td class="mono">&gt;= ${esc(r.required)}</td>
            <td>${statusPill(r)}</td>
            <td>${r.downloadedVersion ? `<span class="pill cyan">${esc(r.downloadedVersion)}</span><div class="dim small mono">${esc(r.extractedDir || '')}</div>` : '<span class="dim">—</span>'}</td>
            <td class="nowrap">
              <button class="btn ghost small" data-fu-download="${esc(r.key)}" ${d.job && d.job.running ? 'disabled' : ''}>${r.status === 'ok' && !r.logBroken ? 'Re-download latest' : 'Download update'}</button>
              ${r.downloadedVersion ? `<button class="btn small" data-fu-deploy="${esc(r.key)}">Update in Vortex &amp; deploy</button>` : ''}
            </td>
          </tr>`).join('')}
      </tbody>
    </table></div>`;
  $$('#fu-body [data-fu-download]').forEach((btn) => btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const res = await fetch('/api/frameworks/download', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: btn.dataset.fuDownload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `download failed (${res.status})`);
      toast('Framework download started — watch the status pill.');
      pollFrameworkJob();
    } catch (err) {
      toast(String(err.message || err), true);
      btn.disabled = false;
    }
  }));
  $$('#fu-body [data-fu-deploy]').forEach((btn) => btn.addEventListener('click', async () => {
    if (!window.confirm(`Update ${btn.dataset.fuDeploy} inside Vortex staging AND deploy it to the game?\n\nThe staging folder contents are replaced with the downloaded version (old staging backed up first, undo available), then deployed into the game like Vortex would.\n\nClose Cyberpunk 2077 AND Vortex first. Vortex may still show the old version label until it refreshes mod info, but the files Vortex deploys from now on will be the new ones.${deleteOldNote()}`)) return;
    btn.disabled = true;
    try {
      const res = await fetch('/api/frameworks/deploy', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: btn.dataset.fuDeploy }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `deploy failed (${res.status})`);
      toast(`Updated ${data.key} in Vortex staging and deployed ${data.version} (${fmt(data.linked)} linked, ${fmt(data.copied)} copied${data.deletedOldVersion ? ', old version deleted' : `, ${fmt(data.backedUp)} backed up`}, ${fmt(data.removed)} removed). Now clear caches in Fix & Order, then launch.`);
      loadFrameworkUpdater();
    } catch (err) {
      toast(String(err.message || err), true);
      btn.disabled = false;
    }
  }));
  if (backupsBox) {
    const backups = d.backups || [];
    backupsBox.innerHTML = backups.length ? `
      <div class="section-head" style="margin-top:16px"><h2 style="font-size:13px">Framework deploy backups</h2></div>
      <div class="table-wrap" style="max-height:200px"><table><thead><tr><th>When</th><th>Framework</th><th>Version</th><th></th></tr></thead><tbody>
      ${backups.map((b) => `<tr><td class="nowrap">${esc(fmtDate(b.createdAt))}</td><td>${esc(b.key)}</td><td class="mono">${esc(b.version || '')}</td><td>${b.undone ? '<span class="pill dim">undone</span>' : `<button class="btn ghost small" data-fu-undo="${esc(b.id)}">Undo deploy</button>`}</td></tr>`).join('')}
      </tbody></table></div>` : '';
    $$('#fu-backups [data-fu-undo]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!window.confirm('Undo this framework deploy (restore backed-up files, remove created ones)? Close the game first.')) return;
      try {
        const res = await fetch('/api/frameworks/undo', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: btn.dataset.fuUndo }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || `undo failed (${res.status})`);
        toast(`Undone: ${fmt(data.restored)} restored, ${fmt(data.removed)} removed.`);
        loadFrameworkUpdater();
      } catch (err) { toast(String(err.message || err), true); }
    }));
  }
}

async function pollFrameworkJob() {
  let running = true;
  while (running) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (state.tab !== 'updates') break;
    try {
      const res = await fetch('/api/frameworks/status', { cache: 'no-store' });
      if (!res.ok) break;
      const d = await res.json();
      renderFrameworkUpdater(d);
      running = Boolean(d.job && d.job.running);
      if (!running) {
        if (d.job && d.job.error) toast(d.job.error, true);
        else toast('Framework update downloaded and extracted — press “Update in Vortex & deploy” when ready (game + Vortex closed).');
      }
    } catch { break; }
  }
}



async function updateModDirect(modId, modName, btn) {
  const box = $('#ld-modupdate-result');
  const original = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Updating…'; }
  if (box) box.innerHTML = '<div class="notice">Updating…</div>';
  const stepPoll = setInterval(async () => {
    try {
      const jr = await fetch('/api/mods/update-job', { cache: 'no-store' });
      if (!jr.ok) return;
      const jd = await jr.json();
      const step = jd.job && jd.job.step;
      if (step && box) box.innerHTML = `<div class="notice">${esc(step)}</div>`;
      if (step && btn) btn.textContent = step;
    } catch { /* keep last step */ }
  }, 1200);
  try {
    const res = await fetch('/api/mods/update-install', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modId }),
    });
    const data = await res.json().catch(() => ({}));
    clearInterval(stepPoll);
    if (!res.ok || !data.ok) throw new Error(data.error || `update failed (${res.status})`);
    if (box) box.innerHTML = `<div class="notice good"><strong>${esc(modName)} updated to ${esc(data.version || 'latest')}</strong> — staging replaced and deployed to game (${fmt(data.linked || 0)} linked, ${fmt(data.copied || 0)} copied, ${fmt(data.backedUp || 0)} backed up${data.verified ? ', verified' : ''}). Clear caches if prompted, then launch.</div>`;
    toast(`${modName} updated to ${data.version || 'latest'} (staging + game).`);
    await loadCatalog();
    if (state.tab === 'fixpack') renderFixpack();
  } catch (err) {
    clearInterval(stepPoll);
    if (box) box.innerHTML = `<div class="notice danger">Update failed: ${esc(err.message || err)}<br><span class="small">Common causes: Vortex or the game still running, an expired Nexus sign-in, or the file needs a manual download from <a href="https://www.nexusmods.com/cyberpunk2077/mods/${esc(modId)}" target="_blank" rel="noopener">the Nexus page</a>. Nothing was changed if the download itself failed.</span></div>`;
    toast(String(err.message || err), true);
    if (btn) { btn.disabled = false; btn.textContent = original; }
  }
}

function deleteOldNote() {
  return state.deleteOldVersion === false
    ? ''
    : '\n\nThe older version will be permanently deleted after a successful update (no undo for this mod).';
}


function updRunShow(title) {
  const panel = $('#upd-run');
  if (!panel) return;
  panel.hidden = false;
  const t = $('#upd-run-title');
  if (t) t.textContent = title;
  const counts = $('#upd-run-counts');
  if (counts) counts.textContent = '';
  const log = $('#upd-run-log');
  if (log) log.innerHTML = '';
  const bar = $('#upd-run-bar');
  if (bar) bar.style.width = '0%';
  const cur = $('#upd-run-current');
  if (cur) cur.textContent = '';
  const cancel = $('#upd-run-cancel');
  if (cancel) { cancel.hidden = false; cancel.disabled = false; cancel.textContent = 'Cancel after current mod'; }
  const summary = $('#upd-summary');
  if (summary) summary.innerHTML = '';
  state._updCancel = false;
}

function updRunSetCurrent(name, step) {
  const el = $('#upd-run-current');
  if (el) el.innerHTML = `<strong>${esc(name)}</strong> — ${esc(step || '')}`;
}

function updRunLog(text, cls) {
  const log = $('#upd-run-log');
  if (!log) return;
  const line = document.createElement('div');
  line.className = `upd-log-line ${cls || ''}`;
  line.textContent = text;
  log.appendChild(line);
  log.scrollTop = log.scrollHeight;
}

function updRunProgress(doneCount, total, okCount, failCount) {
  const bar = $('#upd-run-bar');
  if (bar) bar.style.width = total ? `${Math.round((doneCount / total) * 100)}%` : '0%';
  const counts = $('#upd-run-counts');
  if (counts) counts.textContent = total
    ? `${fmt(doneCount)}/${fmt(total)} processed · ${fmt(okCount)} updated · ${fmt(failCount)} failed`
    : '';
}

function updRunFinish(title, success) {
  const t = $('#upd-run-title');
  if (t) t.textContent = title;
  const cancel = $('#upd-run-cancel');
  if (cancel) cancel.hidden = true;
  const bar = $('#upd-run-bar');
  if (bar && success) bar.style.background = 'var(--green)';
}

async function installOneMod(modId, modName, btn, rowStat, row) {
  const setStep = (t) => {
    if (btn) btn.textContent = t;
    if (rowStat) rowStat.innerHTML = `<span class="pill yellow">${esc(t)}</span>`;
    if (row) row.classList.add('upd-row-active');
    updRunSetCurrent(modName, t);
  };
  if (btn) { btn.disabled = true; btn.textContent = 'Updating…'; }
  setStep('Downloading…');
  const stepPoll = setInterval(async () => {
    try {
      const jr = await fetch('/api/mods/update-job', { cache: 'no-store' });
      if (!jr.ok) return;
      const jd = await jr.json();
      if (jd.job && jd.job.step) setStep(jd.job.step);
    } catch { /* keep last step */ }
  }, 1200);
  try {
    const res = await fetch('/api/mods/update-install', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modId }),
    });
    const data = await res.json().catch(() => ({}));
    clearInterval(stepPoll);
    if (!res.ok || !data.ok) throw new Error(data.error || `update failed (${res.status})`);
    return { ok: true, data };
  } catch (err) {
    clearInterval(stepPoll);
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

function renderModUpdates(d) {
  state._updOutdated = d.outdated || [];
  state.deleteOldVersion = d.deleteOldVersion !== false;
  const delCb = $('#upd-delete-old');
  if (delCb) delCb.checked = state.deleteOldVersion;
  const statusEl = $('#upd-status');
  const listEl = $('#upd-list');
  if (!statusEl || !listEl) return;
  const job = d.job || {};
  const barWrap = $('#upd-barwrap');
  const bar = $('#upd-bar');
  const currentEl = $('#upd-current');
  const scanBtnEl = $('#upd-scan');
  const forceBtnEl = $('#upd-scan-force');
  const allBtnEl = $('#upd-all');
  if (scanBtnEl) scanBtnEl.disabled = Boolean(job.running);
  if (forceBtnEl) forceBtnEl.disabled = Boolean(job.running);
  if (allBtnEl) allBtnEl.hidden = !(d.outdated && d.outdated.length) || Boolean(job.running);
  if (barWrap && bar && currentEl) {
    barWrap.hidden = !job.running;
    if (job.running) {
      const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
      bar.style.width = `${pct}%`;
      currentEl.textContent = `Checking ${job.current || '…'} — ${fmt(job.done)}/${fmt(job.total)} (${pct}%)`;
    }
  }
  if (job.running) {
    statusEl.textContent = `Scanning… ${fmt(job.done)}/${fmt(job.total)} checked (${fmt(job.errors)} errors)`;
  } else if (d.scannedAt) {
    statusEl.innerHTML = `Last scan ${esc(fmtDate(d.scannedAt))} · ${fmt(d.checked)} mods checked · <strong style="color:${d.outdated.length ? 'var(--orange)' : 'var(--green)'}">${fmt(d.outdated.length)} outdated</strong>${d.signedIn ? '' : ' · <span style="color:var(--orange)">sign in to Nexus above to scan/install</span>'}`;
  } else {
    statusEl.textContent = d.signedIn ? 'Not scanned yet — press Scan for updates.' : 'Sign in to Nexus above first, then scan.';
  }
  if (!d.outdated.length) {
    listEl.innerHTML = d.scannedAt && !job.running
      ? '<p class="muted small">No outdated mods found. Everything active is on the version Nexus serves as latest.</p>'
      : '';
    return;
  }
  listEl.innerHTML = `
    <div class="table-wrap" style="max-height:380px"><table>
      <thead><tr><th>Mod</th><th>Installed</th><th>Latest on Nexus</th><th>Status</th><th></th></tr></thead><tbody>
      ${d.outdated.map((u) => `
        <tr class="clickable" id="upd-row-${esc(u.modId)}" data-folder="${esc(u.folder)}">
          <td class="name-cell"><strong>${esc(u.name)}</strong><span class="folder">${esc(u.folder)} · Nexus ${esc(u.modId)}</span></td>
          <td class="mono">${esc(u.installedVersion || '—')}</td>
          <td class="mono"><span class="pill orange">${esc(u.latestVersion || '—')}</span></td>
          <td id="upd-rowstat-${esc(u.modId)}"><span class="dim">—</span></td>
          <td class="nowrap"><button class="btn small" data-update-install="${esc(u.modId)}" data-mod-name="${esc(u.name)}">Update</button></td>
        </tr>`).join('')}
      </tbody></table></div>
    <p class="muted small" style="margin-top:8px">Click a row for mod details and pictures. Update replaces the mod in Vortex staging and deploys it (backed up; undo in Health tab backups).</p>`;
  $$('#upd-list [data-update-install]').forEach((btn) => btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const modId = btn.dataset.updateInstall;
    const modName = btn.dataset.modName;
    if (!window.confirm(`Update ${modName} to the latest Nexus version?\n\nDownloads, replaces it in Vortex staging, and deploys to the game.${deleteOldNote()}\n\nClose Cyberpunk 2077 and Vortex first.`)) return;
    const row = btn.closest('tr');
    const rowStat = document.getElementById(`upd-rowstat-${modId}`);
    updRunShow(`Updating ${modName}…`);
    updRunLog(`Starting update: ${modName}`, '');
    const result = await installOneMod(modId, modName, btn, rowStat, row);
    if (result.ok) {
      updRunLog(`✓ ${modName} updated to ${result.data.version || 'latest'} (staging + game${result.data.verified ? ', verified' : ''})`, 'ok');
      updRunProgress(1, 1, 1, 0);
      updRunFinish(`✓ ${modName} updated`, true);
      toast(`${modName} updated to ${result.data.version || 'latest'} (staging + game${result.data.verified ? ', verified' : ''}).`);
      await loadCatalog();
      loadModUpdates();
    } else {
      updRunLog(`✗ ${modName} failed: ${result.error}`, 'fail');
      updRunProgress(1, 1, 0, 1);
      updRunFinish(`✗ ${modName} failed`, false);
      if (rowStat) rowStat.innerHTML = `<span class="pill red" title="${esc(result.error)}">failed</span>`;
      if (row) row.classList.remove('upd-row-active');
      const st = $('#upd-status');
      if (st) st.innerHTML = `<span style="color:var(--red)">${esc(modName)} update failed: ${esc(result.error)}</span>`;
      btn.textContent = 'Update';
      btn.disabled = false;
    }
  }));
}

async function loadModUpdates() {
  try {
    const res = await fetch('/api/mods/updates', { cache: 'no-store' });
    if (!res.ok) return;
    const d = await res.json();
    renderModUpdates(d);
    if (d.job && d.job.running) pollModUpdates();
  } catch { /* card stays with its placeholder text */ }
}

async function pollModUpdates() {
  let running = true;
  while (running) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    if (state.tab !== 'updates') return;
    try {
      const res = await fetch('/api/mods/updates', { cache: 'no-store' });
      if (!res.ok) return;
      const d = await res.json();
      renderModUpdates(d);
      running = Boolean(d.job && d.job.running);
      if (!running) toast(`Update scan complete: ${fmt(d.outdated.length)} outdated mod(s).`);
    } catch { return; }
  }
}

function bindModUpdates() {
  const delCb = $('#upd-delete-old');
  if (delCb) delCb.addEventListener('change', async () => {
    const value = delCb.checked;
    state.deleteOldVersion = value;
    try {
      const res = await fetch('/api/mods/update-settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deleteOldVersion: value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `save failed (${res.status})`);
      toast(value ? 'Old versions will be deleted after successful updates.' : 'Old versions will be kept as backups (undo available).');
    } catch (err) {
      toast(String(err.message || err), true);
      delCb.checked = !value;
      state.deleteOldVersion = !value;
    }
  });
  const scanBtn = $('#upd-scan');
  if (scanBtn) scanBtn.addEventListener('click', async () => {
    scanBtn.disabled = true;
    try {
      const res = await fetch('/api/mods/scan-updates', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `scan failed (${res.status})`);
      toast('Update scan started — progress shows above the list.');
      pollModUpdates();
    } catch (err) {
      toast(String(err.message || err), true);
    } finally { scanBtn.disabled = false; }
  });
  const allBtn = $('#upd-all');
  if (allBtn) allBtn.addEventListener('click', async () => {
    const list = (state._updOutdated || []).slice();
    if (!list.length) { toast('Nothing outdated to update. Run a scan first.'); return; }
    if (!window.confirm(`Update ${list.length} outdated mod(s) one by one?\n\nEach: download latest → replace in Vortex staging → deploy to game.${deleteOldNote()}\n\nClose Cyberpunk 2077 and Vortex first. Failures are skipped and reported.`)) return;
    allBtn.disabled = true;
    updRunShow(`Updating ${list.length} outdated mod(s)…`);
    const cancelBtn = $('#upd-run-cancel');
    if (cancelBtn) cancelBtn.onclick = () => {
      state._updCancel = true;
      cancelBtn.disabled = true;
      cancelBtn.textContent = 'Cancelling after current mod…';
      updRunLog('Cancel requested — current mod will finish, the rest will be skipped.', 'fail');
    };
    const failures = [];
    let doneCount = 0;
    let okCount = 0;
    for (const u of list) {
      if (state._updCancel) {
        updRunLog(`Skipped remaining ${list.length - doneCount - failures.length} mod(s) (cancelled).`, 'fail');
        break;
      }
      const rowBtn = document.querySelector(`#upd-list [data-update-install="${CSS.escape(u.modId)}"]`);
      const rowStat = document.getElementById(`upd-rowstat-${u.modId}`);
      const row = rowBtn ? rowBtn.closest('tr') : null;
      updRunSetCurrent(u.name, `${u.installedVersion} → ${u.latestVersion}`);
      updRunProgress(doneCount + failures.length, list.length, okCount, failures.length);
      const result = await installOneMod(u.modId, u.name, rowBtn, rowStat, row);
      if (result.ok) {
        okCount += 1;
        updRunLog(`✓ ${u.name} ${u.installedVersion} → ${result.data.version || u.latestVersion}`, 'ok');
        if (rowStat) rowStat.innerHTML = '<span class="pill green">✓ updated</span>';
        if (row) row.classList.remove('upd-row-active');
      } else {
        failures.push({ name: u.name, error: result.error });
        updRunLog(`✗ ${u.name} failed: ${result.error}`, 'fail');
        if (rowStat) rowStat.innerHTML = `<span class="pill red" title="${esc(result.error)}">failed</span>`;
        if (row) row.classList.remove('upd-row-active');
        if (rowBtn) { rowBtn.textContent = 'Update'; rowBtn.disabled = false; }
        if (/close|running/i.test(String(result.error || ''))) {
          updRunLog('Stopping: close the game/Vortex and press Update all again.', 'fail');
          break;
        }
      }
      doneCount += failures.length ? 0 : 1;
      updRunProgress(okCount + failures.length, list.length, okCount, failures.length);
    }
    const processed = okCount + failures.length;
    const cancelled = Boolean(state._updCancel);
    updRunFinish(cancelled ? 'Update all cancelled' : 'Update all complete', failures.length === 0 && !cancelled);
    updRunProgress(processed, list.length, okCount, failures.length);
    const summary = $('#upd-summary');
    if (summary) {
      summary.innerHTML = `
        <div class="notice ${failures.length || cancelled ? 'warn' : 'good'}" style="border-left:3px solid ${failures.length ? 'var(--red)' : 'var(--green)'}">
          <strong>${cancelled ? 'Cancelled. ' : ''}Finished: ${fmt(okCount)} updated, ${fmt(failures.length)} failed, ${fmt(list.length - processed)} skipped.</strong>
          ${failures.length ? `<div style="margin-top:6px">${failures.slice(0, 12).map((f) => `<div class="small">✗ ${esc(f.name)} — ${esc(f.error)}</div>`).join('')}${failures.length > 12 ? `<div class="small dim">…and ${fmt(failures.length - 12)} more</div>` : ''}</div>` : ''}
          <div style="margin-top:8px"><button class="btn ghost small" id="upd-summary-dismiss">Dismiss</button></div>
        </div>`;
      const dismiss = $('#upd-summary-dismiss');
      if (dismiss) dismiss.addEventListener('click', () => {
        summary.innerHTML = '';
        const panel = $('#upd-run');
        if (panel) panel.hidden = true;
      });
    }
    allBtn.disabled = false;
    toast(`Update-all finished: ${fmt(okCount)} updated, ${fmt(failures.length)} failed${cancelled ? ' (cancelled)' : ''}.`, failures.length > 0 || cancelled);
    await loadCatalog();
    loadModUpdates();
  });
  const forceBtn = $('#upd-scan-force');
  if (forceBtn) forceBtn.addEventListener('click', async () => {
    forceBtn.disabled = true;
    try {
      const res = await fetch('/api/mods/scan-updates', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `scan failed (${res.status})`);
      toast('Full rescan started — progress shows above the list.');
      pollModUpdates();
    } catch (err) {
      toast(String(err.message || err), true);
    } finally { forceBtn.disabled = false; }
  });
}

async function loadModImages(m) {
  const box = $('#mod-images');
  if (!box) return;
  try {
    const res = await fetch(`/api/mods/${encodeURIComponent(m.modId)}/images`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`images failed (${res.status})`);
    const d = await res.json();
    const images = d.images || [];
    if (!images.length) {
      box.innerHTML = `<p class="dim small">No preview image available${d.signedIn ? '' : ' (sign in to Nexus above for images)'} — see the <a href="${esc(m.homepage || '')}" target="_blank" rel="noopener">Nexus page gallery</a>.</p>`;
      return;
    }
    box.innerHTML = `
      <img class="mod-main-img" src="${esc(d.mainImage || images[0])}" alt="${esc(m.name)}" referrerpolicy="no-referrer">
      ${images.length > 1 ? `<div class="mod-thumbs">${images.map((src, i) => `<img src="${esc(src)}" data-full="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" class="${i === 0 ? 'is-active' : ''}">`).join('')}</div>` : ''}`;
    const mainImg = box.querySelector('.mod-main-img');
    $$('.mod-thumbs img', box).forEach((thumb) => thumb.addEventListener('click', () => {
      mainImg.src = thumb.dataset.full;
      $$('.mod-thumbs img', box).forEach((t) => t.classList.remove('is-active'));
      thumb.classList.add('is-active');
    }));
  } catch (err) {
    box.innerHTML = `<p class="dim small">Could not load images (${esc(err.message || err)}). See the <a href="${esc(m.homepage || '')}" target="_blank" rel="noopener">Nexus page</a>.</p>`;
  }
}


function renderUpdates() {
  $('#tab-updates').innerHTML = `
    <div class="section-head" style="margin-top:0"><h2>Nexus account</h2><div class="hint">OAuth 2.0 sign-in — no API keys, same as Vortex</div></div>
    <div class="card" style="margin-bottom:18px">
      <div id="nx-oauth-box"><p class="muted small">Checking Nexus sign-in…</p></div>
      <p class="muted small" style="margin-top:10px">
        Sign in with your Nexus Mods account in your browser. Overload never asks for your password or a personal API key;
        access tokens stay on this PC (encrypted with your Windows account when available) and are sent only to Nexus
        when you start a download, scan, or refresh mod pictures. Sign out any time.
      </p>
    </div>

    <div class="section-head"><h2>Framework updater (game 2.51)</h2><div class="hint">update the six core frameworks to 2.51 builds</div></div>
    <div class="card" style="margin-bottom:18px">
      <div id="fu-evidence"></div>
      <div id="fu-body"><p class="muted small">Checking framework versions…</p></div>
      <p class="muted small" style="margin-top:10px">
        <strong style="color:var(--text)">Recommended:</strong> download here (uses your Nexus sign-in), then either install the downloaded zip in Vortex
        (Mod page → Install from file, disable the old copy, Deploy) <em>or</em> press <strong style="color:var(--text)">Update in Vortex &amp; deploy</strong> below —
        that replaces the framework's Vortex staging folder with the downloaded version (old staging backed up first), then deploys it into the game
        exactly like Vortex would, so future Vortex deploys keep the new version. Close Vortex and the game first; Undo restores both staging and game.
        After updating: clear caches (Fix &amp; Order → Log Doctor buttons) and launch.
      </p>
      <div id="fu-backups"></div>
    </div>
    <div class="section-head"><h2>Mod updates</h2><div class="hint">like Vortex: scan, then install</div></div>
    <div class="card">
      <p class="muted small" style="max-width:1000px">
        Checks every active mod (by Nexus ID, deduped) against the latest main file on Nexus and caches the result for 24 hours.
        First scan takes a few minutes (Nexus rate limits). <strong style="color:var(--text)">Update</strong> downloads the new version,
        replaces the mod in Vortex staging, and deploys it to the game — game and Vortex must be closed. Backups/undo live in the Health tab.
      </p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:12px">
        <button class="btn small" id="upd-scan">Scan for updates</button>
        <button class="btn ghost small" id="upd-scan-force" title="Re-check everything now, ignoring the 24h cache">Rescan all</button>
        <button class="btn small" id="upd-all" hidden>Update all outdated</button>
        <label class="check" title="After a successful update, permanently delete the older version (staging backup, older downloads/extracts). No undo for that mod then."><input type="checkbox" id="upd-delete-old" checked> Delete old version after update</label>
        <span class="muted small" id="upd-status">Not scanned yet.</span>
      </div>
      <div id="upd-barwrap" hidden style="margin-top:10px">
        <div class="chart-bar" style="height:10px"><span id="upd-bar" style="width:0%;background:var(--yellow)"></span></div>
        <div class="muted small" id="upd-current" style="margin-top:5px"></div>
      </div>
      <div id="upd-run" hidden style="position:sticky;top:8px;z-index:6;margin-top:14px">
        <div class="card" style="border:2px solid var(--yellow);box-shadow:0 10px 34px rgba(0,0,0,.5)">
          <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
            <strong id="upd-run-title" style="font-size:15px">Updating mods…</strong>
            <span id="upd-run-counts" class="muted small"></span>
            <button class="btn ghost small danger" id="upd-run-cancel" style="margin-left:auto">Cancel after current mod</button>
          </div>
          <div class="chart-bar" style="height:14px;margin-top:10px"><span id="upd-run-bar" style="width:0%;background:var(--yellow);transition:width .3s ease"></span></div>
          <div id="upd-run-current" class="small" style="margin-top:8px"></div>
          <div id="upd-run-log" class="mono small" style="margin-top:8px;max-height:150px;overflow:auto;line-height:1.7"></div>
        </div>
      </div>
      <div id="upd-summary" style="margin-top:12px"></div>
      </div>
      <div id="upd-list" style="margin-top:12px"></div>
    </div>

    <div class="section-head"><h2>Three ways to install this collection</h2><div class="hint">pick the one that matches what you already have</div></div>
    <div class="grid grid-3">
      <div class="card">
        <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">A · Files already on this PC</h3>
        <p class="muted small" style="margin-top:8px">
          You already have every mod file in Vortex's staging folder. “Download deploy kit” above + copy
          <span class="mono">D:\\Vortex Mods\\cyberpunk2077</span> stays where it is. Running the kit's
          <span class="mono">install.ps1</span> puts the exact same files into the game — <strong style="color:var(--text)">nothing to download</strong>.
        </p>
      </div>
      <div class="card">
        <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">B · Fresh PC, same files</h3>
        <p class="muted small" style="margin-top:8px">
          Copy the staging folder (≈50 GiB) and the deploy kit to the new PC, install the game, close it,
          run <span class="mono">install.ps1</span>. Still no downloads — the files travel with the folder.
        </p>
      </div>
      <div class="card">
        <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">C · Fresh PC, no files</h3>
        <p class="muted small" style="margin-top:8px">
          Like a Vortex Collection: the Nexus downloader below re-downloads each active mod's exact pinned
          version from Nexus (needs your Nexus sign-in; Premium is fastest). Archives land in
          <span class="mono">downloads</span> and extract into <span class="mono">collection</span>.
          Files with manual choices (FOMOD variants) may need a quick check afterwards.
        </p>
      </div>
    </div>

    <div class="section-head"><h2>Download the collection from Nexus</h2><div class="hint">uses your Nexus sign-in · no API key · tokens stay on this PC</div></div>
    <div class="card">
      <p class="muted small" style="max-width:1000px">
        Sign in with your Nexus account above (OAuth 2.0, the same way Vortex does — nothing to create or paste).
        The app downloads every <em>active</em> mod at the exact version in your collection (pinned by Nexus file ID),
        one by one. Free accounts are slower and rate-limited; Premium is recommended. Failures are listed with Nexus links so nothing silently goes missing.
      </p>
      <div id="nx-status" style="margin-top:12px"><p class="muted small">Loading download plan…</p></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:12px">
        <button class="btn small" id="nx-start" disabled>Download all active mods</button>
        <button class="btn ghost small" id="nx-cancel" hidden>Cancel</button>
        <span class="muted small" id="nx-progress"></span>
      </div>
      <div id="nx-result" style="margin-top:10px"></div>
      <div style="margin-top:16px;border-top:1px solid rgba(255,255,255,.08);padding-top:14px">
        <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin:0 0 8px">Share this collection</h3>
        <p class="muted small" style="max-width:1000px">
          Export a manifest of your active mods at their exact pinned Nexus versions, and send it to anyone.
          They import it here, see what's already installed vs missing, and download the missing ones with
          <em>their own</em> Nexus sign-in — no Vortex needed on either side.
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:10px">
          <button class="btn small" id="col-export">Export collection manifest (.json)</button>
          <label class="btn ghost small" style="cursor:pointer">Import manifest…<input id="col-import-file" type="file" accept=".json,application/json" hidden></label>
          <button class="btn small" id="col-import-start" hidden>Download missing mods</button>
        </div>
        <div id="col-import-result" style="margin-top:10px"></div>
      </div>
    </div>

  `;
  bindNexusUi();
  loadNexusUi();
  bindModUpdates();
  loadModUpdates();
  loadFrameworkUpdater();
}


function renumberPriorityRows() {
  $$('#prio-body tr[data-pfolder]').forEach((tr, i) => {
    const cell = tr.querySelector('.prio-num');
    if (cell) cell.textContent = String(i + 1);
  });
}

function renderPriorityRows(order) {
  const body = $('#prio-body');
  if (!body) return;
  const byFolder = new Map((state.catalog.mods || []).map((m) => [m.folder, m]));
  body.innerHTML = order.map((folder) => {
    const m = byFolder.get(folder);
    if (!m) return '';
    return `<tr data-pfolder="${esc(folder)}">
      <td class="num mono prio-num"></td>
      <td class="name-cell"><strong class="prio-open" data-pfolder="${esc(folder)}" style="cursor:pointer" title="Open mod details">${esc(m.name)}</strong><span class="folder">${esc(folder)}</span></td>
      <td class="mono">${esc(m.modId || '—')}</td>
      <td class="mono">${esc(m.version || m.fileVersion || '—')}</td>
      <td>${m.active ? '<span class="pill green">active</span>' : '<span class="pill inactive">inactive</span>'}</td>
      <td class="nowrap">
        <button class="btn ghost small" data-pmove="top" title="Move to top (loads first)">⤒</button>
        <button class="btn ghost small" data-pmove="up" title="Move up">↑</button>
        <button class="btn ghost small" data-pmove="down" title="Move down">↓</button>
        <button class="btn ghost small" data-pmove="bottom" title="Move to bottom (wins conflicts)">⤓</button>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" class="empty">No mods.</td></tr>';
  renumberPriorityRows();
}

async function loadPriorityEditor() {
  const body = $('#prio-body');
  if (!body) return;
  try {
    const res = await fetch('/api/priority/order', { cache: 'no-store' });
    if (!res.ok) throw new Error(`priority load failed (${res.status})`);
    const d = await res.json();
    renderPriorityRows(d.order || []);
    const src = $('#prio-source');
    if (src) src.innerHTML = d.source === 'app'
      ? `<span class="pill green">app-saved order</span> <span class="dim small">saved ${esc(fmtDate(d.savedAt))} — deploy kit uses it</span>`
      : '<span class="pill cyan">default (alphabetical)</span> <span class="dim small">— save an order to make the deploy kit use it</span>';
  } catch (err) {
    body.innerHTML = `<tr><td colspan="6" class="empty">Could not load priority order: ${esc(err.message || err)}</td></tr>`;
    return;
  }

  const tbody = $('#prio-body');
  tbody.addEventListener('click', (e) => {
    const opener = e.target.closest('.prio-open');
    if (opener) { openMod(opener.dataset.pfolder); return; }
    const btn = e.target.closest('[data-pmove]');
    if (!btn) return;
    const tr = btn.closest('tr[data-pfolder]');
    if (!tr) return;
    const move = btn.dataset.pmove;
    if (move === 'top') tbody.prepend(tr);
    else if (move === 'bottom') tbody.append(tr);
    else if (move === 'up' && tr.previousElementSibling) tbody.insertBefore(tr, tr.previousElementSibling);
    else if (move === 'down' && tr.nextElementSibling) tbody.insertBefore(tr.nextElementSibling, tr);
    renumberPriorityRows();
  });

  const q = $('#prio-q');
  if (q) q.addEventListener('input', () => {
    const needle = q.value.trim().toLowerCase();
    $$('#prio-body tr[data-pfolder]').forEach((tr) => {
      tr.style.display = !needle || tr.innerText.toLowerCase().includes(needle) ? '' : 'none';
    });
  });

  const saveBtn = $('#prio-save');
  if (saveBtn) saveBtn.addEventListener('click', async () => {
    const folders = $$('#prio-body tr[data-pfolder]').map((tr) => tr.dataset.pfolder);
    saveBtn.disabled = true;
    try {
      const res = await fetch('/api/priority/order', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folders }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `save failed (${res.status})`);
      toast(`Priority order saved (${fmt(data.count)} mods). New deploy kits will resolve conflicts in this order — bottom wins.`);
      loadPriorityEditor();
      loadDeployKitInfoSafe();
    } catch (err) {
      toast(String(err.message || err), true);
    } finally { saveBtn.disabled = false; }
  });

  const resetBtn = $('#prio-reset');
  if (resetBtn) resetBtn.addEventListener('click', async () => {
    if (!window.confirm('Reset the priority order to the default (alphabetical) and stop using the app-saved order in deploy kits?')) return;
    try {
      const res = await fetch('/api/priority/reset', { method: 'POST' });
      if (!res.ok) throw new Error(`reset failed (${res.status})`);
      toast('Priority order reset to default.');
      loadPriorityEditor();
    } catch (err) { toast(String(err.message || err), true); }
  });
}

function loadDeployKitInfoSafe() {
  if (typeof loadDeployKitInfo === 'function') {
    try { loadDeployKitInfo(); } catch { /* dk card lives on another tab */ }
  }
}



function setupCardHtml(prefix) {
  const canBrowse = typeof window !== 'undefined' && window.nca && window.nca.pickFolder;
  const browseBtn = (target) => canBrowse
    ? `<button class="btn ghost small setup-browse" data-target="${target}">Browse…</button>` : '';
  return `
    <div class="card" style="margin-bottom:18px">
      <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">Game &amp; Vortex paths</h3>
      <p class="muted small" style="margin-top:8px">
        Point the app at your Cyberpunk 2077 install and Vortex staging folder. Leave <strong style="color:var(--text)">Profile</strong> blank to auto-detect the
        Cyberpunk 2077 Vortex profile. Paths are saved in this app's settings; restart the app after changing them so every feature uses them.
      </p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:12px">
        <button class="btn small" id="${prefix}-detect">Detect automatically</button>
        <span class="muted small" id="${prefix}-detect-status"></span>
      </div>
      <div id="${prefix}-results" style="margin-top:10px"></div>
      <div class="grid grid-2" style="margin-top:12px">
        <label class="small muted">Game folder (Cyberpunk 2077)
          <span style="display:flex;gap:6px;margin-top:4px"><input id="${prefix}-game" type="text" style="flex:1" placeholder="D:\\SteamLibrary\\steamapps\\common\\Cyberpunk 2077" autocomplete="off">${browseBtn(`${prefix}-game`)}</span>
        </label>
        <label class="small muted">Vortex staging folder
          <span style="display:flex;gap:6px;margin-top:4px"><input id="${prefix}-staging" type="text" style="flex:1" placeholder="D:\\Vortex Mods\\cyberpunk2077" autocomplete="off">${browseBtn(`${prefix}-staging`)}</span>
        </label>
        <label class="small muted">Vortex app-data folder (optional)
          <span style="display:flex;gap:6px;margin-top:4px"><input id="${prefix}-vortex" type="text" style="flex:1" placeholder="%APPDATA%\\Vortex" autocomplete="off">${browseBtn(`${prefix}-vortex`)}</span>
        </label>
        <label class="small muted">Vortex profile ID (optional)
          <span style="display:flex;gap:6px;margin-top:4px"><input id="${prefix}-profile" type="text" style="flex:1" placeholder="auto-detect" autocomplete="off"></span>
        </label>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:14px">
        <button class="btn small" id="${prefix}-apply">Save paths &amp; rescan</button>
        <button class="btn ghost small" id="${prefix}-restart" hidden>Restart app</button>
        <span class="muted small" id="${prefix}-apply-status"></span>
      </div>
    </div>`;
}

function bindSetupCard(prefix) {
  const root = document.getElementById(`${prefix}-detect`);
  if (!root || root.dataset.bound) return;
  root.dataset.bound = '1';
  const statusEl = document.getElementById(`${prefix}-detect-status`);
  const resultsEl = document.getElementById(`${prefix}-results`);
  const gameInput = document.getElementById(`${prefix}-game`);
  const stagingInput = document.getElementById(`${prefix}-staging`);
  const vortexInput = document.getElementById(`${prefix}-vortex`);
  const profileInput = document.getElementById(`${prefix}-profile`);

  const fillSelects = (data) => {
    const mk = (label, items, input) => {
      if (!items || !items.length) return `<p class="dim small" style="margin-top:6px">${label}: none found — type or browse the path manually.</p>`;
      return `<label class="small muted" style="display:block;margin-top:8px">${label}
        <select data-for="${input.id}" style="display:block;margin-top:4px;min-width:280px">
          <option value="">— choose detected path —</option>
          ${items.map((c) => `<option value="${esc(c.path)}">${esc(c.path)} (${esc(c.source)})</option>`).join('')}
        </select></label>`;
    };
    const profItems = (data.profiles || []).map((pr) => ({
      path: pr.id,
      source: `${pr.name} · ${fmt(pr.mods)} mods`,
    }));
    resultsEl.innerHTML =
      mk('Detected game installs', data.gameCandidates, gameInput) +
      mk('Detected Vortex staging folders', data.stagingCandidates, stagingInput) +
      (profItems.length ? mk('Cyberpunk 2077 Vortex profiles', profItems, profileInput) : '') +
      `<p class="dim small" style="margin-top:6px">Vortex app-data: <span class="mono">${esc(data.vortexDir || '')}</span>${data.vortexFound ? '' : ' (not found — Vortex may store data elsewhere; set it manually)'}</p>`;
    resultsEl.querySelectorAll('select').forEach((sel) => {
      sel.addEventListener('change', () => {
        const input = document.getElementById(sel.dataset.for);
        if (input && sel.value) input.value = sel.value;
      });
    });
  };

  document.getElementById(`${prefix}-detect`).addEventListener('click', async () => {
    if (statusEl) statusEl.textContent = 'Detecting…';
    try {
      const res = await fetch('/api/settings/detect', { cache: 'no-store' });
      if (!res.ok) throw new Error(`detect failed (${res.status})`);
      const data = await res.json();
      fillSelects(data);
      if (statusEl) statusEl.textContent = `Found ${fmt((data.gameCandidates || []).length)} game install(s), ${fmt((data.stagingCandidates || []).length)} staging folder(s).`;
      // Auto-fill from detection (still editable) so Apply works in one click.
      if ((data.gameCandidates || []).length) gameInput.value = data.gameCandidates[0].path;
      if ((data.stagingCandidates || []).length) stagingInput.value = data.stagingCandidates[0].path;
      if ((data.profiles || []).length && !profileInput.value) profileInput.value = data.profiles[0].id;
      if (!vortexInput.value && data.vortexDir) vortexInput.value = data.vortexDir;
    } catch (err) {
      if (statusEl) statusEl.innerHTML = `<span style="color:var(--red)">${esc(err.message || err)}</span>`;
    }
  });

  $$('.setup-browse').forEach((btn) => btn.addEventListener('click', async () => {
    if (!window.nca || !window.nca.pickFolder) return;
    const picked = await window.nca.pickFolder();
    if (picked) document.getElementById(btn.dataset.target).value = picked;
  }));

  const applyBtn = document.getElementById(`${prefix}-apply`);
  if (applyBtn) applyBtn.addEventListener('click', async () => {
    const status = document.getElementById(`${prefix}-apply-status`);
    const payload = {
      game: gameInput.value.trim(),
      staging: stagingInput.value.trim(),
      vortex: vortexInput.value.trim(),
      profile: profileInput.value.trim(),
    };
    applyBtn.disabled = true;
    if (status) status.textContent = 'Saving and rescanning…';
    try {
      const res = await fetch('/api/settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `save failed (${res.status})`);
      const scanRes = await fetch('/api/rescan', { method: 'POST' });
      const scanData = await scanRes.json().catch(() => ({}));
      if (!scanRes.ok) throw new Error((scanData && scanData.error) || `rescan failed (${scanRes.status}) — check the paths`);
      if (status) status.innerHTML = `<span style="color:var(--green)">Saved and rescanned: ${fmt(scanData.counts ? scanData.counts.total : 0)} mods found.</span> Restart the app so deploy/update features use the new paths too.`;
      const restartBtn = document.getElementById(`${prefix}-restart`);
      if (restartBtn) {
        restartBtn.hidden = false;
        restartBtn.onclick = () => {
          if (window.nca && window.nca.restartApp) window.nca.restartApp();
          else window.location.reload();
        };
      }
      await loadCatalog();
      renderTab(state.tab);
    } catch (err) {
      if (status) status.innerHTML = `<span style="color:var(--red)">${esc(err.message || err)}</span>`;
    } finally { applyBtn.disabled = false; }
  });
}

function renderWizard() {
  const panel = document.querySelector('.panel.is-active');
  if (!panel) return;
  const err = (state.catalog && state.catalog.error) || 'No catalog yet.';
  panel.innerHTML = `
    <div class="banner danger">
      <div class="banner-icon">&#9888;</div>
      <div>
        <h3>Welcome — point the app at your game first</h3>
        <p>${esc(err)}</p>
        <p style="margin-top:6px">The app reads your Vortex staging folder (where the mod files live) and your Cyberpunk 2077 install. It never modifies Vortex's database or the game files themselves. Detect your paths below, or type/browse them manually.</p>
      </div>
    </div>
    ${setupCardHtml('wz')}
    <div class="notice">
      <strong>No Vortex?</strong> That’s fine — the app works from the staging folder alone, and after your first deploy you can launch and maintain everything from here (see <span class="mono">README-deploy</span> in the deploy kit).
    </div>`;
  bindSetupCard('wz');
}


async function loadDiskUsage() {
  const el = $('#disk-usage-card');
  if (!el) return;
  const fmtMB = (b) => b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;
  try {
    const res = await fetch('/api/disk-usage', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `disk usage failed (${res.status})`);
    el.innerHTML = `
      <p class="muted small">App data total (listed categories): <strong style="color:var(--text)">${fmtMB(data.total)}</strong> · <span class="mono">${esc(data.dataDir || '')}</span></p>
      <div class="table-wrap" style="margin-top:10px"><table>
        <thead><tr><th>Category</th><th>Space</th><th>Files</th><th>Note</th><th></th></tr></thead>
        <tbody>
          ${data.rows.map((r) => `<tr><td><strong>${esc(r.label)}</strong><div class="dim small mono">${esc(r.path)}</div></td><td class="mono">${fmtMB(r.bytes)}</td><td>${fmt(r.files)}</td><td class="muted small">${esc(r.note)}</td><td>${r.cleanable && r.bytes > 0 ? `<button class="btn ghost small disk-clean" data-cat="${esc(r.id)}" data-label="${esc(r.label)}">Clean cache</button>` : (r.cleanable ? '<span class="dim small">empty</span>' : '<span class="dim small">keep (restore point)</span>')}</td></tr>`).join('')}
        </tbody>
      </table></div>
      <p class="muted small" style="margin-top:8px">Cleanup only clears re-downloadable caches (Nexus download archives and framework update downloads). Backups, quarantine and snapshots are restore points and are never auto-deleted.</p>`;
    $$('#disk-usage-card .disk-clean').forEach((btn) => btn.addEventListener('click', async () => {
      if (!window.confirm(`Clear the ${btn.dataset.label} cache? The files are re-downloaded on demand; nothing else is touched.`)) return;
      btn.disabled = true;
      try {
        const r = await fetch('/api/disk/cleanup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: btn.dataset.cat }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.ok) throw new Error(d.error || `cleanup failed (${r.status})`);
        toast(`Freed ${fmtMB(d.freed || 0)}.`);
        await loadDiskUsage();
      } catch (err) { toast(String(err.message || err), true); btn.disabled = false; }
    }));
  } catch (err) {
    el.innerHTML = `<div class="notice danger">${esc(err.message || err)}</div>`;
  }
}

function renderHealth() {
  const c = state.catalog;
  const h = c.health;
  const fw = h.frameworkSummary;
  const coreGaps = h.frameworks.filter((f) => f.core && f.status !== 'deployed');
  const statusPillFor = (status) => {
    if (status === 'deployed') return '<span class="pill green">Working</span>';
    if (status === 'unmanaged') return '<span class="pill orange">Files present, not deployed</span>';
    if (status === 'absent') return '<span class="pill red">Missing</span>';
    return '<span class="pill dim">Not in collection</span>';
  };

  $('#tab-health').innerHTML = `
    <details class="adv-details" style="margin-bottom:18px"><summary class="adv-summary">Game &amp; Vortex paths (advanced)</summary>
    ${setupCardHtml('hs')}
    </details>
    ${coreGaps.length ? `
      <div class="banner danger">
        <div class="banner-icon">&#9888;</div>
        <div>
          <h3>Critical: ${coreGaps.length} core framework${coreGaps.length > 1 ? 's are' : ' is'} not deployed</h3>
          <p>${esc(coreGaps.map((f) => f.label).join(', '))}. Staging folders exist and the backup marks them enabled, but the game folder has no expected binary and no Vortex deployment entries for them. Until this is resolved, CET, redscript, ArchiveXL, TweakXL, Codeware and RED4ext mods cannot load correctly even though ${fmt(c.counts.active)} mods are marked active.</p>
        </div>
      </div>` : `
      <div class="banner good"><div class="banner-icon">&#10003;</div><div><h3>Core frameworks look deployed</h3><p>All six core framework binaries were found in the expected game paths.</p></div></div>`}

    <div class="grid grid-4">
      <div class="card stat cyan"><div class="label">Framework mods</div><div class="value">${fw.total}</div><div class="foot">${fw.deployed} deployed · ${fw.absent} absent</div></div>
      <div class="card stat green"><div class="label">Backup enabled</div><div class="value">${fmt(c.counts.backupEnabled)}</div><div class="foot">profile ${esc(c.profile)}</div></div>
      <div class="card stat orange"><div class="label">Backup disabled</div><div class="value">${fmt(c.counts.disabledInBackup)}</div><div class="foot">not necessarily current</div></div>
      <div class="card stat red"><div class="label">Stale deployment</div><div class="value">${fmt(c.counts.staleDeployment)}</div><div class="foot">entries but no files present</div></div>
    </div>

    <div class="section-head"><h2>Framework health</h2><div class="hint">Binaries are checked only at known paths · absence is evidence, not proof</div></div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Framework</th><th>Version</th><th>Status</th><th></th></tr></thead>
        <tbody>
          ${h.frameworks.map((f, fi) => `
            <tr>
              <td><strong>${esc(f.label)}</strong>${f.core ? ' <span class="pill yellow">core</span>' : ''}<div class="dim small">Nexus ${esc(f.modId)}</div></td>
              <td class="mono">${esc(f.version || '—')}${f.versionSource === 'app-updater' ? '<div class="dim small">via app updater</div>' : ''}</td>
              <td>${statusPillFor(f.status)}</td>
              <td><button class="btn ghost small" data-fw-detail="fw-detail-${fi}">Details</button></td>
            </tr>
            <tr class="fw-detail" id="fw-detail-${fi}" hidden><td colspan="4" class="mono small muted">
              Folder: ${esc(f.folder || '—')}<br>
              Deployed files: ${fmt(f.deployedFiles)} &middot; Binaries found: ${f.binariesExpected ? `${f.binariesFound}/${f.binariesExpected}` : 'n/a'}<br>
              Vortex backup: ${f.inBackup ? (f.backupEnabled ? 'enabled' : 'disabled') : 'not tracked'}
            </td></tr>`).join('')}
        </tbody>
      </table>
    </div>

    <div class="grid grid-2" style="margin-top:18px">
      <div class="card">
        <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">Deployment snapshot</h3>
        <dl class="kv" style="margin-top:12px">
          <dt>Manifest</dt><dd class="mono">${esc(h.deployment.path)}</dd>
          <dt>Deployed at</dt><dd>${fmtDate(h.deployment.timestamp)} <span class="dim">(${fmt(h.deployment.ageDays)} days old)</span></dd>
          <dt>Entries</dt><dd>${fmt(h.deployment.entries)} files · ${fmt(h.deployment.sources)} source mods</dd>
          <dt>Stale sources</dt><dd>${fmt(h.deployment.staleSources)} deployment sources not in staging</dd>
          <dt>Backup</dt><dd>${fmtDate(h.backup.timestamp)} <span class="dim">(${fmt(h.backup.ageDays)} days old)</span></dd>
          <dt>Backup mods</dt><dd>${fmt(h.backup.mods)} tracked · ${fmt(h.backup.enabled)} enabled</dd>
          <dt>Game</dt><dd class="mono">${esc(h.game.path)} · v${esc(h.game.version)}</dd>
        </dl>
      </div>
      <div class="card">
        <h3 style="font-size:13px;letter-spacing:.08em;text-transform:uppercase">Verification steps</h3>
        <ol class="muted small" style="margin:10px 0 0;padding-left:18px;line-height:1.8">
          <li>Open Vortex and confirm each core framework is installed, enabled, and has no red deployment warning.</li>
          <li>Check the staging folders exist for CET, RED4ext, redscript, ArchiveXL, TweakXL and Codeware.</li>
          <li>Click <strong>Deploy</strong>. Then confirm <span class="mono">red4ext\\RED4ext.dll</span> and <span class="mono">bin\\x64\\plugins\\cyber_engine_tweaks.asi</span> exist.</li>
          <li>If Vortex says the mod is enabled but deploys nothing, reinstall that framework or purge and redeploy.</li>
          <li>Launch the game once and check <span class="mono">red4ext\\logs</span> for a current timestamp.</li>
        </ol>
        <p class="muted small" style="margin-top:12px">The game folder has CET config/log folders and a <span class="mono">cyber_engine_treaks</span> typo folder, but no CET binary. That is consistent with a partial or manual install, not a healthy Vortex deployment.</p>
      </div>
    </div>

    <details class="adv-details"><summary class="adv-summary">Stale deployment — ${fmt(h.staleDeployment.length)} mod(s) with deployment entries but no files present</summary>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Mod</th><th>Nexus</th><th>Deployed entries</th></tr></thead>
        <tbody>
          ${h.staleDeployment.map((m) => `<tr><td><strong>${esc(m.name)}</strong><div class="dim small mono">${esc(m.folder)}</div></td><td class="mono">${esc(m.modId)}</td><td class="num">${fmt(m.deployedFiles)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">None.</td></tr>'}
        </tbody>
      </table>
    </div>
    <p class="muted small" style="margin-top:8px">Re-deploy in Vortex. If the files still do not appear, reinstall the mod. Do not delete the staging folder until the game confirms the content is missing.</p>

    </details>
    <details class="adv-details"><summary class="adv-summary">Backup-disabled mods — ${fmt(h.disabledInBackup.length)} (enabled flags only, not deletion candidates)</summary>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Mod</th><th>Nexus</th><th>Currently active</th></tr></thead>
        <tbody>
          ${h.disabledInBackup.slice(0, 60).map((m) => `<tr><td><strong>${esc(m.name)}</strong><div class="dim small mono">${esc(m.folder)}</div></td><td class="mono">${esc(m.modId)}</td><td>${m.active ? '<span class="pill green">yes</span>' : '<span class="pill dim">no</span>'}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">None.</td></tr>'}
        </tbody>
      </table>
    </div>
    ${h.disabledInBackup.length > 60 ? `<p class="muted small" style="margin-top:8px">Showing first 60 of ${fmt(h.disabledInBackup.length)}.</p>` : ''}

    </details>
    <details class="adv-details"><summary class="adv-summary">Staging folders absent from backup — ${fmt(h.notInBackup.length)} (may be newer installs)</summary>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Mod</th><th>Nexus</th><th>Active</th></tr></thead>
        <tbody>
          ${h.notInBackup.slice(0, 40).map((m) => `<tr><td><strong>${esc(m.name)}</strong><div class="dim small mono">${esc(m.folder)}</div></td><td class="mono">${esc(m.modId)}</td><td>${m.active ? '<span class="pill green">yes</span>' : '<span class="pill dim">no</span>'}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">None.</td></tr>'}
        </tbody>
      </table>
    </div>
    ${h.notInBackup.length > 40 ? `<p class="muted small" style="margin-top:8px">Showing first 40 of ${fmt(h.notInBackup.length)}.</p>` : ''}
    </details>

    <div class="section-head"><h2>Disk usage (app data)</h2><div class="hint">backups &amp; quarantine are restore points — never auto-deleted</div></div>
    <div class="card" id="disk-usage-card"><p class="muted small">Loading disk usage…</p></div>
  `;
  bindSetupCard('hs');
  loadDiskUsage();
  $$('[data-fw-detail]').forEach((btn) => btn.addEventListener('click', () => {
    const row = document.getElementById(btn.dataset.fwDetail);
    if (row) row.hidden = !row.hidden;
  }));
}

function openMod(folder) {
  const c = state.catalog;
  const m = c.mods.find((x) => x.folder === folder);
  if (!m) return;
  const fw = c.health.frameworks.find((f) => f.modId === m.modId);
  const audit = m.audit || {
    tier: m.tier,
    reason: 'No official feature overlap was detected. The mod is marked unaffected.',
    action: 'No action indicated.',
    source: '',
  };
  const tags = (m.tags || []).map((id) => `<span class="pill cyan">${esc(featureName(id))}</span>`).join('');
  const framework = fw ? `<span class="pill ${fw.status === 'deployed' ? 'green' : 'red'}">framework ${esc(fw.status)}</span>` : '';
  $('#modal-body').innerHTML = `
    <h2 id="modal-title">${esc(m.name)}</h2>
    <div class="modal-sub">Nexus ${esc(m.modId || '—')} · v${esc(m.version || m.fileVersion || '—')} · ${esc(m.category)} · ${esc(m.author || 'unknown author')}</div>
    <div class="chips">${statusPill(m)} ${tierPill(m.tier)} ${framework} ${backupPill(m)} ${m.stale ? '<span class="pill red">stale deployment</span>' : ''} ${m.emptyStaging ? '<span class="pill orange">empty staging</span>' : ''} ${tags}</div>
    ${m.modId ? '<div id="mod-images" style="margin:12px 0 4px"><p class="dim small">Loading mod images…</p></div>' : ''}
    <dl class="kv">
      <dt>Folder</dt><dd class="mono">${esc(m.folder)} <button class="btn ghost small" data-copy="${esc(m.folder)}">Copy</button></dd>
      <dt>Deployed files</dt><dd>${fmt(m.deployedFiles)} Vortex entries · ${fmt(m.presentFiles)} staged files present in game</dd>
      <dt>Staged files</dt><dd>${fmt(m.stagedFiles)} files · ${fmtSize(m.size)}</dd>
      <dt>File types</dt><dd>${Object.entries(m.kinds || {}).map(([k, v]) => `${esc(k)} ${fmt(v)}`).join(' · ') || '—'}</dd>
      <dt>Flags</dt><dd>${[
        m.isRedmod ? 'REDmod' : '', m.hasArchive ? 'archive' : '', m.hasReds ? '.reds' : '',
        m.hasLua ? 'Lua' : '', m.hasCET ? 'CET' : '', m.hasRed4ext ? 'RED4ext' : '',
        m.hasBin ? 'bin' : '', m.hasV2077 ? 'V2077' : '',
      ].filter(Boolean).map((x) => `<span class="pill dim">${esc(x)}</span>`).join(' ') || '—'}</dd>
      <dt>Backup</dt><dd>${m.inBackup ? (m.backupEnabled ? 'enabled' : 'disabled') : 'not tracked'} · profile ${esc(c.profile)}</dd>
    </dl>
    <div class="notice ${m.tier === 'obsolete' ? 'danger' : m.tier === 'review' ? 'warn' : ''}" style="margin-top:16px">
      <strong>${esc(tierPill(m.tier).replace(/<[^>]+>/g, ''))}:</strong> ${esc(audit.reason)}<br><br>
      <strong>Action:</strong> ${esc(audit.action)}
    </div>
    ${m.description ? `<div class="desc">${esc(m.description)}</div>` : ''}
    ${(m.archives || []).length ? `<p class="small muted"><strong>Archives:</strong> <span class="mono">${m.archives.map(esc).join(', ')}</span></p>` : ''}
    ${(m.plugins || []).length ? `<p class="small muted"><strong>Plugins:</strong> <span class="mono">${m.plugins.map(esc).join(', ')}</span></p>` : ''}
    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:14px">
      ${m.homepage ? `<a class="btn small" href="${esc(m.homepage)}" target="_blank" rel="noopener">Open Nexus page</a>` : ''}
      ${audit.source ? `<a class="btn ghost small" href="${esc(audit.source)}" target="_blank" rel="noopener">Source</a>` : ''}
    </div>
  `;
  $('#modal').hidden = false;
  document.body.style.overflow = 'hidden';
  if (m.modId) loadModImages(m);
}

function closeModal() {
  $('#modal').hidden = true;
  document.body.style.overflow = '';
}

document.addEventListener('click', (e) => {
  const tab = e.target.closest('.tab');
  if (tab) {
    setTab(tab.dataset.tab);
    return;
  }
  const goto = e.target.closest('[data-goto]');
  if (goto) {
    setTab(goto.dataset.goto);
    return;
  }
  const row = e.target.closest('tr[data-folder]');
  if (row) {
    openMod(row.dataset.folder);
    return;
  }
  const close = e.target.closest('[data-close-modal]');
  if (close) {
    closeModal();
    return;
  }
  const copy = e.target.closest('[data-copy]');
  if (copy) {
    navigator.clipboard.writeText(copy.dataset.copy).then(() => toast('Folder path copied.')).catch(() => toast('Could not copy path.', true));
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#modal').hidden) closeModal();
});

async function checkAppUpdate() {
  try {
    const res = await fetch('/api/app-update-check', { cache: 'no-store' });
    if (!res.ok) return;
    const d = await res.json();
    if (d && d.updateAvailable) {
      state.appUpdate = d;
      if (state.tab === 'overview' && state.catalog) renderOverview();
    }
  } catch { /* no update check available */ }
}

async function pollGameStatus() {
  const el = $('#game-status');
  const stopBtn = $('#stop-game');
  try {
    const res = await fetch('/api/game/status', { cache: 'no-store' });
    if (!res.ok) return;
    const d = await res.json();
    if (el) el.textContent = d.running
      ? `game: running (v${d.exeVersion || '?'})`
      : `game: closed (v${d.exeVersion || '?'})${d.outdatedFrameworks ? ` · ${fmt(d.outdatedFrameworks)} framework(s) outdated` : ''}`;
    if (stopBtn) stopBtn.hidden = !d.running;
    const launchBtn = $('#launch-game');
    if (launchBtn) launchBtn.disabled = Boolean(d.running);
  } catch { /* server busy rescanning etc. */ }
}

async function launchGame(via, force = false) {
  const res = await fetch('/api/game/launch', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ via, force }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 409 && data.needsConfirm && !force) {
    const text = (data.warnings || []).map((w) => `• ${w}`).join('\n\n');
    if (!window.confirm(`Heads up before launch:\n\n${text}\n\nLaunch anyway?`)) return;
    return launchGame(via, true);
  }
  if (!res.ok || !data.ok) throw new Error(data.error || `launch failed (${res.status})`);
  toast(via === 'steam' ? 'Launching Cyberpunk 2077 via Steam…' : 'Launching Cyberpunk 2077…');
  setTimeout(pollGameStatus, 1500);
}

$('#rescan').addEventListener('click', async () => {
  const btn = $('#rescan');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span>Scanning';
  try {
    const res = await fetch('/api/rescan', { method: 'POST' });
    if (!res.ok) throw new Error(`rescan failed (${res.status})`);
    const result = await res.json();
    await loadCatalog();
    renderTab(state.tab);
    toast(`Rescan complete in ${(result.ms / 1000).toFixed(1)}s · ${fmt(result.counts.total)} mods.`);
  } catch (err) {
    toast(String(err.message || err), true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Rescan';
  }
});

const launchBtnEl = $('#launch-game');
if (launchBtnEl) launchBtnEl.addEventListener('click', async () => {
  launchBtnEl.disabled = true;
  try { await launchGame('exe'); } catch (err) { toast(String(err.message || err), true); }
  pollGameStatus();
});
const launchSteamEl = $('#launch-steam');
if (launchSteamEl) launchSteamEl.addEventListener('click', async () => {
  try { await launchGame('steam'); } catch (err) { toast(String(err.message || err), true); }
  pollGameStatus();
});
const stopBtnEl = $('#stop-game');
if (stopBtnEl) stopBtnEl.addEventListener('click', async () => {
  if (!window.confirm('Close Cyberpunk 2077 now? Unsaved progress may be lost.')) return;
  try {
    const res = await fetch('/api/game/stop', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `stop failed (${res.status})`);
    toast('Cyberpunk 2077 closed.');
  } catch (err) { toast(String(err.message || err), true); }
  pollGameStatus();
});
pollGameStatus();
setInterval(pollGameStatus, 5000);

(async () => {
  try {
    await loadCatalog();
    renderTab('overview');
    checkAppUpdate();
    const wantedTab = new URLSearchParams(window.location.search).get('tab');
    if (wantedTab && TAB_TITLES[wantedTab] && wantedTab !== 'overview') setTab(wantedTab);
  } catch (err) {
    $('#tab-overview').innerHTML = `<div class="banner danger"><div class="banner-icon">&#9888;</div><div><h3>Could not load catalog</h3><p>${esc(err.message || err)}</p><p class="small">Run <span class="mono">node scanner.js</span> in the app folder, then reload.</p></div></div>`;
  }
})();
