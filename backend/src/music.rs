use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use base64::Engine;
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::fs;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::sync::RwLock;
use url::Url;

const TIDAL_CLIENT_ID: &str = "txNoH4kkV41MfH25";
const TIDAL_CLIENT_SECRET: &str = "dQjy0MinCEvxi1O4UmxvxWnDjt4cgHBPw8ll6nYBk98=";
const SC_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const CACHE_TTL: Duration = Duration::from_secs(15 * 60);

const ALLOWED_ART_HOSTS: &[&str] = &[
    "resources.tidal.com",
    "cdn-images.dzcdn.net",
    "i.ytimg.com",
    "static.qobuz.com",
    "i1.sndcdn.com",
    "i2.sndcdn.com",
    "i3.sndcdn.com",
    "i4.sndcdn.com",
];

const ALLOWED_ART_SUFFIXES: &[&str] = &[
    ".tidal.com",
    ".sndcdn.com",
    ".googleusercontent.com",
    ".scdn.co",
];

#[derive(Clone, Serialize, Deserialize)]
pub struct MusicTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub artwork: String,
    pub duration: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub explicit: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub isrc: Option<String>,
    pub source: String,
}

#[derive(Clone, Serialize)]
pub struct BrowseRows {
    pub tracks: Vec<MusicTrack>,
    pub featured: Vec<MusicTrack>,
}

#[derive(Clone)]
pub struct MusicState {
    http: reqwest::Client,
    tidal_token: Arc<RwLock<Option<(String, Instant)>>>,
    sc_client_id: Arc<RwLock<Option<(String, Instant)>>>,
    browse_cache: Arc<DashMap<String, (BrowseRows, Instant)>>,
    search_cache: Arc<DashMap<String, (Vec<MusicTrack>, Instant)>>,
    audio_cache_dir: PathBuf,
}

impl MusicState {
    pub fn new(http: reqwest::Client) -> Self {
        Self {
            http,
            tidal_token: Arc::new(RwLock::new(None)),
            sc_client_id: Arc::new(RwLock::new(None)),
            browse_cache: Arc::new(DashMap::new()),
            search_cache: Arc::new(DashMap::new()),
            audio_cache_dir: std::env::temp_dir().join("abstract-rs-music-cache"),
        }
    }

    async fn get_tidal_token(&self) -> Result<String, String> {
        if let Some((tok, exp)) = self.tidal_token.read().await.as_ref() {
            if *exp > Instant::now() {
                return Ok(tok.clone());
            }
        }
        let cid = std::env::var("TIDAL_CLIENT_ID").unwrap_or_else(|_| TIDAL_CLIENT_ID.to_string());
        let sec = std::env::var("TIDAL_CLIENT_SECRET").unwrap_or_else(|_| TIDAL_CLIENT_SECRET.to_string());
        let basic = base64::engine::general_purpose::STANDARD.encode(format!("{cid}:{sec}"));

        let res = self
            .http
            .post("https://auth.tidal.com/v1/oauth2/token")
            .header(header::AUTHORIZATION, format!("Basic {basic}"))
            .form(&[
                ("client_id", cid.as_str()),
                ("client_secret", sec.as_str()),
                ("grant_type", "client_credentials"),
            ])
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|e| e.to_string())?;

