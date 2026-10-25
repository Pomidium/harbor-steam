import { invoke } from '@tauri-apps/api/core';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Presentation and handoff only; native commands recheck legacy ownership state.
export function createModsRoom(app, isActive, leave) {
  let games = null, warnings = [], selected = null, status = null;
  let statusError = '', notice = '', failed = false, pending = '';
  let provider = 'thunderstore', acknowledged = false;
  let snapshot = null, managerError = '', managerCode = '', confirmRemoval = null;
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
      <div class="content"><p class="eyebrow">HARBOR / MODS</p><h1>Your games, your mods</h1><p class="description">Choose an installed Steam game. Steam owns Workshop subscriptions. Switch Thunderstore mods on or off here. Add mods from the real catalog, then play.</p>
      <label class="mods-label" for="mod-game">Installed game</label><select id="mod-game" ${pending || reading || !games?.length ? 'disabled' : ''}><option value="">${games === null ? 'Library not loaded' : games.length ? 'Choose a game' : 'No installed games found'}</option>${(games || []).map((item) => `<option value="${item.app_id}" ${item.app_id === selected ? 'selected' : ''}>${esc(item.name)} (${item.app_id})</option>`).join('')}</select>
      ${warnings.length ? `<details><summary>Library warnings (${warnings.length})</summary><div class="details-body">${warnings.map((w) => `<p>${esc(w)}</p>`).join('')}</div></details>` : ''}
      ${g ? `<div class="mods-tabs" role="group" aria-label="Mod provider">${button('mods-workshop', 'Steam Workshop', false, provider === 'workshop' ? 'primary' : 'secondary')}${button('mods-thunderstore', 'Thunderstore', false, provider === 'thunderstore' ? 'primary' : 'secondary')}</div>${provider === 'workshop' ? workshop(g) : thunderstore()}` : '<p class="step-note">Install a game in Steam, then refresh this library. External Steam libraries are discovered from Steam’s own records.</p>'}
      ${reading ? '<p class="step-note" role="status">Reading your installed mods… Workshop remains available.</p>' : ''}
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
    app.querySelector('#mods-manager')?.addEventListener('click', () => { const appId = selected; return action('Opening advanced manager', () => invoke('open_mod_manager', { appId })); });
    app.querySelector('#mods-add')?.addEventListener('click', () => managerAction('browse'));
    app.querySelector('#mods-return')?.addEventListener('click', () => managerAction('return'));
    app.querySelector('#mods-list')?.addEventListener('click', () => select(selected));
    app.querySelector('#mods-play')?.addEventListener('click', () => managerAction('play_modded'));
    app.querySelector('#mods-vanilla')?.addEventListener('click', () => managerAction('play_vanilla'));
    app.querySelector('#mods-profile')?.addEventListener('change', (e) => select(selected, e.target.value));
    app.querySelectorAll('[data-toggle]').forEach((el) => { el.onchange = () => managerAction(el.checked ? 'enable' : 'disable', Number(el.dataset.toggle)); });
    app.querySelectorAll('[data-delete]').forEach((el) => { el.onclick = () => { confirmRemoval = Number(el.dataset.delete); render(); }; });
    app.querySelector('[data-confirm-delete]')?.addEventListener('click', (e) => { const index = Number(e.currentTarget.dataset.confirmDelete); confirmRemoval = null; managerAction('remove', index); });
    app.querySelector('#mods-cancel-delete')?.addEventListener('click', () => { confirmRemoval = null; render(); });
    app.querySelector('#mods-retry')?.addEventListener('click', () => select(selected));
    app.querySelector('#mods-remove')?.addEventListener('click', () => remove(null));
    app.querySelectorAll('[data-remove]').forEach((el) => { el.onclick = () => remove(el.dataset.remove); });
  }

  function workshop(g) {
    return `<section class="summary"><div class="summary-heading"><span>STEAM WORKSHOP</span><span>STEAM-MANAGED</span></div><div class="route"><div><strong>Subscribe or unsubscribe on Steam’s official page</strong><small>Open this game’s Workshop in your browser, sign in on Steam’s own site if needed, choose a mod and Subscribe. The Steam client handles downloads and updates. To remove one, unsubscribe there; do not delete its files. Some games have no public Workshop.</small></div>${button('workshop-open', 'Open game Workshop', !!pending)}</div></section><p class="step-note">Wait for Steam Downloads, then follow the game’s mod menu or load-order instructions. Unsubscribed content may remain until the game closes. Harbor does not verify your subscriptions or activation.</p><section class="summary"><div class="summary-heading"><span>LOCAL WORKSHOP CONTENT</span><span>${g.workshop_items.length} FOLDERS</span></div>${g.workshop_items.length ? g.workshop_items.map((item) => `<div class="route"><div><strong>Item ${esc(item.published_file_id)}</strong><small>Local files present; not proof of subscription or enabled state.</small></div><button class="secondary" data-workshop="${esc(item.published_file_id)}" ${pending ? 'disabled' : ''}>View in Steam</button></div>`).join('') : '<p class="mods-empty">No local Workshop content found. Subscribe in Steam, wait for its download, then refresh.</p>'}</section>`;
  }

  function thunderstore() {
    const managed = status && status.phase !== 'none';
    const incomplete = status?.phase === 'incomplete';
    const blocked = !!pending || !status || !!statusError || managed;
    return `${!managed ? managerPanel(blocked) : ''}
      ${statusError ? `<p class="notice error">Legacy state unavailable: ${esc(statusError)}. Opening the manager and removing files are locked until this can be read.</p>` : ''}
      ${statusError ? button('mods-retry', 'Retry legacy state', !!pending) : ''}
      ${!status && !statusError ? '<p class="step-note">Checking saved legacy state before enabling the manager…</p>' : ''}
      ${managed ? `<section class="summary"><div class="summary-heading"><span>LEGACY HARBOR BUNDLE</span><span>${esc(status.phase.toUpperCase())}</span></div><div class="route"><div><strong>${incomplete ? 'Recover the old installation first' : 'Remove the old Harbor bundle first'}</strong><small>The manager stays locked for this game while Harbor-owned files remain. Cleanup uses the existing ownership records; changed or replaced files are preserved and reported.</small>${incomplete ? `<p class="step-note">${esc(status.message)}</p>` : ''}<ul class="mods-package-list">${status.packages.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div></div>
      ${!incomplete ? `<div class="mods-guidance"><p class="mods-label">Previously chosen mods</p>${status.roots.map((root) => `<div class="route"><div><strong>${esc(root)}</strong></div><button class="secondary" data-remove="${esc(root)}" ${pending || !acknowledged || statusError ? 'disabled' : ''}>Remove this mod</button></div>`).join('')}</div>` : ''}
      </section><label class="mods-confirm"><input id="mods-ack" type="checkbox" ${acknowledged ? 'checked' : ''} ${pending ? 'disabled' : ''}><span>I closed the game and Steam is not updating it. I backed up personal mod configuration before cleanup.</span></label>
      ${button('mods-remove', incomplete ? 'Recover incomplete installation' : 'Remove legacy bundle and dependencies', !!pending || !acknowledged || !!statusError)}
      <p class="step-note">Recovery removes the entire legacy set. Individual removal keeps shared dependencies while needed. Do not delete the hidden Harbor staging folder or ownership journal. Review any old Steam launch options yourself; Harbor does not rewrite them.</p>` : status && !statusError ? '<p class="step-note">No legacy Harbor bundle recorded for this game. This does not check manually installed mods or r2modman profiles; resolve any manual-loader conflicts before using a manager profile.</p>' : ''}`;
  }

  async function refresh() {
    if (pending || reading) return;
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
  async function select(id, profile) {
    if (pending || reading) return;
    const token = ++generation;
    selected = id; status = null; statusError = ''; acknowledged = false; notice = '';
    snapshot = null; managerError = ''; managerCode = ''; confirmRemoval = null;
    if (!id) { reading = false; render(); return; }
    reading = true; render();
    try {
      const value = await invoke('mod_status', { appId: id });
      if (!valid(token)) return;
      status = value; render();
      if (value.phase === 'none') {
        try { const result = await managerRequest(id, 'list', { profile }); if (valid(token)) snapshot = result.snapshot; }
        catch (e) { if (valid(token)) { managerError = e.message || String(e); managerCode = e.code || ''; } }
      }
    } catch (e) { if (valid(token)) statusError = String(e); }
    finally { reading = false; if (valid(token)) render(); else if (active && isActive() && !pending) refresh(); }
  }
  async function action(label, operation, changesState = false, recheckStateOnError = false) {
    if (pending) return;
    const token = generation, id = selected;
    pending = label; notice = ''; failed = false; render();
    try { const result = await operation(); if (valid(token)) { if (changesState) status = result; notice = typeof result === 'string' ? result : result?.message || ''; } }
    catch (e) {
      if (valid(token)) { notice = String(e); failed = true; }
      if (changesState || recheckStateOnError) {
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
  function managerPanel(blocked) {
    const locked = blocked || reading || !snapshot || !!managerError || snapshot.owner === 'manager';
    const mods = snapshot?.mods || [];
    return `<section class="summary"><div class="summary-heading"><span>YOUR MODS</span><span>${snapshot ? `${mods.filter(m => m.enabled).length} ON / ${mods.length} INSTALLED` : 'NOT LOADED'}</span></div>
      <div class="mods-package-actions">${button('mods-add', 'Add mods', locked, 'primary')}${button('mods-list', 'Refresh mods', !!pending || reading)}${button('mods-play', 'Play modded', locked || !mods.length)}${button('mods-vanilla', 'Play without mods', locked)}</div>
      ${managerError ? `<p class="notice error">${esc(managerError)}</p>` : ''}
      ${managerCode === 'manager_visible' || snapshot?.owner === 'manager' ? `<p class="step-note">The full catalog is open. Finish adding mods there, then return to these controls.</p>${button('mods-return', 'Return to Harbor controls', !!pending || reading)}` : ''}
      ${!snapshot && !managerError ? '<p class="mods-empty">Loading your mod list…</p>' : ''}
      ${snapshot && !mods.length ? '<p class="mods-empty">No mods installed. Choose Add mods to get started.</p>' : ''}
      ${mods.map((mod, index) => `<div class="route"><div><strong>${esc(mod.displayName)}</strong><small>${esc(mod.version)}${mod.isLoader ? ' · Required loader' : ''}</small>${mod.missingDependencies.length || mod.disabledDependencies.length ? `<small class="error">Needs: ${esc([...mod.missingDependencies, ...mod.disabledDependencies].join(', '))}</small>` : ''}</div><div class="mods-package-actions"><label class="mods-confirm"><input id="mod-toggle-${index}" type="checkbox" data-toggle="${index}" ${mod.enabled ? 'checked' : ''} ${locked || mod.isLoader ? 'disabled' : ''}><span>${mod.enabled ? 'On' : 'Off'}</span></label><button class="quiet" data-delete="${index}" ${locked ? 'disabled' : ''} aria-label="Remove ${esc(mod.displayName)}">Remove</button>${confirmRemoval === index ? `<button data-confirm-delete="${index}" ${locked ? 'disabled' : ''}>Confirm removal</button><button id="mods-cancel-delete" class="quiet">Cancel</button>` : ''}</div></div>`).join('')}
      </section>${snapshot && snapshot.profiles.length > 1 ? `<details><summary>Profiles</summary><label class="mods-label" for="mods-profile">Mod collection</label><select id="mods-profile" ${locked ? 'disabled' : ''}>${snapshot.profiles.map(p => `<option ${p === snapshot.profile ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></details>` : ''}<p class="step-note">Close the game before changing mods. The real r2modman engine manages these files; required mods are protected from accidental removal.</p><details><summary>Advanced and recovery</summary><p class="step-note">Open the full manager to resolve a dialog or manage advanced settings.</p>${button('mods-manager', 'Open full manager', blocked || reading)}</details>`;
  }
  async function managerRequest(appId, operation, fields = {}) {
    const result = await invoke('manager_request', { appId, operation, ...fields });
    if (!result?.ok) { const error = new Error([result?.error || 'Manager unavailable', ...(result?.affected || [])].join('\n')); error.code = result?.code; throw error; }
    if (!result.snapshot || result.snapshot.appId !== appId || !Array.isArray(result.snapshot.mods)) throw new Error('Manager returned a different or invalid game context. Refresh mods.');
    return result;
  }
  async function managerAction(operation, index) {
    if (pending || reading || !selected || (operation !== 'return' && (!snapshot || managerError))) return;
    const id = selected, token = generation, context = snapshot;
    const mod = index === undefined ? null : context.mods[index];
    if (index !== undefined && !mod) return;
    pending = operation === 'browse' ? 'Opening mod catalog' : operation.startsWith('play_') ? 'Preparing game launch' : 'Updating mod state';
    notice = ''; failed = false; render();
    try {
      const result = await managerRequest(id, operation, { profile: context?.profile, generation: context?.generation, packageName: mod?.name, expectedVersion: mod?.version });
      if (valid(token)) { snapshot = result.snapshot; managerError = ''; managerCode = ''; notice = result.message || ''; }
    } catch (e) {
      if (valid(token)) { notice = e.message || String(e); failed = true; snapshot = null; }
      try { const fresh = await managerRequest(id, 'list', { profile: context?.profile }); if (valid(token)) { snapshot = fresh.snapshot; managerError = ''; managerCode = ''; } }
      catch (refreshError) { if (valid(token)) { managerError = refreshError.message || String(refreshError); managerCode = refreshError.code || ''; } }
    } finally { pending = ''; if (valid(token)) render(); else if (active && isActive()) refresh(); }
  }
  function remove(packageVersion) { if (!acknowledged || !status || statusError || status.phase === 'none' || (status.phase === 'incomplete' && packageVersion !== null)) return; const appId = selected; return action('Checking recorded files and removing unneeded managed files', () => invoke('mod_remove', { appId, packageVersion }), true); }
  return {
    enter() { const entering = !active; active = true; render(); if (entering && !pending) refresh(); },
    exit() { active = false; generation++; },
  };
}
