import { invoke } from '@tauri-apps/api/core';
import './style.css';

const app = document.querySelector('#app');
let current = null;
let busy = false;
let message = '';
let error = false;
let openedSteam = false;
let signedInConfirmed = false;

const checks = [
  ['supported', 'Apple Silicon and macOS 26+', 'Required by the free game engine.'],
  ['steam', 'Mac Steam installed', 'Your existing library, purchases, and DLC stay in Steam.'],
  ['rosetta', 'Rosetta 2 available', 'The engine setup can help install it.'],
  ['bridgeplay', 'Bridgeplay app found', 'Open its setup assistant to install the game engine.'],
  ['patch_detected', 'Steam integration detected', 'A local patch was found; Bridgeplay checks its health and version.'],
];

function render() {
  if (!current) {
    app.innerHTML = '<main class="shell"><p class="eyebrow">HARBOR / STEAM</p><h1>Checking your Mac</h1><p>Reading local setup status...</p></main>';
    return;
  }
  const components = current.supported && current.steam && current.rosetta && current.bridgeplay;
  const step = !current.supported || !current.rosetta || !current.bridgeplay || !current.steam ? 1 : !signedInConfirmed ? 2 : !current.patch_detected ? 3 : 4;
  app.innerHTML = `<div class="shell">
    <header><div class="brand"><span class="mark">H</span><span>HARBOR <small>FOR STEAM</small></span></div><span class="edition">GUIDED SETUP · 01</span></header>
    <nav aria-label="Sections"><a href="#setup">Onboarding</a><a href="#health">Setup status</a><a href="#limits">Before you play</a></nav>
    <main>
      <section class="hero" id="setup"><div class="hero-copy"><p class="eyebrow">YOUR MAC. YOUR STEAM LIBRARY.</p><h1>Windows games,<br><em>one Play button.</em></h1><p class="lead">Harbor guides you from installing the free engine through signing in to Steam and returning to your library.</p><div class="actions"><button id="primary" class="primary" ${busy || !current.supported ? 'disabled' : ''}>${busy ? 'Downloading verified installer...' : current.bridgeplay ? 'Open engine setup' : 'Start guided setup'}</button><button id="refresh" class="secondary" ${busy ? 'disabled' : ''}>Refresh status</button></div><p class="micro">Free engine by Bridgeplay · pinned installer ${current.version} · verified SHA-256 download</p></div><div class="hero-art" aria-hidden="true"><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><div class="engine-card"><span>MAC STEAM</span><strong>Library → Play</strong><i></i><span>WINE + METAL</span></div></div></section>
      <div id="notice" class="notice ${error ? 'error' : ''}" role="status" ${message ? '' : 'hidden'}></div>
      <section class="onboarding" aria-label="Guided onboarding"><div class="section-heading"><div><p class="eyebrow">01 / ONBOARDING</p><h2>One step at a time.</h2></div><span class="pill">STEP ${step} OF 4</span></div>
        <div class="onboarding-grid"><div class="step-track" aria-label="Setup progress"><span class="${step === 1 ? 'selected' : ''}">1 Engine</span><span class="${step === 2 ? 'selected' : ''}">2 Steam sign-in</span><span class="${step === 3 ? 'selected' : ''}">3 Connect</span><span class="${step === 4 ? 'selected' : ''}">4 Play</span></div>
          <article class="onboard-card ${step === 1 ? 'active' : 'complete'}"><span class="number">01 / ENGINE</span><h3>Get the free engine</h3><p>Harbor verifies and opens the Bridgeplay installer. Its setup assistant handles Rosetta, graphics, Steam installation, and macOS permissions.</p><button id="engine-install" class="secondary" ${busy || !current.supported ? 'disabled' : ''}>${current.bridgeplay ? 'Open Bridgeplay' : 'Download and open installer'}</button><small>${current.bridgeplay ? 'App found; setup may still need finishing.' : 'No CrossOver purchase required.'}</small></article>
          <article class="onboard-card ${step === 2 ? 'active' : ''}"><span class="number">02 / ACCOUNT</span><h3>Sign in to Mac Steam</h3><p>Harbor opens the genuine Steam app. Enter your password and Steam Guard code there, never in Harbor. Come back when your library appears.</p><div class="card-actions"><button id="steam-login" class="secondary" ${!current.steam ? 'disabled' : ''}>${current.steam_running ? 'Show Steam' : 'Open Steam to sign in'}</button><button id="confirm-login" class="text-button" ${!current.steam || !openedSteam ? 'disabled' : ''}>${signedInConfirmed ? 'Sign-in confirmed' : 'My library is visible'}</button></div><small>${!current.steam ? 'Steam is missing. Start engine setup first; it can install Steam.' : signedInConfirmed ? 'Your confirmation applies to this onboarding session only.' : 'Harbor never reads your account or credentials.'}</small></article>
          <article class="onboard-card ${step === 3 ? 'active' : ''}"><span class="number">03 / CONNECT</span><h3>Finish Steam integration</h3><p>Complete the Bridgeplay setup assistant. It may ask to close Steam before applying the compatibility tool; let any game or download finish first.</p><div class="card-actions"><button id="finish-engine" class="secondary" ${!current.bridgeplay ? 'disabled' : ''}>Open engine setup</button><button id="check-patch" class="text-button">Check again</button></div><small>${current.patch_detected ? 'Patch detected locally; version and runner health require Bridgeplay review.' : 'Integration not detected yet.'}</small></article>
          <article class="onboard-card ${step === 4 ? 'active' : ''}"><span class="number">04 / PLAY</span><h3>Return to your library</h3><p>Install a Windows game in Mac Steam. Steam manages updates and DLC. For a title with both Mac and Windows builds, choose a compatibility tool in its Properties to get the Windows build.</p><button id="open-library" class="secondary" ${!current.steam ? 'disabled' : ''}>Open Steam library</button><small>These checks cannot guarantee that a particular game will run.</small></article>
        </div>
      </section>
      <section class="status-section" id="health"><div class="section-heading"><div><p class="eyebrow">02 / LOCAL STATUS</p><h2>${components ? 'Core components detected' : 'Your setup at a glance'}</h2></div><span class="pill">${current.patch_detected ? 'PATCH DETECTED' : 'REVIEW SETUP'}</span></div><div class="checks">${checks.map(([key, label, detail]) => `<div class="check"><span class="indicator ${current[key] ? 'ok' : ''}">${current[key] ? 'OK' : '—'}</span><div><strong>${label}</strong><p>${detail}</p></div><span class="state">${current[key] ? 'FOUND' : 'NEEDED'}</span></div>`).join('')}</div>${current.steam_running ? '<p class="hint">Steam is open. Engine setup may ask you to close it; save any game progress first.</p>' : ''}<p class="fine">A remembered Steam account is not proof of a current sign-in. Harbor relies on your confirmation above, and Bridgeplay is the authority for engine and patch health.</p></section>
      <section class="limits" id="limits"><p class="eyebrow">03 / KNOW BEFORE YOU PLAY</p><h2>Not every game will work.</h2><div class="limit-grid"><p>Kernel anti-cheat, certain launchers, and unsupported hardware features can prevent games from running. Performance differs by game and Mac.</p><p>Steam updates can break unofficial integration. Use Bridgeplay’s repair flow if Steam no longer offers Windows games.</p></div><p class="fine">Harbor is an independent setup companion. Bridgeplay, Steam, Wine, Apple, and CrossOver are separate projects. Harbor does not bundle CrossOver or Apple's toolkit and does not modify Steam itself.</p></section>
    </main><footer><span>HARBOR FOR STEAM</span><span>SIGN IN ONLY IN THE REAL STEAM APP</span></footer>
  </div>`;
  const notice = document.querySelector('#notice');
  if (message) notice.textContent = message;
  document.querySelector('#refresh').addEventListener('click', refresh);
  document.querySelector('#check-patch').addEventListener('click', refresh);
  for (const id of ['primary', 'engine-install', 'finish-engine']) {
    document.querySelector(`#${id}`).addEventListener('click', () => current.bridgeplay ? open('bridgeplay') : install());
  }
  document.querySelector('#steam-login').addEventListener('click', async () => {
    if (await open('steam')) { openedSteam = true; render(); }
  });
  document.querySelector('#confirm-login').addEventListener('click', () => {
    signedInConfirmed = !signedInConfirmed;
    message = signedInConfirmed ? 'Sign-in confirmed by you. Continue in Bridgeplay to finish Steam integration.' : 'Sign-in confirmation cleared.';
    error = false;
    render();
  });
  document.querySelector('#open-library').addEventListener('click', () => open('steam'));
}
async function refresh() {
  try { current = await invoke('status'); message = ''; error = false; }
  catch (e) { message = `Could not read setup status: ${e}`; error = true; }
  render();
}
async function install() {
  busy = true; message = 'Fetching a pinned installer from the Bridgeplay GitHub release. This may take a moment.'; error = false; render();
  try { message = await invoke('get_installer'); error = false; }
  catch (e) { message = String(e); error = true; }
  busy = false;
  try { current = await invoke('status'); } catch { /* Retain last known checks, never imply success. */ }
  render();
}
async function open(which) {
  try { await invoke('open_app', { which }); return true; }
  catch (e) { message = String(e); error = true; render(); return false; }
}
document.addEventListener('keydown', (event) => {
  if (!event.altKey || event.metaKey || event.ctrlKey || event.repeat) return;
  if (event.key === '1') { event.preventDefault(); refresh(); }
  if (event.key === '2' && current?.steam) { event.preventDefault(); open('steam').then(ok => { if (ok) { openedSteam = true; render(); } }); }
  if (event.key === '3' && current?.bridgeplay) { event.preventDefault(); open('bridgeplay'); }
});
refresh();
