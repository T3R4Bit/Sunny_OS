//! The single connection to core: REST requests and one WebSocket.

use std::sync::Mutex;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{HeaderValue, AUTHORIZATION};
use tokio_tungstenite::tungstenite::Message;

use crate::credentials::{self, Credentials};

struct Socket {
    task: JoinHandle<()>,
    outbound: UnboundedSender<String>,
}

pub struct Core {
    http: reqwest::Client,
    socket: Mutex<Option<Socket>>,
}

#[derive(Serialize)]
pub struct Reply {
    pub(crate) status: u16,
    pub(crate) body: String,
}

#[derive(Serialize, Clone)]
struct Status {
    open: bool,
    code: u16,
}

fn signed_in() -> Result<Credentials, String> {
    credentials::load().ok_or_else(|| "not signed in".to_string())
}

/// Only core's own API, never another host through a crafted path.
fn checked_path(path: &str) -> Result<&str, String> {
    let clean = path.starts_with("/api/") && !path.contains("..") && !path.contains('\\');
    clean
        .then_some(path)
        .ok_or_else(|| "path is not part of core's API".to_string())
}

impl Core {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(120))
            // A redirect could carry the token elsewhere.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("HTTP client");
        Self {
            http,
            socket: Mutex::new(None),
        }
    }

    pub async fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<String>,
    ) -> Result<Reply, String> {
        let credentials = signed_in()?;
        let method = match method {
            "GET" => reqwest::Method::GET,
            "POST" => reqwest::Method::POST,
            "PUT" => reqwest::Method::PUT,
            "PATCH" => reqwest::Method::PATCH,
            "DELETE" => reqwest::Method::DELETE,
            _ => return Err("method not allowed".into()),
        };
        let url = format!("{}{}", credentials.url, checked_path(path)?);
        let mut request = self
            .http
            .request(method, url)
            .bearer_auth(&credentials.token);
        if let Some(body) = body {
            request = request
                .header("content-type", "application/json")
                .body(body);
        }
        let response = request
            .send()
            .await
            .map_err(|e| format!("core is unreachable: {}", e.without_url()))?;
        let status = response.status().as_u16();
        let body = response
            .text()
            .await
            .map_err(|e| e.without_url().to_string())?;
        Ok(Reply { status, body })
    }

    /// A file from core's API, as bytes.
    pub async fn download(&self, path: &str) -> Result<Vec<u8>, String> {
        let credentials = signed_in()?;
        let url = format!("{}{}", credentials.url, checked_path(path)?);
        let response = self
            .http
            .get(url)
            .bearer_auth(&credentials.token)
            .send()
            .await
            .map_err(|e| format!("core is unreachable: {}", e.without_url()))?;
        if !response.status().is_success() {
            return Err(format!("download failed ({})", response.status()));
        }
        let bytes = response.bytes().await.map_err(|e| e.without_url().to_string())?;
        Ok(bytes.to_vec())
    }

    /// Sends the password to core once and keeps the token it answers with.
    pub async fn sign_in(
        &self,
        address: &str,
        username: &str,
        password: &str,
        code: Option<&str>,
    ) -> Result<(), String> {
        let url = credentials::normalise(address)?;
        let body = serde_json::json!({
            "username": username,
            "password": password,
            "client": "desktop",
            "code": code,
            "trusted": credentials::trusted_for(&url),
        });
        let response = self
            .http
            .post(format!("{url}/api/auth/login"))
            .header("content-type", "application/json")
            .body(body.to_string())
            .send()
            .await
            .map_err(|e| format!("core is unreachable: {}", e.without_url()))?;
        let status = response.status();
        let text = response
            .text()
            .await
            .map_err(|e| e.without_url().to_string())?;
        let reply: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
        if !status.is_success() {
            return Err(match reply["detail"].as_str() {
                Some(detail) => detail.to_string(),
                None => format!("sign-in failed ({status})"),
            });
        }
        if let Some(value) = reply["trusted"].as_str() {
            credentials::save_trusted(&url, value)?;
        }
        let token = reply["token"].as_str().unwrap_or_default().to_string();
        credentials::save(url, token)
    }

    fn replace(&self, next: Option<Socket>) {
        let previous = std::mem::replace(&mut *self.socket.lock().expect("socket lock"), next);
        if let Some(previous) = previous {
            previous.task.abort();
        }
    }
}

#[tauri::command]
pub async fn sign_in(
    core: State<'_, Core>,
    url: String,
    username: String,
    password: String,
    code: Option<String>,
) -> Result<(), String> {
    core.sign_in(&url, &username, &password, code.as_deref())
        .await
}

#[tauri::command]
pub async fn core_request(
    core: State<'_, Core>,
    method: String,
    path: String,
    body: Option<String>,
) -> Result<Reply, String> {
    core.request(&method, &path, body).await
}

#[tauri::command]
pub async fn core_socket_open(app: AppHandle, core: State<'_, Core>) -> Result<(), String> {
    let credentials = signed_in()?;
    let address = format!("{}/api/ws", credentials.url.replacen("http", "ws", 1));
    let mut request = address.into_client_request().map_err(|e| e.to_string())?;
    let header = HeaderValue::from_str(&format!("Bearer {}", credentials.token))
        .map_err(|_| "the stored token is not usable".to_string())?;
    request.headers_mut().insert(AUTHORIZATION, header);

    let (outbound, mut inbox) = unbounded_channel::<String>();
    let task = tauri::async_runtime::spawn(async move {
        let mut code = 1006;
        let attempt = tokio::time::timeout(
            Duration::from_secs(10),
            tokio_tungstenite::connect_async(request),
        );
        if let Ok(Ok((stream, _))) = attempt.await {
            let (mut sink, mut source) = stream.split();
            let _ = app.emit(
                "core://status",
                Status {
                    open: true,
                    code: 0,
                },
            );
            loop {
                tokio::select! {
                    incoming = source.next() => match incoming {
                        Some(Ok(Message::Text(text))) => {
                            let _ = app.emit("core://message", text.as_str());
                        }
                        Some(Ok(Message::Close(frame))) => {
                            code = frame.map_or(1000, |f| f.code.into());
                            break;
                        }
                        Some(Ok(_)) => {}
                        Some(Err(_)) | None => break,
                    },
                    outgoing = inbox.recv() => match outgoing {
                        Some(text) => if sink.send(Message::text(text)).await.is_err() { break },
                        None => break,
                    },
                }
            }
        }
        let _ = app.emit("core://status", Status { open: false, code });
    });
    core.replace(Some(Socket { task, outbound }));
    Ok(())
}

#[tauri::command]
pub fn core_socket_send(core: State<'_, Core>, text: String) {
    if let Some(socket) = core.socket.lock().expect("socket lock").as_ref() {
        let _ = socket.outbound.send(text);
    }
}

#[tauri::command]
pub fn core_socket_close(core: State<'_, Core>) {
    core.replace(None);
}

#[cfg(test)]
mod tests {
    use super::checked_path;

    #[test]
    fn only_api_paths_pass() {
        assert!(checked_path("/api/widgets").is_ok());
        assert!(checked_path("//evil.test/api/").is_err());
        assert!(checked_path("@evil.test/api/").is_err());
        assert!(checked_path("/api/../x").is_err());
    }
}