        if !res.status().is_success() {
            return Err(format!("Tidal token HTTP {}", res.status()));
        }
        let data: Value = res.json().await.map_err(|e| e.to_string())?;
        let token = data
            .get("access_token")
            .and_then(|v| v.as_str())
            .ok_or("Missing access_token")?
            .to_string();
        let ttl = data.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(3600).saturating_sub(60);
        *self.tidal_token.write().await = Some((token.clone(), Instant::now() + Duration::from_secs(ttl)));
        Ok(token)
    }

    async fn tidal_get(&self, path: &str, params: &[(&str, String)]) -> Result<Value, String> {
        let token = self.get_tidal_token().await?;
        let country = std::env::var("TIDAL_COUNTRY").unwrap_or_else(|_| "US".to_string());
        let mut url = Url::parse(&format!("https://api.tidal.com{path}")).map_err(|e| e.to_string())?;
        {
            let mut pairs = url.query_pairs_mut();
            pairs.append_pair("countryCode", &country);
            for (k, v) in params {
                pairs.append_pair(k, v);
            }
        }
        let res = self
            .http
            .get(url)
            .bearer_auth(token)
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("Tidal HTTP {}", res.status()));
        }
        res.json::<Value>().await.map_err(|e| e.to_string())
    }

    async fn get_sc_client_id(&self) -> Result<String, String> {
        if let Ok(env_id) = std::env::var("SOUNDCLOUD_CLIENT_ID") {
            if !env_id.trim().is_empty() {
                return Ok(env_id.trim().to_string());
            }
        }
        if let Some((cid, exp)) = self.sc_client_id.read().await.as_ref() {
            if *exp > Instant::now() {
                return Ok(cid.clone());
            }
        }
        let html = self
            .http
            .get("https://soundcloud.com/")
            .header(header::USER_AGENT, SC_UA)
            .timeout(Duration::from_secs(6))
            .send()
            .await
            .map_err(|e| e.to_string())?
            .text()
            .await
            .map_err(|e| e.to_string())?;

        let mut asset_urls = Vec::new();
        for part in html.split("src=\"https://a-v2.").skip(1) {
            if let Some(end) = part.find('"') {
                let candidate = format!("https://a-v2.{}", &part[..end]);
                if candidate.ends_with(".js") {
                    asset_urls.push(candidate);
                }
            }
        }
        asset_urls.reverse();

        for js_url in asset_urls.into_iter().take(6) {
            if let Ok(resp) = self
                .http
                .get(&js_url)
                .header(header::USER_AGENT, SC_UA)
                .timeout(Duration::from_secs(6))
                .send()
                .await
            {
                if let Ok(js) = resp.text().await {
                    if let Some(cid) = extract_sc_client_id(&js) {
                        *self.sc_client_id.write().await =
                            Some((cid.clone(), Instant::now() + Duration::from_secs(3600)));
                        return Ok(cid);
                    }
                }
            }
        }
        Err("Could not extract SoundCloud client_id".into())
    }

    async fn resolve_soundcloud_file(
        &self,
        artist: &str,
        title: &str,
        duration: Option<u64>,
    ) -> Result<(PathBuf, &'static str), String> {
        let cid = self.get_sc_client_id().await?;
        let query = format!("{artist} {title}").trim().to_string();
        if query.is_empty() {
            return Err("Missing artist/title".into());
        }

        let mut url = Url::parse("https://api-v2.soundcloud.com/search/tracks").unwrap();
        url.query_pairs_mut()
            .append_pair("q", &query)
            .append_pair("limit", "10")
            .append_pair("client_id", &cid);

        let data: Value = self
            .http
            .get(url)
            .header(header::USER_AGENT, SC_UA)
            .header(header::ORIGIN, "https://soundcloud.com")
            .header(header::REFERER, "https://soundcloud.com/")
            .timeout(Duration::from_secs(6))
            .send()
            .await
            .map_err(|e| e.to_string())?
            .json()
            .await
            .map_err(|e| e.to_string())?;

        let items = data
            .get("collection")
            .and_then(|v| v.as_array())
            .ok_or("No SoundCloud results")?;

        let mut best: Option<&Value> = None;
        let mut best_score = i64::MIN;
        for item in items {
            let dur_s = item.get("duration").and_then(|v| v.as_u64()).unwrap_or(0) / 1000;
            let policy = item.get("policy").and_then(|v| v.as_str()).unwrap_or("");
            let transcodings = item
                .pointer("/media/transcodings")
                .and_then(|v| v.as_array())
                .map(|a| a.len())
                .unwrap_or(0);
            if transcodings == 0 {
                continue;
            }
            let mut score: i64 = if policy != "SNIP" && dur_s >= 45 { 80 } else { -60 };
            if let Some(want) = duration {
                let diff = dur_s.abs_diff(want);
                if diff <= 5 {
                    score += 30;
                } else if diff <= 15 {
                    score += 15;
                }
            }
            if score > best_score {
                best_score = score;
                best = Some(item);
            }
        }

        let track = best.ok_or("No playable SoundCloud match")?;
        let track_id = track.get("id").and_then(|v| v.as_u64()).ok_or("Missing SC track id")?;
        let auth = track.get("track_authorization").and_then(|v| v.as_str()).unwrap_or("");
        let transcodings = track
            .pointer("/media/transcodings")
            .and_then(|v| v.as_array())
            .ok_or("Missing transcodings")?;

        let tc = transcodings
            .iter()
            .find(|t| t.get("preset").and_then(|v| v.as_str()) == Some("aac_160k"))
            .or_else(|| {
                transcodings.iter().find(|t| {
                    t.pointer("/format/mime_type")
                        .and_then(|v| v.as_str())
                        .map(|m| m.contains("mp4"))
                        .unwrap_or(false)
                })
            })
            .or_else(|| transcodings.first())
            .ok_or("No transcoding")?;

        let tc_url = tc.get("url").and_then(|v| v.as_str()).ok_or("Missing transcoding url")?;
        let sep = if tc_url.contains('?') { '&' } else { '?' };
        let resolve_url = format!("{tc_url}{sep}client_id={cid}&track_authorization={auth}");
        let resolved: Value = self
            .http
            .get(&resolve_url)
            .header(header::USER_AGENT, SC_UA)
            .timeout(Duration::from_secs(6))
            .send()
            .await
            .map_err(|e| e.to_string())?
            .json()
            .await
            .map_err(|e| e.to_string())?;
        let m3u8_url = resolved.get("url").and_then(|v| v.as_str()).ok_or("Missing stream url")?;

        let final_path = self.audio_cache_dir.join(format!("sc-{track_id}.m4a"));
        if fs::metadata(&final_path).await.map(|m| m.len() > 0).unwrap_or(false) {
            return Ok((final_path, "audio/mp4"));
        }

        let m3u8 = self
            .http
            .get(m3u8_url)
            .header(header::USER_AGENT, SC_UA)
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| e.to_string())?
            .text()
            .await
            .map_err(|e| e.to_string())?;

        let mut seg_urls = Vec::new();
        for line in m3u8.lines().map(str::trim) {
            if let Some(rest) = line.strip_prefix("#EXT-X-MAP:URI=\"") {
                if let Some(u) = rest.strip_suffix('"') {
                    seg_urls.push(u.to_string());
                }
            } else if !line.is_empty() && !line.starts_with('#') && line.starts_with("http") {
                seg_urls.push(line.to_string());
            }
        }
        if seg_urls.is_empty() {
            return Err("Empty HLS playlist".into());
        }

        // Fetch segments concurrently in Tokio
        let mut handles = Vec::with_capacity(seg_urls.len());
        let sem = Arc::new(tokio::sync::Semaphore::new(8));
        for u in seg_urls {
            let client = self.http.clone();
            let permit = sem.clone();
            handles.push(tokio::spawn(async move {
                let _p = permit.acquire().await.map_err(|e| e.to_string())?;
                let bytes = client
                    .get(&u)
                    .header(header::USER_AGENT, SC_UA)
                    .timeout(Duration::from_secs(15))
                    .send()
                    .await
                    .map_err(|e| e.to_string())?
                    .bytes()
                    .await
                    .map_err(|e| e.to_string())?;
                Ok::<bytes::Bytes, String>(bytes)
            }));
        }

        let mut out = Vec::new();
        for h in handles {
            let chunk = h.await.map_err(|e| e.to_string())??;
            out.extend_from_slice(&chunk);
        }

        let _ = fs::create_dir_all(&self.audio_cache_dir).await;
        let tmp = self.audio_cache_dir.join(format!("sc-{track_id}.tmp.m4a"));
        fs::write(&tmp, &out).await.map_err(|e| e.to_string())?;
        fs::rename(&tmp, &final_path).await.map_err(|e| e.to_string())?;

        Ok((final_path, "audio/mp4"))
    }
}

