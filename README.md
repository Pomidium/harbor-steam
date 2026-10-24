# Harbor for Steam

Harbor is an independent, free Tauri setup companion for playing Windows games in the native Mac Steam client. It checks the Mac, downloads a pinned and SHA-256-verified [Bridgeplay](https://github.com/raymondchins/Bridgeplay) installer, and opens its guided setup. After Bridgeplay patches Steam and installs its free Wine-based engine, Steam itself handles game purchases, installation, updates, DLC, and Play. Harbor does not patch Steam or run games itself.

## Get started

Requires Apple Silicon and macOS 26 or newer. Build the Mac application with `npm install && npm run tauri build`. Open `src-tauri/target/release/bundle/macos/Harbor for Steam.app`, select **Get set up**, and complete the Bridgeplay installer prompts. Return to Harbor and choose **Refresh status**, then open Steam. If Steam updates break integration, use **Open setup or repair** or **Open engine settings**.

The installer comes from Bridgeplay release `v0.7.51`, asset `Bridgeplay-Setup.zip`, SHA-256 `69edc45dc182a7ad31952b70e90954031eb0a24dfc88c5c267b8e5aff89dcfe2`. Updating the pin requires reviewing the release and changing the URL, version, checksum, and cache folder together in `src-tauri/src/main.rs`. The checksum detects a mismatch with the pinned release; it does not establish the identity of the upstream maintainer. Bridgeplay performs its own installation and download verification. It is GPL-3.0; no Bridgeplay code or binaries are bundled in Harbor. Harbor source is MIT-licensed.

Harbor's readiness checks report whether the Bridgeplay app exists, not whether Steam's patch is healthy. The Bridgeplay app provides more detailed status and repair. This project is not affiliated with Valve, CodeWeavers, Apple, or Bridgeplay. CrossOver is not included. Some games, especially those requiring kernel anti-cheat, will not run; Steam updates may break the integration. Harbor does not claim that all Windows games work.

## Development

`npm run tauri dev` starts the Tauri development environment. `npm run build` builds only web assets. Native build requires Rust and Xcode Command Line Tools. The frontend lives in `ui/`; the thin native host in `src-tauri/src/main.rs`. No analytics, accounts, or remote fonts are used by Harbor; downloading the installer contacts GitHub.

## Credits

[NotProton](https://github.com/NotProtonNot/NotProton) demonstrated native Mac Steam Play integration; [Bridgeplay](https://github.com/raymondchins/Bridgeplay), a GPL-3.0 fork of NotProton, provides the free compatibility engine and installer used here. [Wine](https://www.winehq.org/) translates Windows APIs. Harbor supplies a separate setup and readiness UI without copying those projects' source.
