use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderValue, Request, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use dashmap::DashMap;
use std::collections::HashSet;
use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Clone)]
struct IpBucket {
    burst_count: u32,
    burst_start: Instant,
    min_count: u32,
    min_start: Instant,
    strikes: u8,
    jailed_until: Option<Instant>,
}

#[derive(Clone)]
pub struct WafState {
    disabled: bool,
    buckets: Arc<DashMap<String, IpBucket>>,
    blocked_ips: Arc<HashSet<IpAddr>>,
    blocked_cidrs_v4: Arc<Vec<(u32, u32)>>,
    global_hits: Arc<AtomicU64>,
    global_window_start: Arc<std::sync::Mutex<Instant>>,
    global_rps_limit: u64,
    in_flight: Arc<tokio::sync::Semaphore>,
}

fn parse_cidr_v4(line: &str) -> Option<(u32, u32)> {
    let (ip_str, prefix_str) = line.split_once('/')?;
    let ip: Ipv4Addr = ip_str.trim().parse().ok()?;
    let prefix: u32 = prefix_str.trim().parse().ok()?;
    if prefix > 32 {
        return None;
    }
    let mask = if prefix == 0 { 0 } else { !0u32 << (32 - prefix) };
    Some((u32::from(ip) & mask, mask))
}

fn load_blocklists() -> (HashSet<IpAddr>, Vec<(u32, u32)>) {
    let mut ips = HashSet::new();
    let mut cidrs = Vec::new();
    let dir = Path::new("api/waf-data");
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Ok(content) = std::fs::read_to_string(entry.path()) {
                for raw in content.lines() {
                    let line = raw
                        .split(['#', ';'])
                        .next()
                        .unwrap_or("")
                        .split_whitespace()
                        .next()
                        .unwrap_or("")
                        .trim();
                    if line.is_empty() {
                        continue;
                    }
                    if line.contains('/') {
                        if let Some(c) = parse_cidr_v4(line) {
                            cidrs.push(c);
                        }
                    } else if let Ok(ip) = line.parse::<IpAddr>() {
                        ips.insert(ip);
                    }
                }
            }
        }
    }
    (ips, cidrs)
}