fn extract_sc_client_id(js: &str) -> Option<String> {
    for needle in ["client_id:\"", "client_id:\'", "client_id=\"", "client_id=\'", "client_id: \""] {
        if let Some(pos) = js.find(needle) {
            let rest = &js[pos + needle.len()..];
            let quote = needle.chars().last().unwrap();
            if let Some(end) = rest.find(quote) {
                let candidate = &rest[..end];
                if (20..=40).contains(&candidate.len())
                    && candidate.chars().all(|c| c.is_ascii_alphanumeric())
                {
                    return Some(candidate.to_string());
                }
            }
        }
    }
    None
}

fn playlist_uuid(genre: &str) -> &'static str {
    match genre {
        "pop" => "36ea71a8-445e-41a4-82ab-6628c581535d",
        "hiphop" => "406948b1-a8d4-493d-9672-90df47580540",
        "indie" => "13f9d6c8-58e6-4869-8d9b-000d0ff95f0b",
        "rock" => "94fe2b9b-096d-4b39-8129-d5b8e774e9b3",
        "rnb" => "3dd419f2-ab69-4c94-b418-9e8f7595c684",
        "latin" => "e4d5a592-5957-421c-8106-a28616a5feff",
        "electronic" => "4261748a-4287-4758-aaab-6d5be3e99e52",
        "kpop" => "ef02ddf5-f1c3-46cb-8110-8cdc797fce82",
        "chill" => "f2e0f969-2e48-49bc-b03f-9354ad50fe14",
        _ => "edf3b7d2-cb42-41d7-93c0-afa2a395521b",
    }
}

