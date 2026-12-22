use axum::{
    body::Body,
    extract::{Path as AxumPath, Request, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use std::net::IpAddr;
use std::path::PathBuf;
use tokio::fs;
use url::Url;

#[derive(Clone)]
pub struct DynamoState {
    pub http: reqwest::Client,
    pub dist_dir: PathBuf,
}

fn is_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_unspecified()
        }
        IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified() || v6.is_unique_local(),
    }
}

fn mime_for(path: &str) -> &'static str {
    if path.ends_with(".mjs") || path.ends_with(".js") {
        "text/javascript; charset=utf-8"
    } else if path.ends_with(".wasm") {
        "application/wasm"
    } else if path.ends_with(".json") {
        "application/json; charset=utf-8"
    } else if path.ends_with(".html") {
        "text/html; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

/// Serves `/dynamo/<file>` static bundles with `Service-Worker-Allowed: /dynamo/`.
pub async fn serve_dynamo_asset(
    State(state): State<DynamoState>,
    AxumPath(file): AxumPath<String>,
) -> Response {
    if file.is_empty() || file.contains("..") || file.contains('\\') {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let full = state.dist_dir.join(&file);
    match fs::read(&full).await {
        Ok(bytes) => {
            let cache = if file == "sw.js" {
                "no-cache"
            } else {
                "public, max-age=3600, stale-while-revalidate=86400"
            };
            (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, HeaderValue::from_static(mime_for(&file))),
                    (header::CACHE_CONTROL, HeaderValue::from_static(cache)),
                    (
                        HeaderName::from_static("service-worker-allowed"),
                        HeaderValue::from_static("/dynamo/"),
                    ),
                ],
                bytes,
            )
                .into_response()
        }
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

/// High-speed HTTP/2-pooled Rust relay for Dynamo (`/dynamo/r`).
pub async fn dynamo_relay(State(state): State<DynamoState>, req: Request) -> Response {
    let target_raw = req
        .headers()
        .get("x-dynamo-url")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    let Some(target_raw) = target_raw else {
        return (StatusCode::BAD_REQUEST, "Missing x-dynamo-url").into_response();
    };

    let Ok(target) = Url::parse(&target_raw) else {
        return (StatusCode::BAD_REQUEST, "Invalid target URL").into_response();
    };
    if !matches!(target.scheme(), "http" | "https") {
        return (StatusCode::FORBIDDEN, "Unsupported scheme").into_response();
    }
    let Some(host) = target.host_str() else {
        return (StatusCode::BAD_REQUEST, "Missing host").into_response();
    };
    if host == "localhost" || host.ends_with(".local") {
        return (StatusCode::FORBIDDEN, "Private host blocked").into_response();
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_private_ip(ip) {
            return (StatusCode::FORBIDDEN, "Private IP blocked").into_response();
        }
    }

    let method = req.method().clone();
    let mut out_headers = HeaderMap::new();
    for (k, v) in req.headers() {
        let name = k.as_str();
        if matches!(
            name,
            "host" | "connection" | "x-dynamo-url" | "cookie" | "origin" | "referer"
        ) {
            continue;
        }
        out_headers.insert(k.clone(), v.clone());
    }

    let body_bytes = match axum::body::to_bytes(req.into_body(), 16 * 1024 * 1024).await {
        Ok(b) => b,
        Err(_) => return StatusCode::PAYLOAD_TOO_LARGE.into_response(),
    };

    let mut builder = state.http.request(method, target.as_str()).headers(out_headers);
    if !body_bytes.is_empty() {
        builder = builder.body(body_bytes);
    }

    match builder.send().await {
        Ok(up) => {
            let status = up.status();
            let mut resp_headers = HeaderMap::new();
            for (k, v) in up.headers() {
                if matches!(k.as_str(), "transfer-encoding" | "connection") {
                    continue;
                }
                resp_headers.append(k.clone(), v.clone());
            }
            let stream = up.bytes_stream();
            let mut resp = Response::new(Body::from_stream(stream));
            *resp.status_mut() = status;
            *resp.headers_mut() = resp_headers;
            resp
        }
        Err(_) => (StatusCode::BAD_GATEWAY, "Upstream relay error").into_response(),
    }
}
