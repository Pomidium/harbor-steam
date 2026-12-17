import { invoke } from '@tauri-apps/api/core';
import './style.css';
import { createModsRoom } from './mods.js';

const app = document.querySelector('#app');
let current = null;
let busy = false;
let statusUnavailable = false;
let refreshing = false;
let message = '';
let error = false;
let signedInConfirmed = false;
let bridgeplayConfirmed = false;
let detailsOpen = false;
let room = 'setup';
const mods = createModsRoom(app, () => room === 'mods', () => { room = 'setup'; render(); });
const showMods = () => { room = 'mods'; render(); };

const checks = [
  ['supported', 'Mac', 'Apple Silicon, macOS 26 or later'],
  ['rosetta', 'Rosetta 2', 'Required for the game engine'],
  ['steam', 'Mac Steam', 'Your games and DLC stay in Steam'],
  ['bridgeplay', 'Bridgeplay', 'The free compatibility engine'],
  ['patch_detected', 'Steam integration', 'Checked in the preferred local Steam installation; verify health in Bridgeplay'],
];

function stepNumber() {
  if (!current.supported || !current.rosetta || !current.bridgeplay || !current.steam) return 1;
  if (!signedInConfirmed) return 2;
  if (!current.patch_detected || !bridgeplayConfirmed) return 3;
  return 4;
}

function renderPlay() {
  app.innerHTML = `<div class="app-frame">
    <aside class="rail"><div class="identity"><span class="brand-icon">H</span><span class="brand-name">Harbor <small>for Steam</small></span></div><div class="rail-art" aria-hidden="true"><div class="arc a"></div><div class="arc b"></div><div class="arc c"></div><div class="horizon"></div></div><div class="rail-caption">Your games.<br><span>More than one route.</span></div></aside>
    <main class="workspace"><div class="workspace-header"><div class="room-nav"><button id="back-setup" class="quiet" title="Back to setup (Alt+7)">Back to local setup</button><span>PLAY OPTIONS</span></div></div>
      <div class="content"><p class="eyebrow">HARBOR / PLAY OPTIONS</p><h1>Play from your Mac</h1><p class="description">A protected game may reject local Windows compatibility tools. Streaming runs the game and its anti-cheat on a provider's computer or your own Windows PC; your Mac displays the video and sends controls. These routes do not make its Windows kernel driver run on macOS.</p>
        <section class="summary"><div class="summary-heading"><span>CLOUD GAMING</span><span>CHECK EACH GAME</span></div>
          <div class="route"><div><strong>GeForce NOW</strong><small>Open the official browser service, search for your game, and check your region and linked store. THE FINALS has been listed, but current availability and access are not verified here.</small></div><button id="geforce-now" class="secondary">Open GeForce NOW</button></div>
          <div class="route"><div><strong>Xbox Cloud Gaming</strong><small>Explore the official catalog. Game availability, region, account and subscription requirements vary; a Steam license alone may not grant access.</small></div><button id="xbox-cloud" class="secondary">Explore Xbox Cloud</button></div>
        </section>
        <section class="summary route-group"><div class="summary-heading"><span>YOUR WINDOWS PC</span><span>IF AVAILABLE</span></div><div class="route"><div><strong>Steam Remote Play</strong><small>Run the game on a capable Windows PC you own or may use, with Steam signed in there. Open Mac Steam with the same account and look for its streaming option. Title eligibility, host setup and network performance must be checked.</small></div><button id="remote-steam" class="secondary">Open Mac Steam</button></div></section>
        <p class="step-note">No route here guarantees every protected title. Search the live catalog or check the host and publisher's rules before relying on it. Harbor does not sign in, purchase access, install games or validate online play.</p>
        <div id="notice" class="notice error" role="alert" ${message && error ? '' : 'hidden'}></div>
      </div><footer class="action-bar"><button id="back-bottom" class="quiet">Back to setup</button><button id="mods-room" class="secondary" title="Mods (Alt+8)">Mods</button><span class="footer-hint">Local Bridgeplay setup is separate from streaming.</span></footer>
    </main></div>`;
  if (message && error) document.querySelector('#notice').textContent = message;
  const back = () => { room = 'setup'; message = ''; error = false; render(); };
  document.querySelector('#back-setup').addEventListener('click', back);
  document.querySelector('#back-bottom').addEventListener('click', back);
  document.querySelector('#mods-room').addEventListener('click', showMods);
  document.querySelector('#geforce-now').addEventListener('click', () => openPlayService('geforce_now'));
  document.querySelector('#xbox-cloud').addEventListener('click', () => openPlayService('xbox_cloud'));
  document.querySelector('#remote-steam').addEventListener('click', () => open('steam'));
}