fn parse_tidal_tracks(val: &Value) -> Vec<MusicTrack> {
    let Some(items) = val.get("items").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|t| {
            let id = t.get("id")?.as_u64()?.to_string();
            let title = t.get("title")?.as_str()?.to_string();
            let artist = t
                .get("artists")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.get("name").and_then(|n| n.as_str()))
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .filter(|s| !s.is_empty())
                .or_else(|| t.pointer("/artist/name").and_then(|v| v.as_str()).map(String::from))
                .unwrap_or_else(|| "Unknown Artist".into());
            let album = t
                .pointer("/album/title")
                .and_then(|v| v.as_str())
                .unwrap_or("Tidal")
                .to_string();
            let artwork = t
                .pointer("/album/cover")
                .and_then(|v| v.as_str())
                .map(|c| format!("https://resources.tidal.com/images/{}/640x640.jpg", c.replace('-', "/")))
                .unwrap_or_default();
            let duration = t.get("duration").and_then(|v| v.as_u64()).unwrap_or(0);
            let explicit = t.get("explicit").and_then(|v| v.as_bool());
            let isrc = t.get("isrc").and_then(|v| v.as_str()).map(String::from);
            Some(MusicTrack {
                id,
                title,
                artist,
                album,
                artwork,
                duration,
                explicit,
                isrc,
                source: "tidal".into(),
            })
        })
        .collect()
}

pub async fn library() -> impl IntoResponse {
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({
            "configured": true,
            "status": "ready",
            "source": "tidal",
            "engine": "rust"
        })),
    )
}

#[derive(Deserialize)]
pub struct BrowseQuery {
    genre: Option<String>,
}

pub async fn browse(State(state): State<MusicState>, Query(q): Query<BrowseQuery>) -> Response {
    let genre = q.genre.unwrap_or_else(|| "hits".into()).to_lowercase();
    if let Some(hit) = state.browse_cache.get(&genre) {
        if hit.1 > Instant::now() {
            return (StatusCode::OK, Json(json!({ "rows": hit.0 }))).into_response();
        }
    }

    let uuid = playlist_uuid(&genre);
    let tracks = match state
        .tidal_get(&format!("/v1/playlists/{uuid}/tracks"), &[("limit", "30".into())])
        .await
    {
        Ok(val) => parse_tidal_tracks(&val),
        Err(_) => Vec::new(),
    };

    if tracks.is_empty() {
        return (StatusCode::BAD_GATEWAY, Json(json!({ "error": "Music browse failed" }))).into_response();
    }

    let featured = tracks.iter().take(12).cloned().collect();
    let rows = BrowseRows { tracks, featured };
    state.browse_cache.insert(genre, (rows.clone(), Instant::now() + CACHE_TTL));
    (StatusCode::OK, Json(json!({ "rows": rows }))).into_response()
}

#[derive(Deserialize)]
pub struct SearchQuery {
    q: Option<String>,
    limit: Option<u32>,
}

pub async fn search(State(state): State<MusicState>, Query(q): Query<SearchQuery>) -> Response {
    let term = q.q.unwrap_or_default().trim().to_string();
    if term.is_empty() {
        return (StatusCode::OK, Json(json!({ "items": [] }))).into_response();
    }
    let limit = q.limit.unwrap_or(28).clamp(1, 50);
    let key = format!("{}:{limit}", term.to_lowercase());
    if let Some(hit) = state.search_cache.get(&key) {
        if hit.1 > Instant::now() {
            return (StatusCode::OK, Json(json!({ "items": hit.0 }))).into_response();
        }
    }

    let items = match state
        .tidal_get("/v1/search/tracks", &[("query", term.clone()), ("limit", limit.to_string())])
        .await
    {
        Ok(val) => parse_tidal_tracks(&val),
        Err(_) => Vec::new(),
    };

    state.search_cache.insert(key, (items.clone(), Instant::now() + CACHE_TTL));
    (StatusCode::OK, Json(json!({ "items": items }))).into_response()
}

