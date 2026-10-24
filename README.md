# Harbor for Steam

Harbor is an independent, free Tauri setup companion for playing Windows games in the native Mac Steam client. It checks the Mac, downloads a pinned and SHA-256-verified [Bridgeplay](https://github.com/raymondchins/Bridgeplay) installer, and opens its guided setup. After Bridgeplay patches Steam and installs its free Wine-based engine, Steam itself handles game purchases, installation, updates, DLC, and Play. Harbor does not patch Steam or run games itself.

## Get started

Requires Apple Silicon and macOS 26 or newer. Build the Mac application with `npm install && npm run tauri build`. Open `src-tauri/target/release/bundle/macos/Harbor for Steam.app` and follow Harbor's single-step onboarding: get the free engine, open the real Steam app and sign in there, finish Bridgeplay's Steam integration, then return to your library. Harbor never asks for or stores your Steam password or Steam Guard code. Confirm that your library is visible in Steam, then return to Harbor and choose **Refresh status** after Bridgeplay setup. If Steam updates break integration, open Bridgeplay from Harbor for repair. A previously remembered account is not evidence of a live sign-in; the onboarding confirmation lasts only until Harbor closes.

The installer comes from Bridgeplay release `v0.7.51`, asset `Bridgeplay-Setup.zip`, SHA-256 `69edc45dc182a7ad31952b70e90954031eb0a24dfc88c5c267b8e5aff89dcfe2`. Updating the pin requires reviewing the release and changing the URL, version, checksum, and cache folder together in `src-tauri/src/main.rs`. The checksum detects a mismatch with the pinned release; it does not establish the identity of the upstream maintainer. Bridgeplay performs its own installation and download verification. It is GPL-3.0; no Bridgeplay code or binaries are bundled in Harbor. Harbor source is MIT-licensed.

After setup, Harbor's **Performance** room (Alt+5) offers a game-general starting point: it reads the current macOS power mode, recommends Bridgeplay's automatic graphics selection and its lighter default resolution, and distinguishes first-launch preparation from sustained frame-rate limits. It does not change Bridgeplay settings, measure game FPS, or promise a universal performance boost; per-game backend choice, graphics options, and frame caps still require evidence from the game and its Bridgeplay log.

Harbor's local checks report whether the Bridgeplay app exists and whether Steam's Info.plist names the expected inserted library and that file exists. This is a *patch-detected* indicator, not a version or runner-health check, proof of current Steam authentication, or a guarantee that Steam loaded the patch. Bridgeplay provides authoritative health and repair. This project is not affiliated with Valve, CodeWeavers, Apple, or Bridgeplay. CrossOver is not included. Some games, especially those requiring kernel anti-cheat, will not run; Steam updates may break the integration. Harbor does not claim that all Windows games work.

## Development

`npm run tauri dev` starts the Tauri development environment. `npm run build` builds only web assets. Native build requires Rust and Xcode Command Line Tools. The frontend lives in `ui/`; the thin native host in `src-tauri/src/main.rs`. No analytics, accounts, or remote fonts are used by Harbor; downloading the installer contacts GitHub.

## Credits

[NotProton](https://github.com/NotProtonNot/NotProton) demonstrated native Mac Steam Play integration; [Bridgeplay](https://github.com/raymondchins/Bridgeplay), a GPL-3.0 fork of NotProton, provides the free compatibility engine and installer used here. [Wine](https://www.winehq.org/) translates Windows APIs. Harbor supplies a separate setup and readiness UI without copying those projects' source.
