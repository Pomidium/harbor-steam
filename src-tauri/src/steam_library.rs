use serde::Serialize;
use std::{collections::HashSet, fs, io::Read, path::{Component, Path, PathBuf}};

#[derive(Clone, Serialize)]
pub struct LibraryDiscovery {
    pub games: Vec<InstalledGame>,
    pub warnings: Vec<String>,
}
#[derive(Clone, Serialize)]
pub struct InstalledGame {
    pub app_id: u32,
    pub name: String,
    pub install_path: String,
    pub steamapps_path: String,
    pub workshop_items: Vec<WorkshopItem>,
}
#[derive(Clone, Serialize)]
pub struct WorkshopItem {
    pub published_file_id: String,
    pub path: String,
}

// Steam KeyValues files are nested pairs, not JSON. Keep their tree structure so
// identically named fields in unrelated sections cannot masquerade as AppState.
#[derive(Debug)]
enum Value { Text(String), Object(Vec<(String, Value)>) }
impl Value {
    fn field(&self, key: &str) -> Option<&Value> {
        match self { Self::Object(fields) => fields.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v), _ => None }
    }
    fn text(&self) -> Option<&str> { if let Self::Text(s) = self { Some(s) } else { None } }
}
#[derive(PartialEq)]
enum Token { Text(String), Open, Close }
fn parse(path: &Path) -> Result<Value, String> {
    let mut bytes = Vec::new();
    fs::File::open(path).map_err(|e| e.to_string())?.take(8 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() > 8 * 1024 * 1024 { return Err("Steam metadata exceeds 8 MiB".into()); }
    let input = String::from_utf8(bytes).map_err(|e| e.to_string())?;
    let mut chars = input.trim_start_matches('\u{feff}').chars().peekable();
    let mut tokens = Vec::new();
    while let Some(c) = chars.next() {
        if c.is_whitespace() { continue; }
        if c == '/' && chars.peek() == Some(&'/') {
            for c in chars.by_ref() { if c == '\n' { break; } }
            continue;
        }
        match c {
            '{' => tokens.push(Token::Open),
            '}' => tokens.push(Token::Close),
            '"' => {
                let mut s = String::new();
                let mut closed = false;
                while let Some(c) = chars.next() {
                    if c == '"' { closed = true; break; }
                    if c == '\\' {
                        match chars.next() {
                            Some('"') => s.push('"'), Some('\\') => s.push('\\'),
                            Some(c) => { s.push('\\'); s.push(c); },
                            None => return Err("Unfinished KeyValues escape".into()),
                        }
                    } else { s.push(c); }
                }
                if !closed { return Err("Unfinished KeyValues string".into()); }
                tokens.push(Token::Text(s));
            }
            _ => {
                let mut s = String::from(c);
                while chars.peek().is_some_and(|c| !c.is_whitespace() && *c != '{' && *c != '}') { s.push(chars.next().unwrap()); }
                tokens.push(Token::Text(s));
            }
        }
    }
    fn object(tokens: &[Token], i: &mut usize, depth: usize) -> Result<Value, String> {
        if depth > 32 { return Err("Steam metadata nesting exceeds limit".into()); }
        let mut fields = Vec::new();
        while *i < tokens.len() {
            if tokens[*i] == Token::Close {
                if depth == 0 { return Err("Unexpected closing brace".into()); }
                *i += 1;
                return Ok(Value::Object(fields));
            }
            let key = match &tokens[*i] { Token::Text(s) => s.clone(), _ => return Err("Expected KeyValues key".into()) };
            *i += 1;
            let value = match tokens.get(*i) {
                Some(Token::Text(s)) => { *i += 1; Value::Text(s.clone()) },
                Some(Token::Open) => { *i += 1; object(tokens, i, depth + 1)? },
                _ => return Err("Expected KeyValues value".into()),
            };
            fields.push((key, value));
        }
        if depth != 0 { return Err("Unclosed KeyValues object".into()); }
        Ok(Value::Object(fields))
    }
    object(&tokens, &mut 0, 0)
}
fn field<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value.field(key).and_then(Value::text).ok_or_else(|| format!("Missing {key}"))
}
fn numeric_id(s: &str) -> bool { !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit()) && s.parse::<u64>().is_ok_and(|n| n > 0) }
fn contained_dir(root: &Path, child: &Path) -> Result<PathBuf, String> {
    let resolved = child.canonicalize().map_err(|e| e.to_string())?;
    if !resolved.is_dir() || resolved == root || !resolved.starts_with(root) {
        return Err("Directory escapes its Steam library boundary".into());
    }
    Ok(resolved)
}
fn workshop(steamapps: &Path, app_id: u32, warnings: &mut Vec<String>) -> Vec<WorkshopItem> {
    let root = steamapps.join("workshop/content").join(app_id.to_string());
    let root = match root.canonicalize() {
        Ok(path) if path.is_dir() && path != steamapps && path.starts_with(steamapps) => path,
        Ok(_) => { warnings.push(format!("Workshop {app_id}: directory escapes its Steam library boundary or is not a directory")); return Vec::new(); },
        Err(e) => {
            // Only an absent path is empty. Permission errors and dangling
            // leaf links are unavailable data, not an empty healthy inventory.
            if e.kind() == std::io::ErrorKind::NotFound
                && fs::symlink_metadata(&root).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
                return Vec::new();
            }
            warnings.push(format!("Workshop {app_id}: {e}"));
            return Vec::new();
        }
    };
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(e) => { warnings.push(format!("Workshop {app_id}: {e}")); return Vec::new(); }
    };
    let mut items = Vec::new();
    for entry in entries {
        let entry = match entry { Ok(e) => e, Err(e) => { warnings.push(e.to_string()); continue; } };
        let id = entry.file_name().to_string_lossy().into_owned();
        if !numeric_id(&id) { continue; }
        match contained_dir(&root, &entry.path()) {
            Ok(path) => items.push(WorkshopItem { published_file_id: id, path: path.to_string_lossy().into_owned() }),
            Err(e) => warnings.push(format!("Workshop item {id}: {e}")),
        }
    }
    items.sort_by(|a, b| a.published_file_id.cmp(&b.published_file_id));
    items
}
fn game(path: &Path, steamapps: &Path, warnings: &mut Vec<String>) -> Result<Option<InstalledGame>, String> {
    let parsed = parse(path)?;
    let state = parsed.field("AppState").ok_or("Missing AppState")?;
    let app_id = field(state, "appid")?.parse::<u32>().map_err(|_| "Invalid app ID")?;
    if app_id == 0 || path.file_name().and_then(|s| s.to_str()) != Some(format!("appmanifest_{app_id}.acf").as_str()) { return Err("Manifest app ID does not match filename".into()); }
    let flags = field(state, "StateFlags")?.parse::<u64>().map_err(|_| "Invalid installation state")?;
    if flags & 4 == 0 { return Ok(None); }
    let dir = field(state, "installdir")?;
    // Steam's installdir is a single leaf; reject traversal even when the final
    // canonical path happens to land inside the library again.
    if dir.is_empty() || dir.contains(['/', '\\']) || !matches!(Path::new(dir).components().next(), Some(Component::Normal(_))) { return Err("Invalid game directory name".into()); }
    let common = contained_dir(steamapps, &steamapps.join("common"))?;
    let install = contained_dir(&common, &common.join(dir))?;
    let name = field(state, "name")?.to_owned();
    Ok(Some(InstalledGame { app_id, name, install_path: install.to_string_lossy().into_owned(), steamapps_path: steamapps.to_string_lossy().into_owned(), workshop_items: workshop(steamapps, app_id, warnings) }))
}