#[derive(Deserialize)]
pub struct ArtQuery {
    u: Option<String>,
}

pub async fn art(State(state): State<MusicState>, Query(q): Query<ArtQuery>) -> Response {
    let raw = q.u.unwrap_or_default();
    let Ok(url) = Url::parse(&raw) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Invalid artwork URL" }))).into_response();
    };
    let host = url.host_str().unwrap_or("").to_lowercase();
    let allowed = url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && (ALLOWED_ART_HOSTS.contains(&host.as_str())
            || ALLOWED_ART_SUFFIXES.iter().any(|s| host.ends_with(s)));
    if !allowed {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Invalid artwork URL" }))).into_response();
    }

    match state.http.get(url).timeout(Duration::from_secs(10)).send().await {
        Ok(up) if up.status().is_success() => {
            let ct = up
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("image/jpeg")
                .to_string();
            if !ct.starts_with("image/") {
                return (StatusCode::BAD_GATEWAY, Json(json!({ "error": "Artwork unavailable" }))).into_response();
            }
            let stream = up.bytes_stream();
            let mut resp = Response::new(Body::from_stream(stream));
            *resp.status_mut() = StatusCode::OK;
            let h = resp.headers_mut();
            if let Ok(v) = HeaderValue::from_str(&ct) {
                h.insert(header::CONTENT_TYPE, v);
            }
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=3600"));
            h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
            resp
        }
        _ => (StatusCode::BAD_GATEWAY, Json(json!({ "error": "Artwork unavailable" }))).into_response(),
    }
}

#[derive(Deserialize)]
pub struct StreamQuery {
    id: Option<String>,
    title: Option<String>,
    artist: Option<String>,
    duration: Option<u64>,
}

pub async fn stream(
    State(state): State<MusicState>,
    headers: HeaderMap,
    Query(q): Query<StreamQuery>,
) -> Response {
    if q.id.as_deref().unwrap_or("").is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Missing track ID" }))).into_response();
    }

    let artist = q.artist.as_deref().unwrap_or("");
    let title = q.title.as_deref().unwrap_or("");
    let (file_path, mime) = match state.resolve_soundcloud_file(artist, title, q.duration).await {
        Ok(v) => v,
        Err(err) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": "Audio stream unavailable", "detail": err })),
            )
                .into_response();
        }
    };

    let Ok(mut file) = fs::File::open(&file_path).await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let Ok(meta) = file.metadata().await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let size = meta.len();

    let range_hdr = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    if let Some(range) = range_hdr.and_then(|r| r.strip_prefix("bytes=")) {
        let mut parts = range.splitn(2, '-');
        let start = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
        let end = parts
            .next()
            .and_then(|s| s.parse::<u64>().ok())
            .map(|e| e.min(size.saturating_sub(1)))
            .unwrap_or_else(|| size.saturating_sub(1));
        if start >= size || end < start {
            return (
                StatusCode::RANGE_NOT_SATISFIABLE,
                [(header::CONTENT_RANGE, format!("bytes */{size}"))],
            )
                .into_response();
        }
        let len = end - start + 1;
        if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
        let mut buf = vec![0u8; len as usize];
        if file.read_exact(&mut buf).await.is_err() {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
        return (
            StatusCode::PARTIAL_CONTENT,
            [
                (header::CONTENT_TYPE, mime.to_string()),
                (header::ACCEPT_RANGES, "bytes".into()),
                (header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}")),
                (header::CONTENT_LENGTH, len.to_string()),
                (header::CACHE_CONTROL, "no-store".into()),
                (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".into()),
            ],
            buf,
        )
            .into_response();
    }

    match fs::read(&file_path).await {
        Ok(bytes) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, mime.to_string()),
                (header::ACCEPT_RANGES, "bytes".into()),
                (header::CONTENT_LENGTH, size.to_string()),
                (header::CACHE_CONTROL, "no-store".into()),
                (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".into()),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
