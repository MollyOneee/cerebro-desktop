use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
struct AuthToken {
    name: String,
}

#[tauri::command]
pub async fn voice_token(key: String) -> Result<String, String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("Enter a Gemini API key".into());
    }

    let response = reqwest::Client::new()
        .post("https://generativelanguage.googleapis.com/v1alpha/auth_tokens")
        .header("x-goog-api-key", key)
        .json(&json!({ "uses": 1 }))
        .send()
        .await
        .map_err(|_| "Couldn't reach Gemini".to_string())?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let message = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|value| {
                value
                    .pointer("/error/message")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .unwrap_or_else(|| "Gemini rejected the API key".to_string());
        return Err(message);
    }

    serde_json::from_str::<AuthToken>(&text)
        .map(|token| token.name)
        .map_err(|_| "Gemini returned an invalid voice token".to_string())
}