pub fn discover() -> Result<LibraryDiscovery, String> {
    let home = std::env::var_os("HOME").ok_or("Home directory is unavailable")?;
    let default = PathBuf::from(home).join("Library/Application Support/Steam");
    let mut result = LibraryDiscovery { games: Vec::new(), warnings: Vec::new() };
    let mut libraries = vec![default.clone()];
    let config = default.join("steamapps/libraryfolders.vdf");
    match parse(&config) {
        Ok(tree) => match tree.field("libraryfolders") {
            Some(Value::Object(entries)) => for (index, value) in entries {
                if index.parse::<u32>().is_err() { continue; }
                // Legacy Steam stored a path directly; modern Steam nests it.
                if let Some(path) = value.text().or_else(|| value.field("path").and_then(Value::text)) {
                    if Path::new(path).is_absolute() { libraries.push(PathBuf::from(path)); }
                    else { result.warnings.push(format!("Ignored non-absolute Steam library {index}")); }
                } else {
                    result.warnings.push(format!("Steam library {index} has no valid path field"));
                }
            },
            _ => result.warnings.push("Steam library list has no libraryfolders object".into()),
        },
        Err(e) => result.warnings.push(format!("Additional Steam libraries could not be read: {e}")),
    }
    let mut seen_libraries = HashSet::new();
    let mut seen_apps = HashSet::new();
    for library in libraries {
        let steamapps = match library.join("steamapps").canonicalize() {
            Ok(path) => path,
            Err(e) => { result.warnings.push(format!("Steam library {} unavailable: {e}", library.display())); continue; }
        };
        if !seen_libraries.insert(steamapps.clone()) { continue; }
        let entries = match fs::read_dir(&steamapps) {
            Ok(entries) => entries,
            Err(e) => { result.warnings.push(format!("Steam library {} unreadable: {e}", steamapps.display())); continue; }
        };
        let mut manifests = Vec::new();
        for entry in entries {
            match entry {
                Ok(entry) => {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    if name.starts_with("appmanifest_") && name.ends_with(".acf") {
                        match entry.path().canonicalize() {
                            Ok(path) if path.parent() == Some(steamapps.as_path()) && path.is_file() => manifests.push(path),
                            _ => result.warnings.push(format!("Ignored invalid or escaping Steam manifest {name}")),
                        }
                    }
                },
                Err(e) => result.warnings.push(format!("Steam library entry unreadable: {e}")),
            }
        }
        manifests.sort();
        for manifest in manifests {
            match game(&manifest, &steamapps, &mut result.warnings) {
                Ok(Some(game)) if seen_apps.insert(game.app_id) => result.games.push(game),
                Ok(Some(game)) => result.warnings.push(format!("App {} exists in multiple libraries; using the first valid installation", game.app_id)),
                Ok(None) => {},
                Err(e) => result.warnings.push(format!("{}: {e}", manifest.display())),
            }
        }
    }
    result.games.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.app_id.cmp(&b.app_id)));
    Ok(result)
}
