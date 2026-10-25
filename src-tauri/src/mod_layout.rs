//! Conservative Windows BepInEx routing; not a universal Thunderstore installer.
//! Provider loader identities choose roots; unknown layouts fail before deployment.
use crate::thunderstore::{
    valid_component, valid_package_id, Community, LoaderPackage, PackageVersion,
};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn parts(path: &Path) -> Result<Vec<&str>, String> {
    let text = path.to_str().ok_or("Archive path is not UTF-8.")?;
    let result: Vec<_> = text.split('/').collect();
    if result.is_empty()
        || result.iter().any(|part| {
            part.is_empty()
                || *part == "."
                || *part == ".."
                || part.ends_with(['.', ' '])
                || part
                    .chars()
                    .any(|c| c.is_control() || "\\:<>\"|?*".contains(c))
                || matches!(
                    part.split('.')
                        .next()
                        .unwrap_or("")
                        .to_ascii_uppercase()
                        .as_str(),
                    "CON"
                        | "PRN"
                        | "AUX"
                        | "NUL"
                        | "COM1"
                        | "COM2"
                        | "COM3"
                        | "COM4"
                        | "COM5"
                        | "COM6"
                        | "COM7"
                        | "COM8"
                        | "COM9"
                        | "LPT1"
                        | "LPT2"
                        | "LPT3"
                        | "LPT4"
                        | "LPT5"
                        | "LPT6"
                        | "LPT7"
                        | "LPT8"
                        | "LPT9"
                )
        })
    {
        return Err("Unsupported or unsafe Windows archive path.".into());
    }
    Ok(result)
}

fn supported(community: &Community) -> Result<(), String> {
    if community.loader != "bepinex" {
        return Err(format!("Automatic deployment is not supported for this community's {} loader. Use its game-specific installation instructions.", community.loader));
    }
    Ok(())
}

/// Only the Windows game target is eligible; a Mac host does not imply a Mac loader.
pub fn validate(community: &Community, game: &Path) -> Result<(), String> {
    supported(community)?;
    let game = game
        .canonicalize()
        .map_err(|e| format!("Cannot resolve game folder: {e}"))?;
    if !game.is_dir() {
        return Err("Game installation is not a directory.".into());
    }
    for name in &community.exe_names {
        let path = Path::new(name);
        let components = parts(path)?;
        if components.len() != 1 || !name.to_ascii_lowercase().ends_with(".exe") {
            continue;
        }
        let executable = game.join(name);
        match fs::symlink_metadata(&executable) {
            Ok(metadata) if metadata.is_file() && !metadata.file_type().is_symlink() => {
                let resolved = executable.canonicalize().map_err(|e| e.to_string())?;
                if resolved.parent() == Some(game.as_path()) {
                    return Ok(());
                }
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("Cannot inspect Windows game executable: {e}")),
        }
    }
    Err("No provider-listed Windows game executable was found at the game root. Native Mac builds and custom executable layouts require game-specific installation.".into())
}

fn metadata(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "manifest.json"
            | "readme.md"
            | "icon.png"
            | "changelog.md"
            | "license"
            | "license.txt"
            | "license.md"
    )
}
fn joined(parts: &[&str]) -> PathBuf {
    parts.iter().collect()
}

/// Routes one validated ordinary ZIP file. Caller must stage the entire dependency
/// closure and reject any routing error before writing game files. None is metadata.
pub fn route(
    community: &Community,
    loaders: &[LoaderPackage],
    version: &PackageVersion,
    relative: &Path,
) -> Result<Option<PathBuf>, String> {
    supported(community)?;
    let components = parts(relative)?;
    let suffix = format!("-{}", version.version_number);
    let package = version
        .full_name
        .strip_suffix(&suffix)
        .filter(|name| valid_package_id(name))
        .ok_or("Invalid package version identity.")?;
    // Provider identities may contain periods, but the generated Windows folder
    // must still obey the same reserved-name and trailing-dot rules as payloads.
    parts(Path::new(package))?;
    let mappings: Vec<_> = loaders
        .iter()
        .filter(|entry| entry.package_id == package)
        .collect();
    if mappings.len() > 1 {
        return Err("Ambiguous loader package metadata.".into());
    }
    if components.len() == 1 && metadata(components[0]) {
        return Ok(None);
    }
    if let Some(mapping) = mappings.first() {
        if mapping.loader != "bepinex" {
            return Err("Dependency uses an unsupported loader.".into());
        }
        let payload = if mapping.root_folder.is_empty() {
            &components[..]
        } else {
            if !valid_component(&mapping.root_folder) {
                return Err("Unsafe loader root metadata.".into());
            }
            if components[0] != mapping.root_folder {
                return Err(format!(
                    "Loader file {} is outside its provider-defined root {}.",
                    relative.display(),
                    mapping.root_folder
                ));
            }
            &components[1..]
        };
        if payload.is_empty() {
            return Err("Loader archive entry has no file name.".into());
        }
        if payload.len() == 1 && metadata(payload[0]) {
            return Ok(None);
        }
        if payload[0].eq_ignore_ascii_case("BepInEx") && payload.len() >= 3 {
            // Loader owns its complete framework tree; ordinary plugins cannot write core.
            return Ok(Some(Path::new("BepInEx").join(joined(&payload[1..]))));
        }
        if payload.len() == 1
            && matches!(
                payload[0].to_ascii_lowercase().as_str(),
                "winhttp.dll" | "doorstop_config.ini" | ".doorstop_version"
            )
        {
            return Ok(Some(PathBuf::from(payload[0].to_ascii_lowercase())));
        }
        return Err(format!("Unsupported Windows BepInEx loader payload {}. Nothing has been deployed; use the package's game-specific instructions.", relative.display()));
    }
    let payload = if components[0].eq_ignore_ascii_case("BepInEx") {
        &components[1..]
    } else {
        &components[..]
    };
    if payload.len() >= 2 {
        let directory = payload[0].to_ascii_lowercase();
        match directory.as_str() {
            "plugins" | "patchers" | "monomod" => {
                return Ok(Some(
                    Path::new("BepInEx")
                        .join(directory)
                        .join(package)
                        .join(joined(&payload[1..])),
                ));
            }
            "config" => {
                return Ok(Some(
                    Path::new("BepInEx/config").join(joined(&payload[1..])),
                ))
            }
            _ => {}
        }
    }
    if components.len() == 1 && components[0].to_ascii_lowercase().ends_with(".dll") {
        let location = if components[0].to_ascii_lowercase().ends_with(".mm.dll") {
            "monomod"
        } else {
            "plugins"
        };
        return Ok(Some(
            Path::new("BepInEx")
                .join(location)
                .join(package)
                .join(components[0]),
        ));
    }
    Err(format!("Unsupported package layout at {}. Automatic routing supports root DLLs and explicit BepInEx plugins, patchers, monomod and config directories; follow this package's manual instructions for other layouts.", relative.display()))
}
