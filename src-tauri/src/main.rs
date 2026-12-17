mod manager;
mod mod_layout;
mod mods;
mod steam_library;
mod thunderstore;
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::Manager;

const VERSION: &str = "v0.7.51";
const SHA256: &str = "69edc45dc182a7ad31952b70e90954031eb0a24dfc88c5c267b8e5aff89dcfe2";
const URL: &str =
    "https://github.com/raymondchins/Bridgeplay/releases/download/v0.7.51/Bridgeplay-Setup.zip";

#[derive(Serialize)]
struct Status {
    supported: bool,
    steam: bool,
    bridgeplay: bool,
    rosetta: bool,
    steam_running: bool,
    patch_detected: bool,
    power_mode: &'static str,
    version: &'static str,
}

fn steam_path() -> Option<PathBuf> {
    let system = PathBuf::from("/Applications/Steam.app");
    if system.is_dir() {
        return Some(system);
    }
    let user = home()?.join("Applications/Steam.app");
    user.is_dir().then_some(user)
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

fn power_mode() -> &'static str {
    let output = match Command::new("/usr/bin/pmset").arg("-g").output() {
        Ok(output) if output.status.success() => output,
        _ => return "unknown",
    };
    let settings = String::from_utf8_lossy(&output.stdout);
    for line in settings.lines() {
        let mut fields = line.split_whitespace();
        match (fields.next(), fields.next()) {
            (Some("powermode" | "lowpowermode"), Some("1")) => return "low",
            (Some("powermode"), Some("2")) => return "high",
            (Some("powermode" | "lowpowermode"), Some("0")) => return "normal",
            _ => {}
        }
    }
    "unknown"
}

