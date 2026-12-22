use axum::{
    extract::State,
    http::{header, StatusCode},
    response::IntoResponse,
    Json,
};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

#[derive(Clone)]
pub struct RobloxState {
    http: reqwest::Client,
    cache: Arc<RwLock<Option<(Value, Instant)>>>,
}

impl RobloxState {
    pub fn new(http: reqwest::Client) -> Self {
        Self {
            http,
            cache: Arc::new(RwLock::new(None)),
        }
    }
}

pub async fn get_launcher() -> impl IntoResponse {
    let url = std::env::var("WEBBLOX_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| s.starts_with("https://"));
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({ "launcherUrl": url })),
    )
}

pub async fn get_covers(State(state): State<RobloxState>) -> impl IntoResponse {
    if let Some((cached, exp)) = state.cache.read().await.as_ref() {
        if *exp > Instant::now() {
            return (
                StatusCode::OK,
                [(header::CACHE_CONTROL, "public, max-age=60")],
                Json(json!({ "covers": cached })),
            );
        }
    }

    let url = "https://thumbnails.roblox.com/v1/places/gameicons?placeIds=920587237,2753915549,4924922222,189707,286090429,606849621&returnPolicy=PlaceHolder&size=256x256&format=Png&isCircular=false";
    let mut covers = serde_json::Map::new();
    if let Ok(res) = state.http.get(url).timeout(Duration::from_millis(3500)).send().await {
        if let Ok(payload) = res.json::<Value>().await {
            if let Some(arr) = payload.get("data").and_then(|d| d.as_array()) {
                for item in arr {
                    let id = item.get("targetId").and_then(|v| v.as_u64()).map(|n| n.to_string());
                    let img = item.get("imageUrl").and_then(|v| v.as_str());
                    let ok = item.get("state").and_then(|v| v.as_str()) == Some("Completed");
                    if let (Some(id), Some(img), true) = (id, img, ok) {
                        if img.starts_with("https://") && img.contains(".rbxcdn.com/") {
                            covers.insert(id, Value::String(img.to_string()));
                        }
                    }
                }
            }
        }
    }

    let val = Value::Object(covers);
    let ttl = if val.as_object().map(|m| !m.is_empty()).unwrap_or(false) {
        Duration::from_secs(3600)
    } else {
        Duration::from_secs(60)
    };
    *state.cache.write().await = Some((val.clone(), Instant::now() + ttl));

    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, "public, max-age=60")],
        Json(json!({ "covers": val })),
    )
}
