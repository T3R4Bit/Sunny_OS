//! Core's address and this sign-in's token, stored together in the OS keychain. No command returns
//! the token, and it is only ever sent to the address it was saved with. The password is not kept.

use serde::{Deserialize, Serialize};
use url::{Host, Url};

const SERVICE: &str = "dev.sunnyos.desktop";
const ACCOUNT: &str = "core";
/// Kept through sign-out, so this computer is not asked for a one-time code again.
const TRUSTED: &str = "trusted";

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

/// `url` must already be normalised: it is the address the password was just sent to.
pub fn save(url: String, token: String) -> Result<(), String> {
    if !token.starts_with("sos_") {
        return Err("core did not return a sign-in".into());
    }
    let value = serde_json::to_string(&Credentials { url, token })
        .map_err(|e| e.to_string())?;
    entry()?.set_password(&value).map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize)]
struct Trusted {
    url: String,
    value: String,
}

/// The value core gave after a one-time code, only for the address that gave it.
pub fn trusted_for(url: &str) -> Option<String> {
    let raw = keyring::Entry::new(SERVICE, TRUSTED)
        .ok()?
        .get_password()
        .ok()?;
    let saved: Trusted = serde_json::from_str(&raw).ok()?;
    (saved.url == url).then_some(saved.value)
}

pub fn save_trusted(url: &str, value: &str) -> Result<(), String> {
    let saved = Trusted {
        url: url.to_string(),
        value: value.to_string(),
    };
    let raw = serde_json::to_string(&saved).map_err(|e| e.to_string())?;
    keyring::Entry::new(SERVICE, TRUSTED)
        .and_then(|entry| entry.set_password(&raw))
        .map_err(|e| e.to_string())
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
