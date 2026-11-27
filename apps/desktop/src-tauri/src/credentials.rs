//! Core's address and this device's token, stored together in the OS keychain. No command returns
//! the token, and it is only ever sent to the address it was saved with.

use serde::{Deserialize, Serialize};
use url::{Host, Url};

const SERVICE: &str = "dev.parhelion.desktop";
const ACCOUNT: &str = "core";

#[derive(Serialize, Deserialize, Clone)]
pub struct Credentials {
    pub url: String,
    pub token: String,
}

#[derive(Serialize)]
pub struct Status {
    configured: bool,
    url: String,
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
}

pub fn load() -> Option<Credentials> {
    let raw = entry().ok()?.get_password().ok()?;
    serde_json::from_str(&raw).ok()
}

/// HTTPS anywhere; plain HTTP only on this machine or inside the tailnet's address range.
pub fn normalise(address: &str) -> Result<String, String> {
    let url = Url::parse(address.trim()).map_err(|_| "that is not a web address".to_string())?;
    let host = url.host().ok_or("the address has no host")?;
    let private = match host {
        Host::Domain(name) => name == "localhost",
        Host::Ipv4(ip) => {
            ip.is_loopback() || (ip.octets()[0] == 100 && ip.octets()[1] & 0xc0 == 64)
        }
        Host::Ipv6(ip) => ip.is_loopback(),
    };
    match url.scheme() {
        "https" => {}
        "http" if private => {}
        _ => return Err("use https (plain http only for localhost or a tailnet address)".into()),
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("the address must not contain credentials".into());
    }
    Ok(url.origin().ascii_serialization())
}

#[tauri::command]
pub fn credentials_status() -> Status {
    match load() {
        Some(c) => Status {
            configured: true,
            url: c.url,
        },
        None => Status {
            configured: false,
            url: String::new(),
        },
    }
}

#[tauri::command]
pub fn save_credentials(url: String, token: String) -> Result<(), String> {
    let token = token.trim().to_string();
    if !token.starts_with("phl_") {
        return Err("that is not a Parhelion device token".into());
    }
    let value = serde_json::to_string(&Credentials {
        url: normalise(&url)?,
        token,
    })
    .map_err(|e| e.to_string())?;
    entry()?.set_password(&value).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn clear_credentials() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::normalise;

    #[test]
    fn accepts_https_and_private_http_only() {
        assert_eq!(
            normalise("https://core.example.ts.net/x").unwrap(),
            "https://core.example.ts.net"
        );
        assert!(normalise("http://127.0.0.1:8787").is_ok());
        assert!(normalise("http://100.101.102.103:8787").is_ok());
        assert!(normalise("http://100.1.2.3").is_err());
        assert!(normalise("http://192.168.1.4").is_err());
        assert!(normalise("http://core.example.com").is_err());
        assert!(normalise("https://user:pw@core.example.com").is_err());
        assert!(normalise("file:///etc/passwd").is_err());
    }
}