function render() {
  if (room === 'mods') { mods.enter(); return; }
  mods.exit();
  if (room === 'play') { renderPlay(); return; }
  if (!current || statusUnavailable) {
    app.innerHTML = `<div class="loading"><span class="brand-icon">H</span><p>${statusUnavailable ? 'Setup status is unavailable.' : 'Checking your Mac...'}</p>${statusUnavailable ? '<p id="notice" class="notice error" role="alert"></p><button id="retry" class="secondary">Try again</button>' : ''}<button id="play-options" class="secondary">Play options</button><button id="mods-room" class="secondary" title="Mods (Alt+8)">Mods</button></div>`;
    document.querySelector('#mods-room').addEventListener('click', showMods);
    document.querySelector('#play-options').addEventListener('click', () => { room = 'play'; message = ''; error = false; render(); });
    if (statusUnavailable) {
      document.querySelector('#notice').textContent = message;
      document.querySelector('#retry').addEventListener('click', refresh);
    }
    return;
  }
  const step = stepNumber();
  const stages = [
    !current.supported ? { label: 'PREPARE', title: 'Check your Mac', detail: 'Local play needs an Apple silicon Mac with macOS 26 or later. Check About This Mac in the Apple menu.', action: 'Unavailable', extra: 'Try Play options for streaming instead.' } :
    !current.steam ? { label: 'PREPARE', title: 'Install Steam', detail: 'Open steam.dmg from Downloads. Drag Steam into Applications, then open it once to let it update.', action: 'Download Steam', extra: 'The download comes from Valve. Return here and click Refresh status when Steam is installed.' } :
    { label: 'PREPARE', title: current.bridgeplay ? 'Finish installing Rosetta' : 'Get the engine', detail: 'Install Bridgeplay, the free engine that brings Windows games into your Mac Steam library. Its setup assistant handles Rosetta, graphics, and permissions.', action: current.bridgeplay ? 'Open Bridgeplay' : 'Get Bridgeplay', extra: current.bridgeplay ? 'Approve the Rosetta installation when prompted, then click Refresh status.' : `Verified installer · ${current.version} · After installation, click Refresh status.` },
    { label: 'ACCOUNT', title: 'Sign in to Steam', detail: 'Use the real Mac Steam app for your password and Steam Guard. When your library appears, confirm here to continue.', action: 'Open Steam', extra: 'Harbor never reads your credentials or your account.' },
    { label: 'CONNECT', title: 'Finish in Bridgeplay', detail: 'In Bridgeplay, finish its setup assistant: add Steam integration, set up WineCX, and make it Steam’s default. Only confirm here when the assistant reports completion and its Status page has no repair warning. Steam may need to close first, so save game progress.', action: 'Open Bridgeplay', extra: 'Harbor detects integration in its preferred Steam installation, but cannot independently verify the engine, default tool, running Steam copy, or game health.' },
    { label: 'PLAY', title: 'Back to your games', detail: 'You confirmed Bridgeplay setup and Harbor found local Steam integration. These are next steps, not a guarantee a game is ready: install a Windows game in Mac Steam, select a compatibility tool in its Properties when needed, and press Play.', action: 'Open Steam', extra: 'Game compatibility and DLC must be checked per title.' },
  ];
  const selected = stages[step - 1];
  if (step !== 4) room = 'setup';
  const performance = room === 'performance';
  const power = current.power_mode === 'low' ? 'Low Power Mode is on. macOS may limit sustained performance; review your Mac power settings.'
    : current.power_mode === 'unknown' ? 'Power mode could not be read; check macOS power settings before drawing conclusions.'
    : current.power_mode === 'high' ? 'High Power Mode is on.' : 'Low Power Mode is off.';
  const rows = checks.map(([key, title, subtitle]) => `<div class="check"><span class="check-dot ${current[key] ? 'good' : ''}" aria-hidden="true"></span><div><strong>${title}</strong><small>${subtitle}</small></div><span class="check-state">${current[key] ? 'Found' : 'Needed'}</span></div>`).join('');
  app.innerHTML = `<div class="app-frame">
    <aside class="rail"><div class="identity"><span class="brand-icon">H</span><span class="brand-name">Harbor <small>for Steam</small></span></div><div class="rail-art" aria-hidden="true"><div class="arc a"></div><div class="arc b"></div><div class="arc c"></div><div class="horizon"></div></div><div class="rail-caption">Your Windows library.<br><span>In Mac Steam.</span></div></aside>
    <main class="workspace"><div class="workspace-header"><div class="progress" aria-label="Step ${step} of 4: ${selected.label}">${stages.map((stage, index) => `<div class="progress-item ${index < step ? 'passed' : ''} ${index === step - 1 ? 'current' : ''}"><span class="track"></span><span>${stage.label}</span></div>`).join('')}</div></div>
      <div class="content">${performance ? `<p class="eyebrow">HARBOR / PERFORMANCE</p><h1>Play smoothly</h1><p class="description">There is no single faster setting for every Windows game. Start with the effective setup, then change one game setting only when the symptom points to it.</p>
        <section class="summary"><div class="summary-heading"><span>STARTING POINT</span><span>FOR ALL GAMES</span></div>
          <div class="check"><span class="check-dot ${current.power_mode === 'low' || current.power_mode === 'unknown' ? '' : 'good'}" aria-hidden="true"></span><div><strong>Mac power</strong><small>${power}</small></div></div>
          <div class="check"><span class="check-dot neutral" aria-hidden="true"></span><div><strong>Graphics translator</strong><small>Leave Bridgeplay on Automatic first. Its chosen backend appears in each game's launch log.</small></div></div>
          <div class="check"><span class="check-dot neutral" aria-hidden="true"></span><div><strong>Resolution</strong><small>Leave High Resolution off initially. It increases the number of pixels drawn.</small></div></div>
        </section><p class="step-note">A first launch prepares the game and its graphics; a slow first launch does not establish slow play. For persistent lag, open the game's Steam Properties > Bridgeplay tab and turn on Metal HUD to see its frame rate; compare that with the game's own FPS limit. Upscaling, graphics backend and V-Sync are per-game decisions; none is a universal boost.</p>` : `<p class="eyebrow">HARBOR SETUP / ${String(step).padStart(2, '0')}</p><h1>${selected.title}</h1><p class="description">${selected.detail}</p>
        <section class="summary"><div class="summary-heading"><span>YOUR SETUP</span><span>${checks.filter(([key]) => current[key]).length} OF ${checks.length} DETECTED</span></div>${rows}</section>
        ${current.steam_running && step === 3 ? '<p class="context-note">Steam is open. Bridgeplay may ask you to close it before applying changes.</p>' : ''}
        <p class="step-note">${selected.extra}</p>
        ${step === 3 && current.patch_detected ? `<button id="confirm-setup" class="secondary" ${busy ? 'disabled' : ''} title="Confirm Bridgeplay setup (Alt+6)">Bridgeplay setup complete</button>` : ''}
        <details id="details" ${detailsOpen ? 'open' : ''}><summary>Compatibility notes and details</summary><div class="details-body"><p>Bridgeplay owns engine installation, patch checks, and repair. Harbor only detects the installed app and integration in its preferred local Steam installation, not necessarily the running copy; it cannot prove that Steam is signed in or that a game will run.</p><p>Some anti-cheat systems and launchers prevent games from working. Steam updates may remove unofficial integration. Use Bridgeplay's Status page to check or repair it.</p><p>Harbor is independent of Bridgeplay, Valve, Apple, Wine, and CrossOver. It never collects Steam credentials.</p></div></details>`}
        <div id="notice" class="notice ${error ? 'error' : ''}" role="status" ${message ? '' : 'hidden'}></div>
      </div>
      <footer class="action-bar"><div class="footer-actions"><button id="refresh" class="quiet" ${busy ? 'disabled' : ''} title="Refresh (Alt+1)">Refresh status</button><button id="play-options" class="secondary" title="Play options (Alt+7)">Play options</button><button id="mods-room" class="secondary" title="Mods (Alt+8)">Mods</button></div><div class="footer-actions">${step === 2 ? `<button id="confirm-login" class="secondary" ${busy ? 'disabled' : ''}>My library is visible</button>` : step === 3 ? `<button id="check-again" class="secondary" ${busy ? 'disabled' : ''}>Check again</button>` : step === 4 ? `<button id="switch-room" class="secondary" ${busy ? 'disabled' : ''}>${performance ? 'Back to setup' : 'Performance'}</button><button id="repair" class="secondary" ${busy || statusUnavailable ? 'disabled' : ''}>Engine settings</button>` : ''}<button id="continue" class="primary" ${busy || statusUnavailable || !current.supported ? 'disabled' : ''}>${busy ? 'Downloading...' : performance ? 'Open Steam' : selected.action}</button></div></footer>
    </main>
  </div>`;
  if (message) document.querySelector('#notice').textContent = message;
  const details = document.querySelector('#details');
  details?.addEventListener('toggle', () => { detailsOpen = details.open; });
  document.querySelector('#refresh').addEventListener('click', refresh);
  document.querySelector('#mods-room').addEventListener('click', showMods);
  document.querySelector('#play-options').addEventListener('click', () => { room = 'play'; message = ''; error = false; render(); });
  document.querySelector('#continue').addEventListener('click', () => {
    if (step === 1 && !current.steam) return openPlayService('steam_installer');
    if (step === 1) return current.bridgeplay ? open('bridgeplay') : install();
    return open(step === 3 ? 'bridgeplay' : 'steam');
  });
  if (step === 2) document.querySelector('#confirm-login').addEventListener('click', () => {
    signedInConfirmed = true;
    message = ''; error = false; render();
  });
  if (step === 3) {
    document.querySelector('#check-again').addEventListener('click', refresh);
    document.querySelector('#confirm-setup')?.addEventListener('click', () => {
      if (refreshing || busy) return;
      bridgeplayConfirmed = true;
      message = ''; error = false; render();
    });
  }
  if (step === 4) {
    document.querySelector('#repair').addEventListener('click', () => open('bridgeplay'));
    document.querySelector('#switch-room').addEventListener('click', () => { room = performance ? 'setup' : 'performance'; render(); });
  }
}

function adoptStatus(status) {
  current = status;
  statusUnavailable = false;
  if (!status.supported || !status.rosetta || !status.steam || !status.bridgeplay || !status.patch_detected) {
    bridgeplayConfirmed = false;
  }
}

async function refresh() {
  if (refreshing || busy) return;
  refreshing = true;
  try { adoptStatus(await invoke('status')); message = ''; error = false; }
  catch (e) { statusUnavailable = true; bridgeplayConfirmed = false; message = `Could not read setup status: ${e}`; error = true; }
  refreshing = false;
  render();
}
async function install() {
  if (busy || refreshing) return;
  busy = true; message = 'Downloading the verified Bridgeplay installer.'; error = false; render();
  try { message = await invoke('get_installer'); error = false; }
  catch (e) { message = String(e); error = true; }
  try { adoptStatus(await invoke('status')); }
  catch (e) { statusUnavailable = true; bridgeplayConfirmed = false; message = `Installer result could not be checked against setup status: ${e}`; error = true; }
  busy = false;
  render();
}
async function open(which) {
  try { await invoke('open_app', { which }); }
  catch (e) { message = String(e); error = true; render(); }
}
async function openPlayService(which) {
  try { await invoke('open_play_service', { which }); }
  catch (e) { message = String(e); error = true; render(); }
}
document.addEventListener('keydown', (event) => {
  if (!event.altKey || event.metaKey || event.ctrlKey || event.repeat) return;
  if (event.key === '8') { event.preventDefault(); room = room === 'mods' ? 'setup' : 'mods'; render(); return; }
  if (event.key === '7') { event.preventDefault(); room = room === 'play' ? 'setup' : 'play'; message = ''; error = false; render(); return; }
  if (room === 'play' || room === 'mods') return;
  if (event.key === '1') { event.preventDefault(); refresh(); }
  if (busy || statusUnavailable) return;
  if (event.key === '2' && current?.steam) { event.preventDefault(); open('steam'); }
  if (event.key === '3' && current?.bridgeplay) { event.preventDefault(); open('bridgeplay'); }
  if (event.key === '4' && current) { event.preventDefault(); detailsOpen = !detailsOpen; render(); }
  if (event.key === '5' && current && stepNumber() === 4) { event.preventDefault(); room = room === 'performance' ? 'setup' : 'performance'; render(); }
  if (event.key === '6' && current?.patch_detected && stepNumber() === 3) { event.preventDefault(); document.querySelector('#confirm-setup')?.click(); }
});
refresh();