impl WafState {
    pub fn new() -> Self {
        let disabled = std::env::var("WAF_DISABLE").map(|v| v == "1").unwrap_or(false);
        let max_concurrent: usize = std::env::var("WAF_MAX_CONCURRENT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(512);
        let global_rps_limit: u64 = std::env::var("WAF_GLOBAL_RPS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(2000);

        let (blocked_ips, blocked_cidrs_v4) = load_blocklists();
        if !disabled {
            println!(
                "[waf-rs] loaded {} blocked IPs and {} IPv4 CIDRs (max_concurrent={max_concurrent}, global_rps={global_rps_limit})",
                blocked_ips.len(),
                blocked_cidrs_v4.len()
            );
        }

        Self {
            disabled,
            buckets: Arc::new(DashMap::new()),
            blocked_ips: Arc::new(blocked_ips),
            blocked_cidrs_v4: Arc::new(blocked_cidrs_v4),
            global_hits: Arc::new(AtomicU64::new(0)),
            global_window_start: Arc::new(std::sync::Mutex::new(Instant::now())),
            global_rps_limit,
            in_flight: Arc::new(tokio::sync::Semaphore::new(max_concurrent)),
        }
    }

    fn is_bad_ip(&self, ip_str: &str) -> bool {
        let Ok(ip) = ip_str.parse::<IpAddr>() else {
            return false;
        };
        if ip.is_loopback() {
            return false;
        }
        if self.blocked_ips.contains(&ip) {
            return true;
        }
        if let IpAddr::V4(v4) = ip {
            if v4.is_private() || v4.is_link_local() {
                return false;
            }
            let n = u32::from(v4);
            for &(net, mask) in self.blocked_cidrs_v4.iter() {
                if (n & mask) == net {
                    return true;
                }
            }
        }
        false
    }

    fn under_global_flood(&self) -> bool {
        let now = Instant::now();
        if let Ok(mut start) = self.global_window_start.try_lock() {
            if now.duration_since(*start) >= Duration::from_secs(1) {
                *start = now;
                self.global_hits.store(1, Ordering::Relaxed);
                return false;
            }
        }
        self.global_hits.fetch_add(1, Ordering::Relaxed) > self.global_rps_limit
    }

    /// Returns Ok(()) if allowed, or Err((StatusCode, reason)) if blocked/rate-limited.
    pub fn check_ip(&self, ip: &str, burst_limit: u32, min_limit: u32) -> Result<(), (StatusCode, &'static str)> {
        if self.disabled {
            return Ok(());
        }
        if self.is_bad_ip(ip) {
            return Err((StatusCode::FORBIDDEN, "Blocked network"));
        }

        let now = Instant::now();
        if self.buckets.len() > 50_000 {
            self.buckets.retain(|_, b| now.duration_since(b.min_start) < Duration::from_secs(600));
        }

        let mut entry = self.buckets.entry(ip.to_string()).or_insert(IpBucket {
            burst_count: 0,
            burst_start: now,
            min_count: 0,
            min_start: now,
            strikes: 0,
            jailed_until: None,
        });

        if let Some(until) = entry.jailed_until {
            if until > now {
                return Err((StatusCode::FORBIDDEN, "Temporarily banned for flooding"));
            }
            entry.jailed_until = None;
            entry.strikes = 0;
        }

        if now.duration_since(entry.burst_start) >= Duration::from_secs(5) {
            entry.burst_count = 0;
            entry.burst_start = now;
        }
        if now.duration_since(entry.min_start) >= Duration::from_secs(60) {
            entry.min_count = 0;
            entry.min_start = now;
        }

        entry.burst_count += 1;
        entry.min_count += 1;

        if entry.burst_count > burst_limit || entry.min_count > min_limit {
            entry.strikes = entry.strikes.saturating_add(1);
            if entry.strikes >= 3 {
                // Auto-jail repeat flooders for 10 minutes
                entry.jailed_until = Some(now + Duration::from_secs(600));
                return Err((StatusCode::FORBIDDEN, "Temporarily banned for flooding"));
            }
            return Err((StatusCode::TOO_MANY_REQUESTS, "Rate limit exceeded"));
        }

        Ok(())
    }
}

pub async fn waf_middleware(
    State(waf): State<WafState>,
    req: Request<Body>,
    next: Next,
) -> Response {
    // Shed excess concurrent load immediately to prevent OOM/CPU starvation
    let Ok(_permit) = waf.in_flight.clone().try_acquire_owned() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            [(header::RETRY_AFTER, "5"), (header::CACHE_CONTROL, "no-store")],
            r#"{"error":"Server busy, try again shortly"}"#,
        )
            .into_response();
    };

    if !waf.disabled {
        if waf.under_global_flood() {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                [(header::RETRY_AFTER, "10"), (header::CACHE_CONTROL, "no-store")],
                r#"{"error":"Under heavy load, please retry"}"#,
            )
                .into_response();
        }

        let ip = req
            .headers()
            .get("cf-connecting-ip")
            .or_else(|| req.headers().get("x-real-ip"))
            .or_else(|| req.headers().get("x-forwarded-for"))
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.split(',').next())
            .map(str::trim)
            .unwrap_or("127.0.0.1");

        let path = req.uri().path();
        let (burst, per_min) = if path.starts_with("/api/") {
            (40, 240)
        } else if path.starts_with("/dynamo/r") {
            (120, 900)
        } else {
            (200, 1800)
        };

        if let Err((status, reason)) = waf.check_ip(ip, burst, per_min) {
            let body = format!(r#"{{"error":"{reason}"}}"#);
            return (
                status,
                [
                    (header::CONTENT_TYPE, "application/json; charset=utf-8"),
                    (header::CACHE_CONTROL, "no-store"),
                    (header::RETRY_AFTER, "60"),
                ],
                body,
            )
                .into_response();
        }
    }

    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::X_FRAME_OPTIONS,
        HeaderValue::from_static("SAMEORIGIN"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    resp
}
