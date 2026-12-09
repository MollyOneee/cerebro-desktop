use std::{path::PathBuf, process::Stdio, sync::Mutex, time::Duration};

use futures_util::StreamExt;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::{process::Child, sync::watch};

const USER: &str = "opencode";

#[derive(Clone)]
pub struct Conn {
    base: String,
    password: String,
    http: reqwest::Client,
}

#[derive(Clone)]
pub enum Status {
    Starting,
    Ready(Conn),
    Failed(String),
}

pub struct Engine {
    status: watch::Sender<Status>,
    child: Mutex<Option<Child>>,
}

impl Engine {
    pub fn new() -> Self {
        Self {
            status: watch::channel(Status::Starting).0,
            child: Mutex::new(None),
        }
    }

    pub fn stop(&self) {
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.start_kill();
        }
    }

    async fn conn(&self) -> Result<Conn, String> {
        let mut rx = self.status.subscribe();
        let status = rx
            .wait_for(|s| !matches!(s, Status::Starting))
            .await
            .map_err(|e| e.to_string())?
            .clone();
        match status {
            Status::Ready(conn) => Ok(conn),
            Status::Failed(message) => Err(message),
            Status::Starting => unreachable!(),
        }
    }
}

fn binary(app: &AppHandle) -> Result<PathBuf, String> {
    let name = if cfg!(windows) {
        "opencode.exe"
    } else {
        "opencode"
    };
    let bundled = app
        .path()
        .resource_dir()
        .ok()
        .map(|d| d.join("engine").join(name));
    let local =
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/opencode").join(name));
    // npm on Windows puts only a .cmd shim on PATH; the real binary lives in the package.
    let npm = std::env::var_os("APPDATA").map(|d| {
        PathBuf::from(d)
            .join("npm/node_modules/@opencode/cli/bin")
            .join(name)
    });
    let on_path = std::env::var_os("PATH")
        .into_iter()
        .flat_map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .map(|d| d.join(name));
    std::env::var_os("CEREBRO_ENGINE")
        .map(PathBuf::from)
        .into_iter()
        .chain(bundled)
        .chain(local)
        .chain(on_path)
        .chain(npm)
        .find(|p| p.is_file())
        .ok_or_else(|| {
            "opencode engine not found. Install opencode or set CEREBRO_ENGINE.".to_string()
        })
}

fn secret() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

async fn launch(app: &AppHandle) -> Result<Conn, String> {
    let bin = binary(app)?;
    let workspace = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("workspace");
    std::fs::create_dir_all(&workspace).map_err(|e| e.to_string())?;
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map_err(|e| e.to_string())?
        .port();
    let password = secret()?;
    let child = tokio::process::Command::new(bin)
        .args([
            "serve",
            "--hostname",
            "127.0.0.1",
            "--port",
            &port.to_string(),
        ])
        .current_dir(&workspace)
        .env("OPENCODE_PASSWORD", &password)
        .env("OPENCODE_CONFIG_CONTENT", config())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("failed to start engine: {e}"))?;
    *app.state::<Engine>().child.lock().unwrap() = Some(child);

    let conn = Conn {
        base: format!("http://127.0.0.1:{port}"),
        password,
        http: reqwest::Client::new(),
    };
    for _ in 0..150 {
        let probe = conn
            .http
            .get(format!("{}/api/session/active", conn.base))
            .basic_auth(USER, Some(&conn.password))
            .timeout(Duration::from_secs(2))
            .send()
            .await;
        if probe.is_ok_and(|r| r.status().is_success()) {
            return Ok(conn);
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    Err("engine did not respond in time".into())
}

async fn events(app: AppHandle, conn: Conn) {
    loop {
        let response = conn
            .http
            .get(format!("{}/api/event", conn.base))
            .basic_auth(USER, Some(&conn.password))
            .send()
            .await;
        if let Ok(response) = response {
            let mut stream = response.bytes_stream();
            let mut buffer: Vec<u8> = Vec::new();
            while let Some(Ok(chunk)) = stream.next().await {
                buffer.extend_from_slice(&chunk);
                while let Some(end) = buffer.windows(2).position(|w| w == b"\n\n") {
                    let block: Vec<u8> = buffer.drain(..end + 2).collect();
                    let data = String::from_utf8_lossy(&block)
                        .lines()
                        .filter_map(|l| l.strip_prefix("data:"))
                        .map(str::trim_start)
                        .collect::<Vec<_>>()
                        .join("\n");
                    if let Ok(event) = serde_json::from_str::<Value>(&data) {
                        let _ = app.emit("engine-event", event);
                    }
                }
            }
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}

pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let engine = app.state::<Engine>();
        match launch(&app).await {
            Ok(conn) => {
                engine.status.send_replace(Status::Ready(conn.clone()));
                events(app.clone(), conn).await;
            }
            Err(message) => {
                engine.status.send_replace(Status::Failed(message));
            }
        }
    });
}

// The engine drops MiniMax's explicit effort levels, so these models would show no effort control.
fn config() -> String {
    if let Ok(content) = std::env::var("OPENCODE_CONFIG_CONTENT") {
        return content;
    }
    let variants: Vec<_> = ["low", "medium", "high", "xhigh", "max"]
        .iter()
        .map(|effort| {
            serde_json::json!({
                "id": effort,
                "settings": { "thinking": { "type": "adaptive" }, "effort": effort },
            })
        })
        .collect();
    let models: serde_json::Map<_, _> = ["MiniMax-M4", "MiniMax-M3.1-Flash", "MiniMax-M3.1-Flash-Preview"]
        .iter()
        .map(|model| (model.to_string(), serde_json::json!({ "variants": variants })))
        .collect();
    let providers: serde_json::Map<_, _> = [
        "minimax",
        "minimax-coding-plan",
        "minimax-cn",
        "minimax-cn-coding-plan",
    ]
    .iter()
    .map(|provider| (provider.to_string(), serde_json::json!({ "models": models })))
    .collect();
    serde_json::json!({ "providers": providers }).to_string()
}

#[tauri::command]
pub async fn engine_request(
    engine: tauri::State<'_, Engine>,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    if !path.starts_with("/api/") {
        return Err("invalid path".into());
    }
    let conn = engine.conn().await?;
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let request = conn
        .http
        .request(method, format!("{}{}", conn.base, path))
        .basic_auth(USER, Some(&conn.password));
    let request = match body {
        Some(body) => request.json(&body),
        None => request,
    };
    let response = request.send().await.map_err(|e| e.to_string())?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let message = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| v.get("message").and_then(Value::as_str).map(str::to_string))
            .unwrap_or(text);
        return Err(format!("{}: {}", status.as_u16(), message));
    }
    Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
}
