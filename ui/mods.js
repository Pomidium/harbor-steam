import { invoke } from '@tauri-apps/api/core';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The room owns presentation only; native commands revalidate game and package identity.
export function createModsRoom(app, isActive, leave) {
  let games = null, warnings = [], selected = null, catalog = null, status = null;
  let catalogError = '', statusError = '', notice = '', failed = false, pending = '';
  let provider = 'workshop', query = '', limit = 40, acknowledged = false;
  let versions = new Map();
  let generation = 0, active = false, reading = false;
  const game = () => games?.find((g) => g.app_id === selected);
  const valid = (token) => active && token === generation && isActive();
  const button = (id, label, disabled = false, kind = 'secondary') => `<button id="${id}" class="${kind}" ${disabled ? 'disabled' : ''}>${label}</button>`;

  function render() {
    if (!active || !isActive()) return;
    const g = game();
    const scroll = app.querySelector('.mods-room .content')?.scrollTop ?? 0;
    const focused = app.contains(document.activeElement) ? document.activeElement.id : '';
    app.innerHTML = `<div class="app-frame mods-room"><aside class="rail"><div class="identity"><span class="brand-icon">H</span><span class="brand-name">Harbor <small>for Steam</small></span></div><div class="rail-art" aria-hidden="true"><div class="arc a"></div><div class="arc b"></div><div class="arc c"></div><div class="horizon"></div></div><div class="rail-caption">Make it yours.<br><span>Keep control.</span></div></aside>
      <main class="workspace"><header class="workspace-header"><nav class="room-nav" aria-label="Rooms">${button('mods-back', 'Back to setup', false, 'quiet')}<span>MODS / ALT+8</span></nav></header>
      <div class="content"><p class="eyebrow">HARBOR / MODS</p><h1>Your games, your mods</h1><p class="description">Choose an installed Steam game. Steam owns Workshop subscriptions; Harbor manages supported Thunderstore bundles. Play stays in Steam.</p>
      <label class="mods-label" for="mod-game">Installed game</label><select id="mod-game" ${pending || !games?.length ? 'disabled' : ''}><option value="">${games === null ? 'Library not loaded' : games.length ? 'Choose a game' : 'No installed games found'}</option>${(games || []).map((item) => `<option value="${item.app_id}" ${item.app_id === selected ? 'selected' : ''}>${esc(item.name)} (${item.app_id})</option>`).join('')}</select>
      ${warnings.length ? `<details><summary>Library warnings (${warnings.length})</summary><div class="details-body">${warnings.map((w) => `<p>${esc(w)}</p>`).join('')}</div></details>` : ''}
      ${g ? `<div class="mods-tabs" role="group" aria-label="Mod provider">${button('mods-workshop', 'Steam Workshop', false, provider === 'workshop' ? 'primary' : 'secondary')}${button('mods-thunderstore', 'Thunderstore', false, provider === 'thunderstore' ? 'primary' : 'secondary')}</div>${provider === 'workshop' ? workshop(g) : thunderstore()}` : '<p class="step-note">Install a game in Steam, then refresh this library. External Steam libraries are discovered from Steam’s own records.</p>'}
      ${reading ? '<p class="step-note" role="status">Reading managed state and fetching the live Thunderstore catalog… Workshop remains available.</p>' : ''}
      ${pending ? `<p class="notice" role="status" aria-live="polite">${esc(pending)}. Please wait; leaving this room does not cancel a native operation.</p>` : ''}
      ${notice ? `<p class="notice ${failed ? 'error' : ''}" role="status">${esc(notice)}</p>` : ''}
      </div><footer class="action-bar"><div class="footer-actions">${button('mods-refresh', 'Refresh library', !!pending)}${button('mods-steam', 'Open Steam', !!pending)}</div><span class="footer-hint">Installed files do not prove a mod loads.</span></footer></main></div>`;
    app.querySelector('.content').scrollTop = scroll;
    if (focused) {
      const target = document.getElementById(focused);
      if (target && !target.disabled) target.focus({ preventScroll: true });
    }
    app.querySelector('#mods-back').onclick = leave;
    app.querySelector('#mods-refresh').onclick = refresh;
    app.querySelector('#mods-steam').onclick = () => action('Opening Steam', () => invoke('open_app', { which: 'steam' }));
    app.querySelector('#mod-game').onchange = (e) => select(Number(e.target.value) || null);
    if (!g) return;
    app.querySelector('#mods-workshop').onclick = () => { provider = 'workshop'; render(); };
    app.querySelector('#mods-thunderstore').onclick = () => { provider = 'thunderstore'; render(); };
    app.querySelector('#workshop-open')?.addEventListener('click', () => openWorkshop(null));
    app.querySelectorAll('[data-workshop]').forEach((el) => { el.onclick = () => openWorkshop(el.dataset.workshop); });
    app.querySelector('#mods-ack')?.addEventListener('change', (e) => { acknowledged = e.target.checked; render(); });
    app.querySelector('#mods-query')?.addEventListener('input', (e) => { query = e.target.value; });
    app.querySelector('#mods-search')?.addEventListener('submit', (e) => { e.preventDefault(); query = app.querySelector('#mods-query').value; limit = 40; render(); app.querySelector('#mods-query')?.focus(); });
    app.querySelector('#mods-more')?.addEventListener('click', () => { limit += 40; render(); });
    app.querySelector('#mods-retry')?.addEventListener('click', () => select(selected));
    app.querySelector('#mods-remove')?.addEventListener('click', () => remove(null));
    app.querySelectorAll('[data-remove]').forEach((el) => { el.onclick = () => remove(el.dataset.remove); });
    app.querySelectorAll('[data-package]').forEach((el) => { el.onchange = () => versions.set(el.dataset.package, el.value); });
    app.querySelectorAll('[data-install]').forEach((el) => { el.onclick = () => install(app.querySelector(`#version-${el.dataset.install}`).value); });
  }

  function workshop(g) {
    return `<section class="summary"><div class="summary-heading"><span>STEAM WORKSHOP</span><span>STEAM-MANAGED</span></div><div class="route"><div><strong>Subscribe or unsubscribe on Steam’s official page</strong><small>Open this game’s Workshop in your browser, sign in on Steam’s own site if needed, choose a mod and Subscribe. The Steam client handles downloads and updates. To remove one, unsubscribe there; do not delete its files. Some games have no public Workshop.</small></div>${button('workshop-open', 'Open game Workshop', !!pending)}</div></section><p class="step-note">Wait for Steam Downloads, then follow the game’s mod menu or load-order instructions. Unsubscribed content may remain until the game closes. Harbor does not verify your subscriptions or activation.</p><section class="summary"><div class="summary-heading"><span>LOCAL WORKSHOP CONTENT</span><span>${g.workshop_items.length} FOLDERS</span></div>${g.workshop_items.length ? g.workshop_items.map((item) => `<div class="route"><div><strong>Item ${esc(item.published_file_id)}</strong><small>Local files present; not proof of subscription or enabled state.</small></div><button class="secondary" data-workshop="${esc(item.published_file_id)}" ${pending ? 'disabled' : ''}>View in Steam</button></div>`).join('') : '<p class="mods-empty">No local Workshop content found. Subscribe in Steam, wait for its download, then refresh.</p>'}</section>`;
  }

  function thunderstore() {
    const managed = status && status.phase !== 'none';
    const incomplete = status?.phase === 'incomplete';
    const packages = (catalog?.packages || []).filter((p) => `${p.full_name} ${p.description}`.toLowerCase().includes(query.toLowerCase()));
    return `<p class="step-note">${esc(catalog?.support_reason || 'Loading live community mapping and package catalog…')}</p>
      ${catalogError ? `<p class="notice error">Catalog unavailable: ${esc(catalogError)}</p>` : ''}${statusError ? `<p class="notice error">Managed state unavailable: ${esc(statusError)}. Installation and removal are locked until it can be read.</p>` : ''}
      ${catalogError || statusError ? button('mods-retry', 'Retry game data', !!pending) : ''}
      <section class="summary"><div class="summary-heading"><span>HARBOR-MANAGED BUNDLE</span><span>${status ? esc(status.phase.toUpperCase()) : 'UNAVAILABLE'}</span></div><div class="route"><div><strong>${managed ? status.phase === 'incomplete' ? 'Installation needs recovery' : 'Files installed — loading not verified' : status ? 'No managed bundle' : 'Checking saved state'}</strong><small>${esc(status?.message || 'Nothing is assumed installed until saved state is read.')}</small>${managed ? `<ul class="mods-package-list">${status.packages.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}</div></div>
      ${status?.launch_options ? `<div class="mods-guidance"><label class="mods-label" for="mods-launch">Steam → game Properties → Launch Options</label><input id="mods-launch" readonly value="${esc(status.launch_options)}"><p class="step-note">This tells Wine which Windows loader to use. Merge with existing launch options rather than overwriting them. Loader and game compatibility remain game-specific; then use Steam’s Play button.</p></div>` : ''}
      ${managed && !incomplete ? `<div class="mods-guidance"><p class="mods-label">Chosen mods (shared dependencies are kept while needed)</p>${status.roots.map((root) => `<div class="route"><div><strong>${esc(root)}</strong></div><button class="secondary" data-remove="${esc(root)}" ${pending || !acknowledged || statusError ? 'disabled' : ''}>Remove this mod</button></div>`).join('')}</div>` : ''}
      </section>
      <label class="mods-confirm"><input id="mods-ack" type="checkbox" ${acknowledged ? 'checked' : ''} ${pending ? 'disabled' : ''}><span>I closed the game and Steam is not updating it. I understand mods run third-party code and trust the packages I choose.</span></label>
      ${managed ? `${button('mods-remove', status.phase === 'incomplete' ? 'Recover incomplete installation' : 'Remove managed bundle and dependencies', !!pending || !acknowledged || !!statusError)}<p class="step-note">Harbor removes only its recorded files. Changed files are preserved and reported. Add independent mods below; shared dependencies are resolved together. Remove a chosen mod to change its version. Incomplete recovery removes the entire managed set; there is no individual dependency deletion.</p>` : ''}
      ${catalog?.community ? `<form id="mods-search" class="mods-search"><label class="mods-label" for="mods-query">Search ${esc(catalog.community)}</label><div><input id="mods-query" type="search" value="${esc(query)}" placeholder="Name, author or description"><button class="secondary" type="submit">Search</button></div></form><p class="step-note">${packages.length} matching packages. Dependencies resolve automatically at exact versions before changes. Unknown layouts are rejected rather than guessed.</p><section class="summary">${packages.slice(0, limit).map((p, i) => `<article class="mods-package"><strong>${esc(p.full_name)}${p.deprecated ? ' · deprecated' : ''}</strong><p>${esc(p.description)}</p><div class="mods-package-actions"><label class="mods-label" for="version-${i}">Version</label><select id="version-${i}" data-package="${esc(p.full_name)}" ${pending ? 'disabled' : ''}>${p.versions.map((v) => `<option value="${esc(v.full_name)}" ${versions.get(p.full_name) === v.full_name ? 'selected' : ''}>${esc(v.version_number)} · ${v.dependencies.length} dependencies</option>`).join('')}</select><button class="secondary" data-install="${i}" ${pending || !acknowledged || !status || statusError || incomplete || !p.versions.length ? 'disabled' : ''}>Add mod</button></div></article>`).join('') || '<p class="mods-empty">No matching packages.</p>'}</section>${packages.length > limit ? button('mods-more', 'Show more packages') : ''}` : ''}`;
  }

  async function refresh() {
    if (pending) return;
    const token = ++generation;
    pending = 'Reading Steam libraries'; reading = false; notice = ''; render();
    try {
      const result = await invoke('discover_mod_games');
      if (!valid(token)) return;
      games = result.games; warnings = result.warnings;
      if (!games.some((g) => g.app_id === selected)) selected = games[0]?.app_id ?? null;
    } catch (e) { if (valid(token)) { games = null; selected = null; notice = String(e); failed = true; } }
    finally {
      pending = '';
      if (valid(token)) { render(); if (selected) await select(selected); }
      else if (active && isActive()) refresh();
    }
  }
  async function select(id) {
    if (pending) return;
    const token = ++generation;
    selected = id; catalog = null; status = null; catalogError = ''; statusError = ''; acknowledged = false; query = ''; limit = 40; notice = ''; versions = new Map();
    if (!id) { reading = false; render(); return; }
    reading = 2; render();
    await Promise.allSettled([
      invoke('mod_catalog', { appId: id }).then((value) => { if (valid(token)) catalog = value; }, (e) => { if (valid(token)) catalogError = String(e); }).finally(() => { if (valid(token)) { reading--; render(); } }),
      invoke('mod_status', { appId: id }).then((value) => { if (valid(token)) status = value; }, (e) => { if (valid(token)) statusError = String(e); }).finally(() => { if (valid(token)) { reading--; render(); } }),
    ]);
  }
  async function action(label, operation, changesState = false) {
    if (pending) return;
    const token = generation, id = selected;
    pending = label; notice = ''; failed = false; render();
    try { const result = await operation(); if (valid(token)) { if (changesState) status = result; notice = typeof result === 'string' ? result : result?.message || ''; } }
    catch (e) {
      if (valid(token)) { notice = String(e); failed = true; }
      if (changesState) {
        try { const fresh = await invoke('mod_status', { appId: id }); if (valid(token)) status = fresh; }
        catch (stateError) { if (valid(token)) { status = null; statusError = String(stateError); } }
      }
    } finally {
      pending = '';
      if (valid(token)) { acknowledged = false; render(); }
      else if (active && isActive()) refresh();
    }
  }
  function openWorkshop(itemId) { const appId = selected; return action('Opening official Workshop', () => invoke('open_workshop', { appId, itemId })); }
  function install(packageVersion) { if (!acknowledged || !status || status.phase === 'incomplete') return; const appId = selected; return action('Resolving dependencies, downloading and installing the bundle', () => invoke('mod_install', { appId, packageVersion }), true); }
  function remove(packageVersion) { if (!acknowledged || !status || status.phase === 'none' || (status.phase === 'incomplete' && packageVersion !== null)) return; const appId = selected; return action('Checking recorded files and removing unneeded managed files', () => invoke('mod_remove', { appId, packageVersion }), true); }
  return {
    enter() { const entering = !active; active = true; render(); if (entering && !pending) refresh(); },
    exit() { active = false; generation++; },
  };
}
