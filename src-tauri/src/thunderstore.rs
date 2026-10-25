//! Public provider metadata only. Authentication, game writes and launching live elsewhere.
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    io::Read,
    process::{Command, Stdio},
};

#[derive(Clone, Serialize)]
pub struct Community {
    pub slug: String,
    pub name: String,
    pub steam_app_ids: Vec<u32>,
    pub loader: String,
    pub exe_names: Vec<String>,
}
#[derive(Clone, Serialize)]
pub struct LoaderPackage {
    pub package_id: String,
    pub root_folder: String,
    pub loader: String,
}
#[derive(Clone, Serialize)]
pub struct Ecosystem {
    pub communities: Vec<Community>,
    pub loaders: Vec<LoaderPackage>,
}
#[derive(Clone, Serialize)]
pub struct PackageVersion {
    pub full_name: String,
    pub version_number: String,
    pub dependencies: Vec<String>,
    pub download_url: String,
    pub description: String,
    pub file_size: u64,
}
#[derive(Clone, Serialize)]
pub struct Package {
    pub full_name: String,
    pub name: String,
    pub owner: String,
    pub description: String,
    pub deprecated: bool,
    pub versions: Vec<PackageVersion>,
}

pub fn valid_component(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 160
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}
// Historical provider namespaces include periods (for example Loading...).
// Package identity is not a community slug or an archive-root name: retain the
// literal spelling while excluding URL delimiters, escapes and dot segments.
fn valid_package_component(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 160
        && value.bytes().any(|c| c.is_ascii_alphanumeric())
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
}

pub fn valid_package_id(value: &str) -> bool {
    value.split_once('-').is_some_and(|(owner, name)| {
        valid_package_component(owner) && valid_package_component(name)
    })
}

