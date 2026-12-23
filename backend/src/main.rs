mod dynamo;
mod music;
mod roblox;
mod waf;

use axum::{
    http::{header, HeaderValue, StatusCode},
    middleware,
    response::{IntoResponse, Response},
    routing::{any, get, post},
    Json, Router,
};
use serde_json::json;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;
use tokio::fs;
use tower_http::compression::{CompressionLayer, CompressionLevel};
use tower_http::services::{ServeDir, ServeFile};

async fn health() -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "engine": "rust",
            "apis": ["health", "telemetry/filters", "music", "roblox", "dynamo"]
        })),
    )
}

async fn filter_telemetry() -> impl IntoResponse {
    (
        StatusCode::NO_CONTENT,
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
    )
}

async fn serve_hashed_asset(
    axum::extract::Path(name): axum::extract::Path<String>,
) -> Response {
    if name.contains("..") || name.contains('/') || name.contains('\\') {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let path = PathBuf::from("dist").join("assets").join(&name);
    let mime = if name.ends_with(".js") || name.ends_with(".mjs") {
        "text/javascript; charset=utf-8"
    } else if name.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if name.ends_with(".svg") {
        "image/svg+xml"
    } else if name.ends_with(".woff2") {
        "font/woff2"
    } else if name.ends_with(".png") {
        "image/png"
    } else {
        "application/octet-stream"
    };
    match fs::read(&path).await {
        Ok(bytes) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, HeaderValue::from_static(mime)),
                (
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("public, max-age=31536000, immutable"),
                ),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

#[tokio::main]
async fn main() {
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8080);

    let http = reqwest::Client::builder()
        .pool_max_idle_per_host(32)
        .pool_idle_timeout(Duration::from_secs(90))
        .tcp_nodelay(true)
        .build()
        .expect("Failed to initialize HTTP client");

    let waf_state = waf::WafState::new();
    let music_state = music::MusicState::new(http.clone());
    let roblox_state = roblox::RobloxState::new(http.clone());

    let dynamo_dist = if PathBuf::from("dist/dynamo").exists() {
        PathBuf::from("dist/dynamo")
    } else {
        PathBuf::from("node_modules/dynamo-proxy/dist")
    };
    let dynamo_state = dynamo::DynamoState {
        http: http.clone(),
        dist_dir: dynamo_dist,
    };

    let music_router = Router::new()
        .route("/api/music/library", get(music::library))
        .route("/api/music/source", get(music::library))
        .route("/api/music/browse", get(music::browse))
        .route("/api/music/search", get(music::search))
        .route("/api/music/art", get(music::art))
        .route("/api/music/stream", get(music::stream))
        .with_state(music_state);

    let roblox_router = Router::new()
        .route("/api/roblox", get(roblox::get_launcher))
        .route("/api/roblox/covers", get(roblox::get_covers))
        .with_state(roblox_state);

    let dynamo_router = Router::new()
        .route("/dynamo/r", any(dynamo::dynamo_relay))
        .route("/dynamo/{file}", get(dynamo::serve_dynamo_asset))
        .with_state(dynamo_state);

    let spa_service = ServeDir::new("dist").fallback(ServeFile::new("dist/index.html"));

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/telemetry/filters", post(filter_telemetry))
        .route("/assets/{name}", get(serve_hashed_asset))
        .merge(music_router)
        .merge(roblox_router)
        .merge(dynamo_router)
        .fallback_service(spa_service)
        .layer(axum::extract::DefaultBodyLimit::max(256 * 1024))
        .layer(middleware::from_fn_with_state(waf_state, waf::waf_middleware))
        .layer(
            CompressionLayer::new()
                .br(true)
                .gzip(true)
                .quality(CompressionLevel::Fastest),
        );

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!("abstract rust server listening on http://localhost:{port}");
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind port");
    axum::serve(listener, app).await.expect("Server error");
}
