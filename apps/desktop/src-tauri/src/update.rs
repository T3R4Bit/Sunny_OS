//! Updates from core. GitHub builds and signs the installer, core serves it, and this app checks
//! the signature against the key below before running it.

use ring::signature::{UnparsedPublicKey, ED25519};
use serde::Serialize;
use tauri::{AppHandle, State};

use crate::connection::Core;

/// The public half of the release signing key. The private half is a GitHub secret.
const PUBLIC_KEY: [u8; 32] = [166, 57, 76, 176, 178, 6, 0, 71, 173, 232, 73, 65, 114, 103, 58, 93, 80, 21, 98, 184, 112, 174, 50, 147, 189, 12, 8, 239, 23, 158, 123, 141];

#[derive(Serialize)]
pub struct UpdateStatus {
    current: String,
    available: Option<String>,
}

fn numbers(version: &str) -> Vec<u64> {
    version.split('.').map(|part| part.parse().unwrap_or(0)).collect()
}

fn newer(candidate: &str, current: &str) -> bool {
    numbers(candidate) > numbers(current)
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(text.get(i..i + 2)?, 16).ok())
        .collect()
}

fn signed(bytes: &[u8], signature: &str) -> bool {
    unhex(signature).is_some_and(|sig| {
        UnparsedPublicKey::new(&ED25519, PUBLIC_KEY)
            .verify(bytes, &sig)
            .is_ok()
    })
}

async fn offered(core: &Core) -> Result<(Option<String>, String), String> {
    let reply = core.request("GET", "/api/desktop/update", None).await?;
    if reply.status != 200 {
        return Err(format!("update check failed ({})", reply.status));
    }
    let body: serde_json::Value = serde_json::from_str(&reply.body).unwrap_or_default();
    let version = body["version"].as_str().map(str::to_string);
    let signature = body["signature"].as_str().unwrap_or_default().to_string();
    Ok((version, signature))
}

#[tauri::command]
pub async fn update_check(app: AppHandle, core: State<'_, Core>) -> Result<UpdateStatus, String> {
    let current = app.package_info().version.to_string();
    let (version, _) = offered(&core).await?;
    let available = version.filter(|v| newer(v, &current));
    Ok(UpdateStatus { current, available })
}

/// Downloads, checks the signature, starts the installer and closes this app.
#[tauri::command]
pub async fn update_install(app: AppHandle, core: State<'_, Core>) -> Result<(), String> {
    let current = app.package_info().version.to_string();
    let (version, signature) = offered(&core).await?;
    let version = version
        .filter(|v| newer(v, &current))
        .ok_or("no newer version")?;
    let bytes = core.download("/api/desktop/installer").await?;
    if !signed(&bytes, &signature) {
        return Err("the installer's signature does not match; not installed".into());
    }
    let path = std::env::temp_dir().join(format!("sunny-os-setup-{version}.exe"));
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    // /P: progress only, no questions. /R: open the app again afterwards.
    std::process::Command::new(&path)
        .args(["/P", "/R"])
        .spawn()
        .map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions_by_number() {
        assert!(newer("0.1.10", "0.1.9"));
        assert!(newer("0.1.1", "0.1.0"));
        assert!(!newer("0.1.0", "0.1.0"));
        assert!(!newer("0.0.9", "0.1.0"));
    }

    #[test]
    fn accepts_only_the_release_key() {
        let sig = "6f0145624d28c0ab6848dd4831127b62b4c92067db921a5a8c46ac8e182727109d9b64944dad12ec66f84ffd7a3a6a33088f89df1e31d7a5f8c4a50dc7165107";
        assert!(signed(b"sunny-os update test", sig));
        assert!(!signed(b"sunny-os update tesT", sig));
        assert!(!signed(b"sunny-os update test", "zz"));
    }
}