fn text<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("Thunderstore response is missing {key}."))
}
fn json(url: &str) -> Result<Value, String> {
    // No redirect following: only the fixed provider endpoint is contacted. A bounded
    // reader also covers chunked responses where Content-Length cannot enforce a cap.
    const LIMIT: u64 = 64 * 1024 * 1024;
    let mut child = Command::new("/usr/bin/curl")
        .args([
            "--fail",
            "--silent",
            "--compressed",
            "--proto",
            "=https",
            "--tlsv1.2",
            "--connect-timeout",
            "15",
            "--max-time",
            "120",
            "--max-filesize",
            "67108864",
            url,
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not contact Thunderstore: {e}"))?;
    let mut bytes = Vec::new();
    let read = child
        .stdout
        .take()
        .ok_or("Missing download stream.")?
        .take(LIMIT + 1)
        .read_to_end(&mut bytes);
    if read.is_err() || bytes.len() as u64 > LIMIT {
        let _ = child.kill();
        let _ = child.wait();
        return Err(
            "Thunderstore catalog exceeded the download limit or could not be read.".into(),
        );
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(format!(
            "Thunderstore request failed ({status}). Check your connection and try again."
        ));
    }
    serde_json::from_slice(&bytes)
        .map_err(|e| format!("Thunderstore returned an unreadable catalog: {e}"))
}
fn steam_ids(value: &Value) -> Vec<u32> {
    value
        .get("distributions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|v| v.get("platform").and_then(Value::as_str) == Some("steam"))
        .filter_map(|v| v.get("identifier")?.as_str()?.parse::<u32>().ok())
        .filter(|id| *id > 0)
        .collect()
}
fn slug_from_index(index: &str) -> Option<&str> {
    let slug = index
        .strip_prefix("https://thunderstore.io/c/")?
        .strip_suffix("/api/v1/package-listing-index/")?;
    valid_component(slug).then_some(slug)
}

pub fn ecosystem() -> Result<Ecosystem, String> {
    let data = json("https://thunderstore.io/api/experimental/schema/dev/latest/")?;
    let games = data
        .get("games")
        .and_then(Value::as_object)
        .ok_or("Thunderstore game mapping is unavailable.")?;
    let source = data
        .get("communities")
        .and_then(Value::as_object)
        .ok_or("Thunderstore communities are unavailable.")?;
    let mut communities = BTreeMap::<String, Community>::new();
    for (slug, entry) in source {
        if !valid_component(slug) {
            continue;
        }
        communities.insert(
            slug.clone(),
            Community {
                slug: slug.clone(),
                name: text(entry, "displayName")?.into(),
                steam_app_ids: vec![],
                loader: "unknown".into(),
                exe_names: vec![],
            },
        );
    }
    for (key, game) in games {
        let ids = steam_ids(game);
        // Some communities have no r2modman adapter. Keep the provider's exact-key
        // association, but never infer an executable or a supported loader for them.
        if let Some(community) = communities.get_mut(key) {
            community.steam_app_ids.extend(&ids);
        }
        for adapter in game
            .get("r2modman")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let Some(slug) = adapter
                .get("packageIndex")
                .and_then(Value::as_str)
                .and_then(slug_from_index)
            else {
                continue;
            };
            let community = communities.entry(slug.into()).or_insert_with(|| Community {
                slug: slug.into(),
                name: game
                    .get("meta")
                    .and_then(|v| v.get("displayName"))
                    .and_then(Value::as_str)
                    .unwrap_or(slug)
                    .into(),
                steam_app_ids: vec![],
                loader: "unknown".into(),
                exe_names: vec![],
            });
            // Server adapters must not turn a client game into an automatic target.
            if adapter.get("gameInstanceType").and_then(Value::as_str) != Some("game") {
                continue;
            }
            community.steam_app_ids.extend(steam_ids(adapter));
            let loader = adapter
                .get("packageLoader")
                .and_then(Value::as_str)
                .unwrap_or("unknown");
            if community.loader == "unknown" {
                community.loader = loader.into();
            } else if community.loader != loader {
                community.loader = "ambiguous".into();
            }
            community.exe_names.extend(
                adapter
                    .get("exeNames")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(str::to_owned),
            );
        }
    }
    for community in communities.values_mut() {
        community.steam_app_ids.sort_unstable();
        community.steam_app_ids.dedup();
        community.exe_names.sort();
        community.exe_names.dedup();
    }
    let mut loaders = Vec::new();
    for entry in data
        .get("modloaderPackages")
        .and_then(Value::as_array)
        .ok_or("Thunderstore loader metadata is unavailable.")?
    {
        let package_id = text(entry, "packageId")?;
        let root_folder = text(entry, "rootFolder")?;
        // This is one archive-root component, never a path supplied by the service.
        if !valid_package_id(package_id)
            || (!root_folder.is_empty() && !valid_component(root_folder))
        {
            continue;
        }
        loaders.push(LoaderPackage {
            package_id: package_id.into(),
            root_folder: root_folder.into(),
            loader: text(entry, "loader")?.into(),
        });
    }
    Ok(Ecosystem {
        communities: communities.into_values().collect(),
        loaders,
    })
}

pub fn packages(community: &str) -> Result<Vec<Package>, String> {
    if !valid_component(community) {
        return Err("Invalid Thunderstore community.".into());
    }
    let data = json(&format!(
        "https://thunderstore.io/c/{community}/api/v1/package/"
    ))?;
    let mut packages = Vec::new();
    let mut identities = BTreeSet::new();
    for entry in data
        .as_array()
        .ok_or("Thunderstore package list is unavailable.")?
    {
        let owner = text(entry, "owner")?;
        let name = text(entry, "name")?;
        if !valid_package_component(owner) || !valid_package_component(name) {
            return Err(format!(
                "Invalid package identity from Thunderstore: {owner:?}/{name:?}."
            ));
        }
        let full_name = format!("{owner}-{name}");
        if text(entry, "full_name")? != full_name || !identities.insert(full_name.clone()) {
            return Err("Ambiguous package identity from Thunderstore.".into());
        }
        let mut versions = Vec::new();
        let mut version_ids = BTreeSet::new();
        for version in entry
            .get("versions")
            .and_then(Value::as_array)
            .ok_or("Package has no version list.")?
        {
            if version.get("is_active").and_then(Value::as_bool) != Some(true) {
                continue;
            }
            let number = text(version, "version_number")?;
            let parts: Vec<_> = number.split('.').collect();
            if parts.len() != 3
                || parts
                    .iter()
                    .any(|s| s.is_empty() || s.len() > 10 || !s.bytes().all(|c| c.is_ascii_digit()))
            {
                return Err("Invalid package version from Thunderstore.".into());
            }
            let version_id = format!("{full_name}-{number}");
            if text(version, "full_name")? != version_id || !version_ids.insert(version_id.clone())
            {
                return Err("Ambiguous package version from Thunderstore.".into());
            }
            let dependencies = version
                .get("dependencies")
                .and_then(Value::as_array)
                .ok_or("Package dependency list is unavailable.")?
                .iter()
                .map(|v| {
                    v.as_str()
                        .map(str::to_owned)
                        .ok_or("Invalid package dependency.".to_string())
                })
                .collect::<Result<Vec<_>, _>>()?;
            versions.push(PackageVersion {
                full_name: version_id,
                version_number: number.into(),
                dependencies,
                download_url: format!(
                    "https://thunderstore.io/package/download/{owner}/{name}/{number}/"
                ),
                description: text(version, "description")?.into(),
                file_size: version
                    .get("file_size")
                    .and_then(Value::as_u64)
                    .ok_or("Package size is unavailable.")?,
            });
        }
        packages.push(Package {
            full_name,
            name: name.into(),
            owner: owner.into(),
            description: versions
                .first()
                .map(|v| v.description.clone())
                .unwrap_or_default(),
            deprecated: entry
                .get("is_deprecated")
                .and_then(Value::as_bool)
                .unwrap_or(true),
            versions,
        });
    }
    Ok(packages)
}

pub fn resolve(packages: &[Package], requested: &[String]) -> Result<Vec<PackageVersion>, String> {
    if requested.is_empty() {
        return Err("Choose at least one package version.".into());
    }
    let mut index = BTreeMap::new();
    for package in packages {
        for version in &package.versions {
            if version.full_name != format!("{}-{}", package.full_name, version.version_number)
                || index
                    .insert(
                        version.full_name.as_str(),
                        (package.full_name.as_str(), version),
                    )
                    .is_some()
            {
                return Err("Ambiguous catalog version identity.".into());
            }
        }
    }
    struct Walk<'a> {
        index: BTreeMap<&'a str, (&'a str, &'a PackageVersion)>,
        selected: BTreeMap<&'a str, &'a str>,
        visiting: BTreeSet<&'a str>,
        done: BTreeSet<&'a str>,
        result: Vec<PackageVersion>,
    }
    impl<'a> Walk<'a> {
        fn visit(&mut self, id: &str) -> Result<(), String> {
            let &(package, version) = self.index.get(id).ok_or_else(|| {
                format!("Required package version {id} is not available in this community.")
            })?;
            let id = version.full_name.as_str();
            if let Some(previous) = self.selected.insert(package, id) {
                if previous != id {
                    return Err(format!("Conflicting versions required: {previous} and {id}. Choose compatible packages."));
                }
            }
            if self.done.contains(id) {
                return Ok(());
            }
            if !self.visiting.insert(id) {
                return Err(format!("Dependency cycle at {id}."));
            }
            if self.selected.len() > 256 {
                return Err("Dependency plan exceeds 256 packages.".into());
            }
            for dependency in &version.dependencies {
                self.visit(dependency)?;
            }
            self.visiting.remove(id);
            self.done.insert(id);
            self.result.push(version.clone());
            Ok(())
        }
    }
    let mut walk = Walk {
        index,
        selected: BTreeMap::new(),
        visiting: BTreeSet::new(),
        done: BTreeSet::new(),
        result: vec![],
    };
    for id in requested {
        walk.visit(id)?;
    }
    Ok(walk.result)
}
