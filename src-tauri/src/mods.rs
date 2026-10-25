use crate::{mod_layout, steam_library, thunderstore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::Manager;
static LOCK: Mutex<()> = Mutex::new(());
const LIMIT: u64 = 512 * 1024 * 1024;
const JOURNAL_LIMIT: u64 = 4 * 1024 * 1024;
#[derive(Serialize)]
pub struct Catalog {
    communities: Vec<thunderstore::Community>,
    packages: Vec<thunderstore::Package>,
    community: Option<String>,
    support_reason: String,
}
#[derive(Serialize)]
pub struct ModStatus {
    installed: bool,
    phase: String,
    packages: Vec<String>,
    roots: Vec<String>,
    launch_options: String,
    message: String,
}
#[derive(Serialize, Deserialize)]
struct OwnedFile {
    path: String,
    hash: String,
    slot: usize,
    required_by: Vec<String>,
}
#[derive(Serialize, Deserialize)]
struct Journal {
    game: String,
    device: u64,
    inode: u64,
    requirements: std::collections::HashMap<String, Vec<String>>,
    phase: String,
    packages: Vec<String>,
    roots: Vec<String>,
    files: Vec<OwnedFile>,
    stage: String,
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn game(id: u32) -> Result<steam_library::InstalledGame, String> {
    steam_library::discover()?
        .games
        .into_iter()
        .find(|g| g.app_id == id)
        .ok_or("Game is not in a readable Steam library.".into())
}
fn relative(path: &Path) -> Result<(), String> {
    if path.as_os_str().is_empty()
        || !path.components().all(|c| matches!(c, Component::Normal(_)))
        || path.to_string_lossy().contains(['\\', ':'])
    {
        return Err("Unsafe package or journal path.".into());
    }
    Ok(())
}
// Resolve every existing component, never follow an archive-created link.
fn destination(root: &Path, rel: &Path, create: bool) -> Result<PathBuf, String> {
    relative(rel)?;
    let mut p = root.to_path_buf();
    let parts: Vec<_> = rel.components().collect();
    for (i, c) in parts.iter().enumerate() {
        p.push(c.as_os_str());
        match fs::symlink_metadata(&p) {
            Ok(m) if m.file_type().is_symlink() => {
                return Err(format!("Refusing symbolic link: {}", p.display()))
            }
            Ok(m) if i + 1 < parts.len() && !m.is_dir() => {
                return Err("Destination parent is not a directory.".into())
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if create && i + 1 < parts.len() {
                    fs::create_dir(&p).map_err(err)?;
                }
            }
            Err(e) => return Err(err(e)),
        }
    }
    Ok(p)
}
fn state_root(app: &tauri::AppHandle, id: u32) -> Result<PathBuf, String> {
    let base = app.path().app_data_dir().map_err(err)?;
    fs::create_dir_all(&base).map_err(err)?;
    let base = fs::canonicalize(base).map_err(err)?;
    let path = destination(&base, Path::new(&format!("mods/{id}/journal.json")), true)?;
    Ok(path)
}
fn bounded_read(path: &Path, limit: u64) -> std::io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    fs::File::open(path)?
        .take(limit + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(std::io::Error::other("File exceeds safety size limit"));
    }
    Ok(bytes)
}
fn read_journal(path: &Path) -> Result<Option<Journal>, String> {
    match bounded_read(path, JOURNAL_LIMIT) {
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(err),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(err(e)),
    }
}
fn save(path: &Path, j: &Journal) -> Result<(), String> {
    // Every published journal must remain readable by the recovery boundary.
    let bytes = serde_json::to_vec(j).map_err(err)?;
    if bytes.len() as u64 > JOURNAL_LIMIT {
        return Err(
            "Mod journal exceeds the 4 MiB recovery limit; existing state is unchanged.".into(),
        );
    }
    let tmp = path.with_extension(format!(
        "pending-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(err)?
            .as_nanos()
    ));
    if fs::symlink_metadata(&tmp).is_ok() {
        return Err(
            "An interrupted journal update exists; preserve it and inspect the state folder."
                .into(),
        );
    }
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(err)?;
    file.write_all(&bytes).map_err(err)?;
    file.sync_all().map_err(err)?;
    fs::rename(tmp, path).map_err(err)?;
    fs::File::open(path.parent().ok_or("Missing journal parent")?)
        .and_then(|f| f.sync_all())
        .map_err(err)
}
fn status_for(j: Option<Journal>) -> ModStatus {
    match j { None=>ModStatus {installed:false,phase:"none".into(),packages:vec![],roots:vec![],launch_options:String::new(),message:"No Harbor-managed bundle. Existing manual mods are untouched.".into()},
        Some(j)=>ModStatus { installed:j.phase=="installed", phase:j.phase.clone(), packages:j.packages, roots:j.roots, launch_options:"WINEDLLOVERRIDES=\"winhttp=n,b\" %command%".into(),message:if j.phase=="installed" { "Files installed, not verified loaded. In Steam Properties, merge the winhttp override with existing launch options; do not overwrite other options. Launch from Steam and follow the mod author's instructions." } else { "Installation was interrupted. Close the game and recover the managed bundle before installing again." }.into() } }
}
#[tauri::command]
pub async fn discover_mod_games() -> Result<steam_library::LibraryDiscovery, String> {
    tauri::async_runtime::spawn_blocking(steam_library::discover)
        .await
        .map_err(err)?
}
#[tauri::command]
pub async fn mod_catalog(app_id: u32) -> Result<Catalog, String> {
    tauri::async_runtime::spawn_blocking(move || {
    let g=game(app_id)?; let eco=thunderstore::ecosystem()?;
    let communities:Vec<_>=eco.communities.into_iter().filter(|c| c.steam_app_ids.contains(&app_id)).collect();
    let community=communities.first().map(|c|c.slug.clone());
    let support_reason=match communities.first() { Some(c)=>mod_layout::validate(c,Path::new(&g.install_path)).err().unwrap_or_else(||"Windows BepInEx layout supported; each archive is checked before writes. Loading is game-specific and unverified.".into()),None=>"No Thunderstore community mapping found for this Steam game.".into() };
    let packages=match &community {Some(c)=>thunderstore::packages(c)?,None=>vec![]};
    Ok(Catalog{communities,packages,community,support_reason})
}).await.map_err(err)?
}
#[tauri::command]
pub async fn mod_status(app: tauri::AppHandle, app_id: u32) -> Result<ModStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = LOCK.lock().map_err(err)?;
        let g = game(app_id)?;
        let mut journal = read_journal(&state_root(&app, app_id)?)?;
        let mut diagnostic = None;
        if let Some(j) = &mut journal {
            let stage = check_journal(j, &g)?;
            if j.phase == "installed" {
                for file in &j.files {
                    match owned_destination(Path::new(&g.install_path), &stage, file) {
                        Ok(Some(_)) => {}
                        result => {
                            diagnostic = Some(match result {
                                Err(e) => e,
                                _ => format!("Managed file missing: {}", file.path),
                            });
                            j.phase = "incomplete".into();
                            break;
                        }
                    }
                }
            }
        }
        let mut status = status_for(journal);
        if let Some(message) = diagnostic {
            status.message =
                format!("{message}. Managed state needs recovery; edited files will be preserved.");
        }
        Ok(status)
    })
    .await
    .map_err(err)?
}
fn download(url: &str) -> Result<Vec<u8>, String> {
    let allowed = |u: &reqwest::Url| {
        u.scheme() == "https"
            && matches!(
                u.host_str(),
                Some(
                    "thunderstore.io"
                        | "gcdn.thunderstore.io"
                        | "cdn.thunderstore.io"
                        | "ccdn.thunderstore.io"
                )
            )
    };
    if !allowed(&reqwest::Url::parse(url).map_err(err)?) {
        return Err("Untrusted package download host.".into());
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::custom(move |a| {
            if a.previous().len() < 5 && allowed(a.url()) {
                a.follow()
            } else {
                a.error("Untrusted download redirect")
            }
        }))
        .build()
        .map_err(err)?;
    let response = client
        .get(url)
        .send()
        .map_err(err)?
        .error_for_status()
        .map_err(err)?;
    let mut bytes = Vec::new();
    response
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() as u64 > LIMIT {
        return Err("Package download exceeds 512 MiB limit.".into());
    }
    Ok(bytes)
}
fn same_file(a: &Path, b: &Path) -> Result<bool, String> {
    use std::os::unix::fs::MetadataExt;
    let a = fs::symlink_metadata(a).map_err(err)?;
    let b = fs::symlink_metadata(b).map_err(err)?;
    Ok(a.is_file() && b.is_file() && a.dev() == b.dev() && a.ino() == b.ino())
}
fn identity(path: &Path) -> Result<(u64, u64), String> {
    use std::os::unix::fs::MetadataExt;
    let m = fs::symlink_metadata(path).map_err(err)?;
    if !m.is_dir() || m.file_type().is_symlink() {
        return Err("Game directory was replaced.".into());
    }
    Ok((m.dev(), m.ino()))
}
fn sync_parents(path: &Path, root: &Path) -> Result<(), String> {
    let mut parent = path.parent();
    while let Some(p) = parent {
        if !p.starts_with(root) {
            break;
        }
        fs::File::open(p).and_then(|f| f.sync_all()).map_err(err)?;
        if p == root {
            break;
        }
        parent = p.parent();
    }
    Ok(())
}
fn check_journal(j: &Journal, g: &steam_library::InstalledGame) -> Result<PathBuf, String> {
    if j.game != g.install_path
        || identity(Path::new(&g.install_path))? != (j.device, j.inode)
        || j.stage != format!(".harbor-mod-stage-{}", g.app_id)
    {
        return Err("Game location or journal identity changed; managed files preserved.".into());
    }
    destination(Path::new(&g.install_path), Path::new(&j.stage), false)
}
fn owned_destination(
    root: &Path,
    stage: &Path,
    file: &OwnedFile,
) -> Result<Option<PathBuf>, String> {
    let dest = destination(root, Path::new(&file.path), false)?;
    match fs::symlink_metadata(&dest) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(err(e)),
        Ok(_) => {
            let temp = destination(stage, Path::new(&file.slot.to_string()), false)?;
            if !same_file(&dest, &temp)? {
                return Err(format!(
                    "Unmanaged or replaced file preserved: {}",
                    file.path
                ));
            }
            if digest(&bounded_read(&dest, LIMIT).map_err(err)?) != file.hash {
                return Err(format!("Changed file preserved: {}. Back up your edits and restore installed contents before removing.",file.path));
            }
            Ok(Some(dest))
        }
    }
}
#[tauri::command]
pub async fn mod_install(
    app: tauri::AppHandle,
    app_id: u32,
    package_version: String,
) -> Result<ModStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
    let _guard=LOCK.lock().map_err(err)?;
    let g=game(app_id)?; let root=Path::new(&g.install_path); let original_identity=identity(root)?; let journal_path=state_root(&app,app_id)?;
    let old=read_journal(&journal_path)?;
    if old.as_ref().is_some_and(|j|j.phase!="installed") {return Err("Recover the interrupted installation before adding mods.".into());}
    let mut roots=old.as_ref().map(|j|j.roots.clone()).unwrap_or_default();
    if roots.contains(&package_version) {return Err("This exact root version is already installed.".into());}
    roots.push(package_version);
    let eco=thunderstore::ecosystem()?;
    let c=eco.communities.iter().find(|c|c.steam_app_ids.contains(&app_id)).ok_or("No mapped Thunderstore community.")?;
    mod_layout::validate(c,root)?;
    let packages=thunderstore::packages(&c.slug)?;
    let versions=thunderstore::resolve(&packages,&roots)?;
    let mut references=std::collections::HashMap::<String,Vec<String>>::new();
    for requested in &roots { for v in thunderstore::resolve(&packages,&[requested.clone()])? {references.entry(v.full_name).or_default().push(requested.clone());} }
    let stage=format!(".harbor-mod-stage-{}",app_id);
    let stage_path=destination(root,Path::new(&stage),false)?;
    if let Some(j)=&old {check_journal(j,&g)?;for file in &j.files {if owned_destination(root,&stage_path,file)?.is_none(){return Err("Managed file missing; remove/recover before adding mods.".into());}}}
    else if fs::symlink_metadata(&stage_path).is_ok(){return Err("Unowned staging folder exists; no files changed.".into());}
    let mut payload:Vec<(PathBuf,Vec<u8>,Vec<String>)>=vec![]; let mut names=HashSet::new(); let mut total=0u64;
    for version in &versions {
        let data=download(&version.download_url)?;
        let mut zip=zip::ZipArchive::new(std::io::Cursor::new(data)).map_err(err)?;
        if zip.len()>20000 {return Err("Archive has too many entries.".into());}
        for i in 0..zip.len() {
            let mut entry=zip.by_index(i).map_err(err)?;
            let mode=entry.unix_mode().unwrap_or(0)&0o170000;
            if mode!=0 && mode!=0o100000 && mode!=0o040000 {return Err("Archive contains a link or special file.".into());}
            let source=entry.enclosed_name().ok_or("Archive path escapes its root.")?; relative(&source)?;
            if entry.is_dir() {continue;}
            let Some(target)=mod_layout::route(c,&eco.loaders,version,&source)? else {continue};
            relative(&target)?;
            total=total.checked_add(entry.size()).ok_or("Expanded size overflow")?;
            if total>LIMIT || payload.len()>=20000 {return Err("Expanded bundle exceeds safety limit.".into());}
            if !names.insert(target.to_string_lossy().to_lowercase()) {return Err(format!("Conflicting package file: {}",target.display()));}
            let mut bytes=Vec::new(); (&mut entry).take(LIMIT+1).read_to_end(&mut bytes).map_err(err)?;
            if bytes.len() as u64 != entry.size() {return Err("Archive expanded size mismatch.".into());}
            let dest=destination(root,&target,false)?;
            if fs::symlink_metadata(&dest).is_ok() {
                let known=old.as_ref().and_then(|j|j.files.iter().find(|f|f.path==target.to_string_lossy() && f.hash==digest(&bytes)));
                if known.is_none(){return Err(format!("Existing file would be replaced: {}",target.display()));}
            }
            payload.push((target,bytes,references.get(&version.full_name).cloned().unwrap_or_default()));
        }
    }
    if payload.is_empty(){return Err("No supported payload files in this bundle.".into());}
    let has_proxy=payload.iter().any(|(p,b,_)| p==Path::new("winhttp.dll") && b.starts_with(b"MZ"));
    let has_config=payload.iter().any(|(p,_,_)| p==Path::new("doorstop_config.ini"));
    let has_preloader=payload.iter().any(|(p,b,_)| p.to_string_lossy().to_ascii_lowercase().starts_with("bepinex/core/") && p.to_string_lossy().to_ascii_lowercase().ends_with("preloader.dll") && b.starts_with(b"MZ"));
    if !has_proxy || !has_config || !has_preloader {return Err("Dependency plan lacks a complete Windows BepInEx loader (winhttp.dll, doorstop_config.ini and core preloader). Select a package with the correct loader dependency; manual loader files are not adopted.".into());}
    let mut next_slot=old.as_ref().and_then(|j|j.files.iter().map(|f|f.slot).max()).map(|n|n+1).unwrap_or(0);
    let files:Vec<OwnedFile>=payload.iter().map(|(p,b,refs)|{
        let slot=old.as_ref().and_then(|j|j.files.iter().find(|f|f.path==p.to_string_lossy())).map(|f|f.slot).unwrap_or_else(||{let n=next_slot;next_slot+=1;n});
        OwnedFile{path:p.to_string_lossy().into_owned(),hash:digest(b),slot,required_by:refs.clone()}
    }).collect();
    // A remote version label is not proof its contents or routing stayed immutable.
    // Preserve the complete prior ownership inventory before replacing its journal.
    if let Some(previous)=&old {
        let planned:std::collections::HashMap<_,_>=files.iter().map(|f|(f.path.as_str(),f)).collect();
        for prior in &previous.files {
            if !planned.get(prior.path.as_str()).is_some_and(|next| next.hash==prior.hash && next.slot==prior.slot) {
                return Err(format!("Upstream payload or routing changed for previously managed file {}. Existing mods are unchanged; remove the affected roots before changing their layout.",prior.path));
            }
        }
    }
    let fresh=game(app_id)?;
    if fresh.install_path!=g.install_path || identity(root)?!=original_identity {return Err("Steam game location changed during download; no game files written.".into());}
    if let Some(previous)=&old {for file in &previous.files {if owned_destination(root,&stage_path,file)?.is_none(){return Err("Managed file disappeared during download; no files added.".into());}}}
    let mut j=Journal {game:g.install_path.clone(),device:original_identity.0,inode:original_identity.1,requirements:references,phase:"incomplete".into(),packages:versions.iter().map(|v|v.full_name.clone()).collect(),roots,files,stage};
    save(&journal_path,&j)?;
    if old.is_none(){fs::create_dir(&stage_path).map_err(err)?;}
    for ((rel,bytes,_),file) in payload.iter().zip(&j.files) {
        if old.as_ref().is_some_and(|j|j.files.iter().any(|f|f.path==file.path)){continue;}
        let temp=destination(&stage_path,Path::new(&file.slot.to_string()),false)?;
        let mut f=OpenOptions::new().write(true).create_new(true).open(&temp).map_err(err)?;
        f.write_all(bytes).map_err(err)?; f.sync_all().map_err(err)?;
        check_journal(&j,&g)?;
        let dest=destination(root,rel,true)?;
        // Keep the private hardlink: inode identity, not planned hash, proves ownership.
        fs::hard_link(&temp,&dest).map_err(err)?;
        sync_parents(&temp,root)?; sync_parents(&dest,root)?;
    }
    check_journal(&j,&g)?;
    for file in &j.files {if owned_destination(root,&stage_path,file)?.is_none(){return Err("Published file disappeared; recover the interrupted installation.".into());}}
    j.phase="installed".into(); save(&journal_path,&j)?;
    Ok(status_for(Some(j)))
}).await.map_err(err)?
}
#[tauri::command]
pub async fn mod_remove(
    app: tauri::AppHandle,
    app_id: u32,
    package_version: Option<String>,
) -> Result<ModStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = LOCK.lock().map_err(err)?;
        let g = game(app_id)?;
        let path = state_root(&app, app_id)?;
        let Some(mut j) = read_journal(&path)? else {
            return Ok(status_for(None));
        };
        let root = Path::new(&g.install_path);
        let stage = check_journal(&j, &g)?;
        if let Some(v) = &package_version {
            if j.phase != "installed" || !j.roots.contains(v) {
                return Err(
                    "Choose an installed root, or recover the entire interrupted set.".into(),
                );
            }
        }
        let retained: Vec<_> = j
            .roots
            .iter()
            .filter(|r| package_version.as_ref().is_some_and(|v| *r != v))
            .cloned()
            .collect();
        let mut remove = vec![];
        for file in &j.files {
            if !file.required_by.iter().any(|r| retained.contains(r)) {
                // A failed publication may leave an unrelated collision. Never delete it.
                let dest = destination(root, Path::new(&file.path), false)?;
                let temp = destination(&stage, Path::new(&file.slot.to_string()), false)?;
                if fs::symlink_metadata(&dest).is_ok()
                    && fs::symlink_metadata(&temp).is_ok()
                    && same_file(&dest, &temp)?
                {
                    if digest(&bounded_read(&dest, LIMIT).map_err(err)?) != file.hash {
                        return Err(format!("Changed file preserved: {}", file.path));
                    }
                    remove.push(dest);
                } else if j.phase == "installed" && fs::symlink_metadata(&dest).is_ok() {
                    return Err(format!("Replaced file preserved: {}", file.path));
                }
            }
        }
        // Persist removal intent; retrying full recovery remains safe if deletion is interrupted.
        j.phase = "incomplete".into();
        save(&path, &j)?;
        for dest in remove {
            check_journal(&j, &g)?;
            let file = j
                .files
                .iter()
                .find(|f| root.join(&f.path) == dest)
                .ok_or("Missing ownership record")?;
            if let Some(current) = owned_destination(root, &stage, file)? {
                fs::remove_file(&current).map_err(err)?;
                sync_parents(&current, root)?;
            }
        }
        for file in &j.files {
            if !file.required_by.iter().any(|r| retained.contains(r)) {
                let temp = destination(&stage, Path::new(&file.slot.to_string()), false)?;
                match fs::remove_file(&temp) {
                    Ok(()) => {
                        sync_parents(&temp, root)?;
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(err(e)),
                }
            }
        }
        j.files
            .retain(|f| f.required_by.iter().any(|r| retained.contains(r)));
        j.roots = retained;
        if j.roots.is_empty() {
            if stage.is_dir() {
                fs::remove_dir(&stage).map_err(err)?;
                sync_parents(&stage, root)?;
            }
            fs::remove_file(&path).map_err(err)?;
            fs::File::open(path.parent().ok_or("Missing journal parent")?)
                .and_then(|f| f.sync_all())
                .map_err(err)?;
            Ok(status_for(None))
        } else {
            j.requirements
                .retain(|_, owners| owners.iter().any(|r| j.roots.contains(r)));
            j.packages.retain(|p| j.requirements.contains_key(p));
            for file in &j.files {
                if owned_destination(root, &stage, file)?.is_none() {
                    return Err("Remaining managed file missing; recover incomplete state.".into());
                }
            }
            j.phase = "installed".into();
            save(&path, &j)?;
            Ok(status_for(Some(j)))
        }
    })
    .await
    .map_err(err)?
}
#[tauri::command]
pub fn open_workshop(app_id: u32, item_id: Option<String>) -> Result<String, String> {
    let g = game(app_id)?;
    let url = match item_id {
        Some(id) => {
            if !g.workshop_items.iter().any(|i| i.published_file_id == id) {
                return Err("Workshop item is not discovered locally.".into());
            }
            format!("steam://url/CommunityFilePage/{id}")
        }
        None => format!("https://steamcommunity.com/app/{app_id}/workshop/"),
    };
    let status = std::process::Command::new("/usr/bin/open")
        .arg(url)
        .status()
        .map_err(err)?;
    if !status.success() {
        return Err("Could not open Steam Workshop.".into());
    }
    Ok("Opened Steam Workshop. Subscribe or unsubscribe there, wait for Steam Downloads, then follow the game's mod activation instructions. Harbor has not verified a subscription or download.".into())
}
