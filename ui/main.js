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
let installerOpened = false;
let bridgeplayConfirmed = false;
let detailsOpen = false;
let room = 'setup';
const mods = createModsRoom(app, () => room === 'mods', () => { room = 'setup'; render(); });
const showMods = () => { room = 'mods'; render(); };

const checks = [
  ['supported', 'Your Mac', 'Apple silicon · macOS 26 or later'],
  ['bridgeplay', 'Bridgeplay', 'Guides installation and connects Steam'],
  ['steam', 'Steam', 'Your games and account'],
  ['rosetta', 'Rosetta', 'Apple’s translation software'],
  ['patch_detected', 'Steam connection', 'Local integration files'],
];

function stepNumber() {
  if (!current.supported || (!current.bridgeplay && !installerOpened)) return 1;
  if (!checks.every(([key]) => current[key])) return 2;
  return bridgeplayConfirmed ? 4 : 3;
}

function setupStage(step) {
  if (!current.supported) return ['Check your Mac', 'You need an Apple silicon Mac running macOS 26 or later. Check the Apple menu → About This Mac.', 'Streaming is another way to play.', 'See play options'];
  if (busy) return ['Getting Bridgeplay…', 'Harbor is downloading and checking the installer before opening it.', 'Keep Harbor open. The next window will be Bridgeplay Installer.', 'Please wait…'];
  if (step === 1) return ['Welcome to Harbor', 'Play compatible Windows games in Steam. One installer gets Bridgeplay and any missing pieces, including Steam.', 'Allow about 570 MB plus games. You’ll need a Mac administrator and a Steam account. Bridgeplay modifies Steam to add support for Windows games.', error ? 'Try again' : 'Set up my Mac'];
  if (step === 2 && !current.bridgeplay) return ['Continue in the installer', 'Switch to Bridgeplay Installer and follow its prompts. Leave Harbor open. We’ll check your Mac automatically.', 'Can’t see the installer? Look in the Dock or reopen it below. If macOS cannot verify the developer, see the download page before continuing.', 'Reopen installer'];
  if (step === 2) return ['Finish in Bridgeplay', !current.rosetta ? 'Follow the setup assistant. Choose Install when Apple asks about Rosetta. Sign in only in Steam when asked.' : !current.steam ? 'Let the assistant install Steam. Sign in inside Steam, then return to Bridgeplay. If Steam is missing, use Download Steam below.' : 'Follow the assistant to connect Steam. Sign in only in Steam. Save your game first if asked to quit Steam.', 'Already finished? In Bridgeplay, open Status → Refresh and follow any repair prompts. Harbor rechecks automatically.', 'Open Bridgeplay'];
  if (step === 3) return ['One last check', 'Harbor found the Steam connection. In Bridgeplay, wait for setup to finish, including the WineCX engine. Open Status and check for repair warnings.', 'Confirm only when setup is complete and Status shows no repair warning. Harbor can’t check those for you.', 'Setup finished, no warnings'];
  return ['Try your first game', 'Open Steam, sign in if asked, and choose a compatible Windows game in Library. Click Install, then Play. The first launch can take a few minutes.', 'If Play is unavailable, open Engine settings and check Bridgeplay’s Status. Not every game is compatible.', 'Open Steam'];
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
  const stages = ['START', 'INSTALL', 'CHECK', 'PLAY'];
  const [title, detail, extra, action] = setupStage(step);
  if (step !== 4) room = 'setup';
  const performance = room === 'performance';
  const power = current.power_mode === 'low' ? 'Low Power Mode is on. macOS may limit sustained performance; review your Mac power settings.'
    : current.power_mode === 'unknown' ? 'Power mode could not be read; check macOS power settings before drawing conclusions.'
    : current.power_mode === 'high' ? 'High Power Mode is on.' : 'Low Power Mode is off.';
  const rows = checks.map(([key, title, subtitle]) => `<div class="check"><span class="check-dot ${current[key] ? 'good' : ''}" aria-hidden="true"></span><div><strong>${title}</strong><small>${subtitle}</small></div><span class="check-state">${current[key] ? 'Found' : current.supported ? 'Pending' : '—'}</span></div>`).join('');
  app.innerHTML = `<div class="app-frame">
    <aside class="rail"><div class="identity"><span class="brand-icon">H</span><span class="brand-name">Harbor <small>for Steam</small></span></div><div class="rail-art" aria-hidden="true"><div class="arc a"></div><div class="arc b"></div><div class="arc c"></div><div class="horizon"></div></div><div class="rail-caption">Your Windows library.<br><span>In Mac Steam.</span></div></aside>
    <main class="workspace"><div class="workspace-header"><div class="progress" aria-label="Step ${step} of 4: ${stages[step - 1]}">${stages.map((stage, index) => `<div class="progress-item ${index < step ? 'passed' : ''} ${index === step - 1 ? 'current' : ''}"><span class="track"></span><span>${stage}</span></div>`).join('')}</div></div>
      <div class="content">${performance ? `<p class="eyebrow">HARBOR / PERFORMANCE</p><h1>Play smoothly</h1><p class="description">There is no single faster setting for every Windows game. Start with the effective setup, then change one game setting only when the symptom points to it.</p>
        <section class="summary"><div class="summary-heading"><span>STARTING POINT</span><span>FOR ALL GAMES</span></div>
          <div class="check"><span class="check-dot ${current.power_mode === 'low' || current.power_mode === 'unknown' ? '' : 'good'}" aria-hidden="true"></span><div><strong>Mac power</strong><small>${power}</small></div></div>
          <div class="check"><span class="check-dot neutral" aria-hidden="true"></span><div><strong>Graphics translator</strong><small>Leave Bridgeplay on Automatic first. Its chosen backend appears in each game's launch log.</small></div></div>
          <div class="check"><span class="check-dot neutral" aria-hidden="true"></span><div><strong>Resolution</strong><small>Leave High Resolution off initially. It increases the number of pixels drawn.</small></div></div>
        </section><p class="step-note">A first launch prepares the game and its graphics; a slow first launch does not establish slow play. For persistent lag, open the game's Steam Properties > Bridgeplay tab and turn on Metal HUD to see its frame rate; compare that with the game's own FPS limit. Upscaling, graphics backend and V-Sync are per-game decisions; none is a universal boost.</p>` : `<p class="eyebrow">HARBOR SETUP / ${String(step).padStart(2, '0')}</p><h1>${title}</h1><p class="description">${detail}</p>
        <div aria-live="polite" id="notice" class="notice ${error ? 'error' : ''}" role="status" ${message ? '' : 'hidden'}></div>
        <p class="setup-hint">${extra}</p>
        <section class="summary"><div class="summary-heading"><span>YOUR MAC</span><span>${checks.filter(([key]) => current[key]).length} OF ${checks.length} DETECTED</span></div>${rows}</section>
        <details id="details" ${detailsOpen ? 'open' : ''}><summary>Compatibility notes and details</summary><div class="details-body"><p>Bridgeplay owns engine installation, patch checks, and repair. Harbor only detects the installed app and integration in its preferred local Steam installation, not necessarily the running copy; it cannot prove that Steam is signed in or that a game will run.</p><p>Some anti-cheat systems and launchers prevent games from working. Steam updates may remove unofficial integration. Use Bridgeplay's Status page to check or repair it.</p><p>Harbor is independent of Bridgeplay, Valve, Apple, Wine, and CrossOver. It never collects Steam credentials.</p></div></details>`}
      </div>
      <footer class="action-bar"><div class="footer-actions"><button id="play-options" class="quiet">Play options</button><button id="mods-room" class="quiet">Mods</button></div><div class="footer-actions">
        ${step === 2 && current.bridgeplay && !current.steam ? '<button id="steam-download" class="secondary">Download Steam</button>' : ''}
        ${step === 4 ? '<button id="switch-room" class="secondary">' + (performance ? 'Back to setup' : 'Performance') + '</button>' : ''}
        ${step >= 3 ? '<button id="repair" class="secondary">' + (step === 3 ? 'Open Bridgeplay' : 'Engine settings') + '</button>' : ''}
        <button id="continue" class="primary" ${busy ? 'disabled' : ''}>${action}</button></div></footer>
    </main>
  </div>`;
  if (message && !performance) document.querySelector('#notice').textContent = message;
  const details = document.querySelector('#details');
  details?.addEventListener('toggle', () => { detailsOpen = details.open; });
  document.querySelector('#mods-room').addEventListener('click', showMods);
  const showPlay = () => { room = 'play'; message = ''; error = false; render(); };
  document.querySelector('#play-options').addEventListener('click', showPlay);
  document.querySelector('#steam-download')?.addEventListener('click', () => openPlayService('steam_installer'));
  document.querySelector('#repair')?.addEventListener('click', () => open('bridgeplay'));
  document.querySelector('#switch-room')?.addEventListener('click', () => { room = performance ? 'setup' : 'performance'; render(); });
  document.querySelector('#continue').addEventListener('click', () => {
    if (!current.supported) return showPlay();
    if (!current.bridgeplay) return install();
    if (step === 2) return open('bridgeplay');
    if (step === 3) { bridgeplayConfirmed = true; message = ''; error = false; render(); return; }
    return open('steam');
  });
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
  try {
    const next = await invoke('status');
    if (busy || (!statusUnavailable && JSON.stringify(current) === JSON.stringify(next))) return;
    if (statusUnavailable || checks.some(([key]) => current?.[key] !== next[key])) { message = ''; error = false; }
    adoptStatus(next);
  } catch (e) {
    statusUnavailable = true; bridgeplayConfirmed = false;
    message = 'Could not check your Mac. Try again or reopen Harbor. ' + e; error = true;
  } finally { refreshing = false; }
  render();
}
async function install() {
  if (busy) return;
  busy = true; message = ''; error = false; render();
  try { await invoke('get_installer'); installerOpened = true; }
  catch (e) {
    error = true;
    message = String(e).includes('hash') ? 'The installer failed its safety check. Nothing opened. Retry once; if it happens again, stop and check the release page.' : 'Could not open the installer. Check your internet connection and free space, then retry. ' + e;
  }
  busy = false; render(); await refresh();
}
window.addEventListener('focus', () => { if (room === 'setup') refresh(); });
setInterval(() => {
  if (room === 'setup' && current?.supported && !statusUnavailable && stepNumber() !== 4 && !document.hidden) refresh();
}, 4000);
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
  if (event.key === '6' && current?.patch_detected && stepNumber() === 3) { event.preventDefault(); document.querySelector('#continue')?.click(); }
});
refresh();
