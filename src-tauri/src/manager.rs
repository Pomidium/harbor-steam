use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    os::unix::{
        fs::{FileTypeExt, MetadataExt},
        net::UnixStream,
    },
    process::{Command, Stdio},
    time::{Duration, Instant},
};

fn request(value: Value) -> Result<Value, String> {
    let home = super::home().ok_or("Home directory is unavailable")?;
    let socket = home.join("Library/Application Support/Harbor/manager.sock");
    let bundle = home.join("Library/Application Support/Harbor/Manager/r2modman for Harbor.app");
    let deadline = Instant::now() + Duration::from_secs(45);
    let mut started = false;
    let mut stream = loop {
        match fs::symlink_metadata(&socket) {
            Ok(meta) => {
                let parent =
                    fs::symlink_metadata(socket.parent().unwrap()).map_err(|e| e.to_string())?;
                let owner = fs::metadata(&home).map_err(|e| e.to_string())?.uid();
                if !meta.file_type().is_socket()
                    || meta.uid() != owner
                    || meta.mode() & 0o077 != 0
                    || !parent.is_dir()
                    || parent.file_type().is_symlink()
                    || parent.uid() != owner
                    || parent.mode() & 0o077 != 0
                {
                    return Err("The manager connection is not private. Repair the Harbor companion installation.".into());
                }
                match UnixStream::connect(&socket) {
                    Ok(stream) => break stream,
                    Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => {}
                    Err(e) => return Err(format!("Cannot connect to manager: {e}")),
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("Cannot inspect manager connection: {e}")),
        }
        if !started {
            let meta = fs::symlink_metadata(&bundle).map_err(|_| {
                "The r2modman companion is not installed. Repair Harbor's installation."
            })?;
            if !meta.is_dir() || meta.file_type().is_symlink() {
                return Err("Invalid manager bundle".into());
            }
            let identity = Command::new("/usr/bin/plutil")
                .args(["-extract", "CFBundleIdentifier", "raw", "-o", "-"])
                .arg(bundle.join("Contents/Info.plist"))
                .output()
                .map_err(|e| e.to_string())?;
            if !identity.status.success()
                || String::from_utf8_lossy(&identity.stdout).trim()
                    != "dev.pomidium.r2modman-harbor"
            {
                return Err("Manager identity does not match Harbor's companion".into());
            }
            let mut child = Command::new(bundle.join("Contents/MacOS/r2modman for Harbor"))
                .arg("--harbor-service")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("Cannot start manager: {e}"))?;
            std::thread::spawn(move || {
                let _ = child.wait();
            });
            started = true;
        }
        if Instant::now() >= deadline {
            return Err(
                "The manager did not become available. Quit any older r2modman window, then retry."
                    .into(),
            );
        }
        std::thread::sleep(Duration::from_millis(150));
    };
    stream
        .set_read_timeout(Some(Duration::from_secs(135)))
        .map_err(|e| e.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(10)))
        .map_err(|e| e.to_string())?;
    let mut bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
    if bytes.len() > 16384 {
        return Err("Manager request exceeds limit".into());
    }
    bytes.push(b'\n');
    stream.write_all(&bytes).map_err(|e| e.to_string())?;
    let mut response = Vec::new();
    let mut buffer = [0u8; 4096];
    loop {
        let count = stream.read(&mut buffer).map_err(|e| {
            format!("Manager response unavailable: {e}. Refresh before repeating a change.")
        })?;
        if count == 0 {
            return Err("Manager disconnected. Refresh to read the actual mod state.".into());
        }
        let end = buffer[..count].iter().position(|c| *c == b'\n');
        response.extend_from_slice(&buffer[..end.unwrap_or(count)]);
        if response.len() > 1024 * 1024 {
            return Err("Manager response exceeds limit".into());
        }
        if end.is_some() {
            break;
        }
    }
    serde_json::from_slice(&response).map_err(|e| format!("Invalid manager response: {e}"))
}

#[tauri::command]
pub async fn manager_request(
    app: tauri::AppHandle,
    app_id: u32,
    operation: String,
    profile: Option<String>,
    package_name: Option<String>,
    expected_version: Option<String>,
    generation: Option<String>,
) -> Result<Value, String> {
    if ![
        "list",
        "enable",
        "disable",
        "remove",
        "browse",
        "return",
        "play_modded",
        "play_vanilla",
    ]
    .contains(&operation.as_str())
        || app_id == 0
    {
        return Err("Invalid manager operation".into());
    }
    for value in [&profile, &package_name, &expected_version, &generation]
        .into_iter()
        .flatten()
    {
        if value.len() > 1024 || value.chars().any(char::is_control) {
            return Err("Invalid manager identity".into());
        }
    }
    let legacy = crate::mods::mod_status(app, app_id).await?;
    if serde_json::to_value(legacy)
        .map_err(|e| e.to_string())?
        .get("phase")
        .and_then(Value::as_str)
        != Some("none")
    {
        return Err("Remove or recover this game's legacy Harbor bundle first.".into());
    }
    let mut value = json!({"appId":app_id,"operation":operation,"profile":profile,"packageName":package_name,"expectedVersion":expected_version,"generation":generation});
    value
        .as_object_mut()
        .unwrap()
        .retain(|_, value| !value.is_null());
    tauri::async_runtime::spawn_blocking(move || request(value))
        .await
        .map_err(|e| e.to_string())?
}
