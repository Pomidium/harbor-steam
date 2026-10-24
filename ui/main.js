import { invoke } from '@tauri-apps/api/core';
import './style.css';

const app = document.querySelector('#app');
let current = null;
let busy = false;
let message = '';
let error = false;

const checks = [
  ['supported', 'Apple Silicon and macOS 26+', 'Required by the free game engine.'],
  ['steam', 'Mac Steam installed', 'Your existing library, purchases, and DLC stay in Steam.'],
  ['rosetta', 'Rosetta 2 available', 'The installer can guide you through adding it.'],
  ['bridgeplay', 'Compatibility engine installed', 'Bridgeplay connects Wine to your Mac Steam app.'],
];

function render() {
  if (!current) {
    app.innerHTML = '<main class="shell"><p class="eyebrow">HARBOR / STEAM</p><h1>Checking your Mac</h1><p>Reading local setup status...</p></main>';
    return;
  }
  const ready = current.supported && current.steam && current.rosetta && current.bridgeplay;
  app.innerHTML = `<div class="shell">
    <header><div class="brand"><span class="mark">H</span><span>HARBOR <small>FOR STEAM</small></span></div><span class="edition">SETUP COMPANION · 01</span></header>
    <nav aria-label="Sections"><a href="#setup">Setup</a><a href="#how">How it works</a><a href="#limits">Before you play</a></nav>
    <main>
      <section class="hero" id="setup"><div class="hero-copy"><p class="eyebrow">YOUR MAC. YOUR STEAM LIBRARY.</p><h1>Windows games,<br><em>one Play button.</em></h1><p class="lead">Set up a free compatibility engine, then install games and manage their DLC in the Mac Steam app you already know.</p><div class="actions"><button id="install" class="primary" ${busy || !current.supported ? 'disabled' : ''}>${busy ? 'Downloading verified installer...' : current.bridgeplay ? 'Open setup or repair' : 'Get set up'}</button><button id="refresh" class="secondary" ${busy ? 'disabled' : ''}>Refresh status</button></div><p class="micro">Free engine by Bridgeplay · pinned ${current.version} · verified SHA-256 download</p></div><div class="hero-art" aria-hidden="true"><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><div class="engine-card"><span>MAC STEAM</span><strong>Library → Play</strong><i></i><span>WINE + METAL</span></div></div></section>
      <div id="notice" class="notice ${error ? 'error' : ''}" role="status" ${message ? '' : 'hidden'}></div>
      <section class="status-section"><div class="section-heading"><div><p class="eyebrow">01 / READINESS</p><h2>${ready ? 'Ready to play' : 'Your setup at a glance'}</h2></div><span class="pill">${ready ? 'ALL CHECKS PASSED' : 'SETUP IN PROGRESS'}</span></div><div class="checks">${checks.map(([key, label, detail]) => `<div class="check"><span class="indicator ${current[key] ? 'ok' : ''}">${current[key] ? 'OK' : '—'}</span><div><strong>${label}</strong><p>${detail}</p></div><span class="state">${current[key] ? 'READY' : 'NEEDED'}</span></div>`).join('')}</div>${current.steam_running ? '<p class="hint">Steam is open. The installer may ask you to close it before patching; save any downloads or games first.</p>' : ''}</section>
      <section class="two-col" id="how"><div><p class="eyebrow">02 / THE PATH</p><h2>Steam stays in charge.</h2><p>Your purchases, downloads, updates and downloadable content remain inside the native Mac Steam client. The separate installer adds Steam Play support, while the free Wine engine translates Windows game calls and Metal handles graphics.</p><button id="steam" class="text-button" ${!current.steam ? 'disabled' : ''}>Open Mac Steam →</button></div><div class="steps"><div><b>01</b><span>Run the verified installer and follow its prompts.</span></div><div><b>02</b><span>Open Steam and turn on compatibility for Windows titles.</span></div><div><b>03</b><span>Choose a game, install it with its DLC, and press Play.</span></div></div></section>
      <section class="limits" id="limits"><p class="eyebrow">03 / KNOW BEFORE YOU PLAY</p><h2>Not every game will work.</h2><div class="limit-grid"><p>Kernel anti-cheat, certain launchers, and unsupported hardware features can prevent games from running. Performance differs by game and Mac.</p><p>Steam updates can break unofficial integration. Keep the setup engine updated; use its repair flow if Steam no longer offers Windows games.</p></div><p class="fine">Harbor is an independent setup companion. Bridgeplay, Steam, Wine, Apple, and CrossOver are separate projects. This app does not bundle CrossOver or Apple's toolkit and does not modify Steam itself.</p><button id="engine" class="secondary" ${!current.bridgeplay ? 'disabled' : ''}>Open engine settings</button></section>
    </main><footer><span>HARBOR FOR STEAM</span><span>LOCAL SETUP · NO ACCOUNT REQUIRED HERE</span></footer>
  </div>`;
  const notice = document.querySelector('#notice');
  if (message) notice.textContent = message;
  document.querySelector('#refresh').addEventListener('click', refresh);
  document.querySelector('#install').addEventListener('click', install);
  document.querySelector('#steam').addEventListener('click', () => open('steam'));
  document.querySelector('#engine').addEventListener('click', () => open('bridgeplay'));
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
  try { current = await invoke('status'); } catch { /* Retain the last known checks. */ }
  render();
}
async function open(which) {
  try { await invoke('open_app', { which }); }
  catch (e) { message = String(e); error = true; render(); }
}
refresh();