#[tauri::command]
fn status() -> Status {
    let arch = std::env::consts::ARCH == "aarch64";
    let supported = arch
        && Command::new("/usr/bin/sw_vers")
            .args(["-productVersion"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .and_then(|s| s.trim().split('.').next()?.parse::<u32>().ok())
            .is_some_and(|major| major >= 26);
    let rosetta = Path::new("/Library/Apple/usr/libexec/oah/libRosettaRuntime").is_file();
    let steam_running = Command::new("/usr/bin/pgrep")
        .args(["-x", "steam_osx"])
        .status()
        .is_ok_and(|s| s.success());
    let patch_detected = steam_path().is_some_and(|steam| {
        let library = steam.join("Contents/MacOS/notproton.dylib");
        if !library.is_file() {
            return false;
        }
        let output = Command::new("/usr/bin/plutil")
            .args([
                "-extract",
                "LSEnvironment.DYLD_INSERT_LIBRARIES",
                "raw",
                "-o",
                "-",
            ])
            .arg(steam.join("Contents/Info.plist"))
            .output();
        output
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .is_some_and(|value| {
                value
                    .trim()
                    .split(':')
                    .any(|path| path == library.to_string_lossy())
            })
    });
    Status {
        supported,
        steam: steam_path().is_some(),
        patch_detected,
        bridgeplay: Path::new("/Applications/Bridgeplay.app").is_dir()
            || home().is_some_and(|h| h.join("Applications/Bridgeplay.app").is_dir()),
        rosetta,
        steam_running,
        power_mode: power_mode(),
        version: VERSION,
    }
}

fn checked(mut command: Command, label: &str) -> Result<(), String> {
    let output = command
        .output()
        .map_err(|e| format!("Could not start {label}: {e}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let details = String::from_utf8_lossy(&output.stderr);
        Err(format!(
            "{label} failed: {}",
            details.chars().take(300).collect::<String>()
        ))
    }
}

#[tauri::command]
async fn get_installer(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !status().supported { return Err("This engine requires Apple Silicon and macOS 26 or later.".into()); }
        let root = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("bridgeplay-v0.7.51");
        fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let archive = root.join("Bridgeplay-Setup.zip");
        // Each launch gets its own unpacked copy and download: concurrent requests cannot
        // delete or overwrite another request's partially downloaded archive.
        let launch = root.join(format!("launch-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                .map_err(|e| e.to_string())?.as_nanos()));
        let installer = launch.join("Bridgeplay Installer.app");
        let verify = |path: &Path| -> bool {
            Command::new("/usr/bin/shasum").args(["-a", "256"]).arg(path).output()
                .ok().filter(|o| o.status.success())
                .and_then(|o| String::from_utf8(o.stdout).ok())
                .is_some_and(|s| s.split_whitespace().next() == Some(SHA256))
        };
        if !verify(&archive) {
            let part = root.join(format!("Bridgeplay-Setup-{}-{}.partial", std::process::id(),
                launch.file_name().unwrap_or_default().to_string_lossy()));
            let mut curl = Command::new("/usr/bin/curl");
            curl.args(["--fail", "--location", "--show-error", "--silent", "--proto", "=https", "--tlsv1.2", "--connect-timeout", "15", "--max-time", "180", "--output"])
                .arg(&part).arg(URL);
            if let Err(e) = checked(curl, "Download") { let _ = fs::remove_file(&part); return Err(e); }
            if !verify(&part) { let _ = fs::remove_file(&part); return Err("Download hash did not match the pinned release. Nothing was opened. Try again or check the release on GitHub.".into()); }
            fs::rename(&part, &archive).map_err(|e| e.to_string())?;
        }
        fs::create_dir(&launch).map_err(|e| e.to_string())?;
        let mut ditto = Command::new("/usr/bin/ditto");
        ditto.args(["-x", "-k"]).arg(&archive).arg(&launch);
        checked(ditto, "Unpack")?;
        if !installer.join("Contents/MacOS/BridgeplayInstaller").is_file() {
            return Err("The verified archive did not contain the expected installer application.".into());
        }
        let mut open = Command::new("/usr/bin/open");
        open.arg(&installer);
        checked(open, "Open installer")?;
        Ok(format!("Opened the verified Bridgeplay {VERSION} installer. Continue in its setup assistant; then return here and refresh status."))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_app(which: &str) -> Result<(), String> {
    let path = match which {
        "steam" => steam_path().ok_or("Steam is not installed in Applications.")?,
        "bridgeplay" => [
            PathBuf::from("/Applications/Bridgeplay.app"),
            home()
                .unwrap_or_default()
                .join("Applications/Bridgeplay.app"),
        ]
        .into_iter()
        .find(|p| p.is_dir())
        .ok_or("Bridgeplay is not installed in Applications.")?,
        _ => return Err("Unknown application.".into()),
    };
    let mut open = Command::new("/usr/bin/open");
    open.arg(path);
    checked(open, "Open application")
}

#[tauri::command]
fn open_play_service(which: &str) -> Result<(), String> {
    // Fixed destinations only: the web view cannot pass an arbitrary URL to the OS.
    let url = match which {
        "steam_installer" => "https://cdn.fastly.steamstatic.com/client/installer/steam.dmg",
        "geforce_now" => "https://play.geforcenow.com/",
        "xbox_cloud" => "https://www.xbox.com/play",
        _ => return Err("Unknown play service.".into()),
    };
    let mut open = Command::new("/usr/bin/open");
    open.arg(url);
    checked(open, "Open play service")
}

#[tauri::command]
async fn open_mod_manager(app: tauri::AppHandle, app_id: u32) -> Result<String, String> {
    // Require a selected, discoverable game and re-read canonical legacy state.
    // The frontend's last snapshot is not authority to bypass recovery.
    let legacy = mods::mod_status(app, app_id).await.map_err(|e| {
        format!("Cannot check legacy Harbor mods: {e}. Resolve this before opening r2modman.")
    })?;
    let legacy = serde_json::to_value(legacy).map_err(|e| e.to_string())?;
    if legacy.get("phase").and_then(|v| v.as_str()) != Some("none") {
        return Err("This game still has a legacy Harbor bundle or recovery state. Close the game and remove or recover that bundle in Harbor before opening r2modman.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let bundle = home().ok_or("Home directory is unavailable.")?
            .join("Library/Application Support/Harbor/Manager/r2modman for Harbor.app");
        let metadata = fs::symlink_metadata(&bundle).map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                "The r2modman companion is not installed. Install or repair Harbor's manager companion; Harbor will not download it automatically.".to_string()
            } else { format!("Cannot read the r2modman companion: {e}") }
        })?;
        if !metadata.is_dir() || metadata.file_type().is_symlink() {
            return Err("The manager destination is not a regular application bundle. Repair the Harbor companion installation.".into());
        }
        let identity = Command::new("/usr/bin/plutil")
            .args(["-extract", "CFBundleIdentifier", "raw", "-o", "-"])
            .arg(bundle.join("Contents/Info.plist"))
            .output().map_err(|e| format!("Cannot inspect the manager application: {e}"))?;
        if !identity.status.success() || String::from_utf8_lossy(&identity.stdout).trim() != "dev.pomidium.r2modman-harbor" {
            return Err("The companion application identity does not match r2modman for Harbor. Repair its installation before opening it.".into());
        }
        let mut open = Command::new("/usr/bin/open");
        open.arg("-a").arg(&bundle);
        checked(open, "Open r2modman")?;
        Ok("Opened r2modman. Select the same game and a profile there; manage mods and updates in the companion. Harbor has not installed or launched a game.".into())
    }).await.map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            status,
            get_installer,
            open_app,
            open_play_service,
            mods::discover_mod_games,
            mods::mod_status,
            open_mod_manager,
            manager::manager_request,
            mods::mod_remove,
            mods::open_workshop
        ])
        .run(tauri::generate_context!())
        .expect("could not start Harbor");
}
