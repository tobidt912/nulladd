// src/proxy.rs
use crate::ca::CaManager;
use crate::filter::{FilterDecision, FilterEngine};
use crate::stats::{EventKind, StatsStore};
use crate::youtube;
use rustls::pki_types::ServerName;
use rustls::{ClientConfig, RootCertStore};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;
use tokio_rustls::{TlsAcceptor, TlsConnector};

const MAX_HEAD_BYTES: usize = 64 * 1024;
const MAX_SCRUB_BODY_BYTES: usize = 16 * 1024 * 1024;

pub struct ProxyShared {
    pub filter: Arc<FilterEngine>,
    pub stats: Arc<StatsStore>,
    pub ca: Arc<CaManager>,
    pub youtube_mitm_enabled: AtomicBool,
    pub ca_trusted: AtomicBool,
    pub tls_connector: TlsConnector,
}

impl ProxyShared {
    pub fn new(
        filter: Arc<FilterEngine>,
        stats: Arc<StatsStore>,
        ca: Arc<CaManager>,
        youtube_mitm_enabled: bool,
        ca_trusted: bool,
    ) -> Self {
        let mut root_store = RootCertStore::empty();
        root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());

        #[allow(deprecated)]
        let mut client_cfg = ClientConfig::builder()
            .with_root_certificates(root_store)
            .with_no_client_auth();
        client_cfg.alpn_protocols = vec![b"http/1.1".to_vec()];

        Self {
            filter,
            stats,
            ca,
            youtube_mitm_enabled: AtomicBool::new(youtube_mitm_enabled),
            ca_trusted: AtomicBool::new(ca_trusted),
            tls_connector: TlsConnector::from(Arc::new(client_cfg)),
        }
    }

    pub fn should_mitm_host(&self, host: &str) -> bool {
        if !self.youtube_mitm_enabled.load(Ordering::Relaxed)
            || !self.ca_trusted.load(Ordering::Relaxed)
        {
            return false;
        }
        let h = host.trim().to_ascii_lowercase();
        h == "www.youtube.com"
            || h == "m.youtube.com"
            || h == "music.youtube.com"
            || h == "youtubei.googleapis.com"
    }
}

pub async fn run_proxy_server(
    port: u16,
    shared: Arc<ProxyShared>,
    mut shutdown_rx: watch::Receiver<bool>,
) -> Result<(), String> {
    let addr = format!("127.0.0.1:{port}");
    let listener = TcpListener::bind(&addr)
        .await
        .map_err(|e| format!("Không bind được cổng {addr}: {e}"))?;

    shared
        .stats
        .record_info("PROXY", &format!("Đang lắng nghe tại {addr}"));

    loop {
        tokio::select! {
            _ = shutdown_rx.changed() => {
                if *shutdown_rx.borrow() {
                    break;
                }
            }
            accepted = listener.accept() => {
                match accepted {
                    Ok((stream, _peer)) => {
                        let shared_clone = Arc::clone(&shared);
                        tokio::spawn(async move {
                            let _ = stream.set_nodelay(true);
                            let _ = handle_client(stream, shared_clone).await;
                        });
                    }
                    Err(_) => {
                        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                    }
                }
            }
        }
    }

    shared.stats.record_info("PROXY", "Đã dừng proxy server");
    Ok(())
}

struct RawHttpHead {
    head_bytes: Vec<u8>,
    leftover: Vec<u8>,
}

async fn read_http_head<S: AsyncRead + Unpin>(
    stream: &mut S,
    initial: &mut Vec<u8>,
) -> Result<Option<RawHttpHead>, ()> {
    let mut buf = std::mem::take(initial);
    let mut tmp = [0u8; 4096];

    loop {
        if let Some(pos) = find_header_end(&buf) {
            let leftover = buf.split_off(pos + 4);
            return Ok(Some(RawHttpHead {
                head_bytes: buf,
                leftover,
            }));
        }
        if buf.len() > MAX_HEAD_BYTES {
            return Err(());
        }
        let n = stream.read(&mut tmp).await.map_err(|_| ())?;
        if n == 0 {
            if buf.is_empty() {
                return Ok(None);
            }
            return Err(());
        }
        buf.extend_from_slice(&tmp[..n]);
    }
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

async fn handle_client(mut client: TcpStream, shared: Arc<ProxyShared>) -> Result<(), ()> {
    let mut leftover = Vec::new();
    let Some(raw) = read_http_head(&mut client, &mut leftover).await? else {
        return Ok(());
    };

    let mut headers_buf = [httparse::EMPTY_HEADER; 64];
    let mut req = httparse::Request::new(&mut headers_buf);
    match req.parse(&raw.head_bytes) {
        Ok(httparse::Status::Complete(_)) => {}
        _ => return Err(()),
    }

    let method = req.method.unwrap_or("");
    let target = req.path.unwrap_or("");

    if method.eq_ignore_ascii_case("CONNECT") {
        let (host, port) = split_host_port(target, 443);
        match shared.filter.classify_host(&host) {
            FilterDecision::Block(kind) => {
                shared
                    .stats
                    .record_blocked(kind, &host, "Chặn kết nối HTTPS (Sinkhole)");
                let _ = client
                    .write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                    .await;
                let _ = client.shutdown().await;
                return Ok(());
            }
            FilterDecision::Allow => {}
        }

        if shared.should_mitm_host(&host) {
            return handle_mitm_connect(client, &host, port, shared).await;
        }

        // Zero-touch TCP passthrough for all non-MITM HTTPS hosts
        let mut upstream = match TcpStream::connect((host.as_str(), port)).await {
            Ok(s) => s,
            Err(_) => {
                let _ = client
                    .write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                    .await;
                return Err(());
            }
        };
        let _ = upstream.set_nodelay(true);
        client
            .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            .await
            .map_err(|_| ())?;
        shared.stats.record_passed();
        if !raw.leftover.is_empty() {
            upstream.write_all(&raw.leftover).await.map_err(|_| ())?;
        }
        let _ = tokio::io::copy_bidirectional(&mut client, &mut upstream).await;
        return Ok(());
    }

    // Plain HTTP request forwarding + filtering
    let (host, port, rel_path) = parse_plain_http_target(target, req.headers);
    if host.is_empty() {
        let _ = client
            .write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await;
        return Err(());
    }

    if let FilterDecision::Block(kind) = shared.filter.classify_host(&host) {
        shared
            .stats
            .record_blocked(kind, &host, &format!("Chặn HTTP {}", truncate(&rel_path, 48)));
        let _ = client
            .write_all(b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await;
        return Ok(());
    }

    if shared.filter.is_youtube_ad_path(&host, &rel_path) {
        shared
            .stats
            .record_blocked(EventKind::YouTube, &host, &format!("Chặn path {}", truncate(&rel_path, 48)));
        let _ = client
            .write_all(b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await;
        return Ok(());
    }

    if shared.filter.is_spotify_ad_path(&host, &rel_path) {
        shared
            .stats
            .record_blocked(EventKind::Spotify, &host, &format!("Chặn path {}", truncate(&rel_path, 48)));
        let _ = client
            .write_all(b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await;
        return Ok(());
    }

    let mut upstream = match TcpStream::connect((host.as_str(), port)).await {
        Ok(s) => s,
        Err(_) => {
            let _ = client
                .write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await;
            return Err(());
        }
    };
    let _ = upstream.set_nodelay(true);
    shared.stats.record_passed();

    let mut rebuilt = Vec::with_capacity(raw.head_bytes.len() + 64);
    rebuilt.extend_from_slice(format!("{method} {rel_path} HTTP/1.1\r\n").as_bytes());
    for h in req.headers {
        if h.name.eq_ignore_ascii_case("proxy-connection")
            || h.name.eq_ignore_ascii_case("proxy-authorization")
        {
            continue;
        }
        rebuilt.extend_from_slice(h.name.as_bytes());
        rebuilt.extend_from_slice(b": ");
        rebuilt.extend_from_slice(h.value);
        rebuilt.extend_from_slice(b"\r\n");
    }
    rebuilt.extend_from_slice(b"Connection: close\r\n\r\n");

    upstream.write_all(&rebuilt).await.map_err(|_| ())?;
    if !raw.leftover.is_empty() {
        upstream.write_all(&raw.leftover).await.map_err(|_| ())?;
    }
    let _ = tokio::io::copy_bidirectional(&mut client, &mut upstream).await;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ScrubMode {
    None,
    YouTubeJson,
    YouTubeHtml,
}

fn decide_scrub_mode(host: &str, method: &str, path: &str, accept_hdr: &str) -> ScrubMode {
    if !host.ends_with("youtube.com") && host != "youtubei.googleapis.com" {
        return ScrubMode::None;
    }
    if path.starts_with("/youtubei/v1/player")
        || path.starts_with("/youtubei/v1/next")
        || path.starts_with("/youtubei/v1/browse")
        || path.starts_with("/youtubei/v1/search")
        || path.starts_with("/youtubei/v1/get_watch")
        || path.starts_with("/youtubei/v1/reel/reel_item_watch")
    {
        return ScrubMode::YouTubeJson;
    }
    if method.eq_ignore_ascii_case("GET")
        && (path == "/" || path.starts_with("/watch") || path.starts_with("/shorts/") || path.starts_with("/results"))
        && (accept_hdr.contains("text/html") || accept_hdr.is_empty())
    {
        return ScrubMode::YouTubeHtml;
    }
    ScrubMode::None
}

async fn handle_mitm_connect(
    mut client_tcp: TcpStream,
    host: &str,
    port: u16,
    shared: Arc<ProxyShared>,
) -> Result<(), ()> {
    let server_cfg = match shared.ca.server_config_for_host(host) {
        Ok(c) => c,
        Err(e) => {
            shared.stats.record_info("MITM", &e);
            return Err(());
        }
    };

    client_tcp
        .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        .await
        .map_err(|_| ())?;

    let acceptor = TlsAcceptor::from(server_cfg);
    let mut client_tls = match acceptor.accept(client_tcp).await {
        Ok(s) => s,
        Err(e) => {
            shared
                .stats
                .record_info(host, &format!("Client TLS handshake lỗi: {e}"));
            return Err(());
        }
    };

    let upstream_tcp = TcpStream::connect((host, port)).await.map_err(|_| ())?;
    let _ = upstream_tcp.set_nodelay(true);
    let server_name = ServerName::try_from(host.to_string()).map_err(|_| ())?;
    let mut upstream_tls = match shared.tls_connector.connect(server_name, upstream_tcp).await {
        Ok(s) => s,
        Err(e) => {
            shared
                .stats
                .record_info(host, &format!("Upstream TLS handshake lỗi: {e}"));
            return Err(());
        }
    };

    let mut client_buf = Vec::new();
    let mut upstream_buf = Vec::new();

    loop {
        let Some(req_head) = read_http_head(&mut client_tls, &mut client_buf).await? else {
            break;
        };

        let (method, path, req_headers, req_cl, req_chunked, req_close, accept_hdr) = {
            let mut hbuf = [httparse::EMPTY_HEADER; 64];
            let mut parsed = httparse::Request::new(&mut hbuf);
            match parsed.parse(&req_head.head_bytes) {
                Ok(httparse::Status::Complete(_)) => {}
                _ => break,
            }
            let m = parsed.method.unwrap_or("GET").to_string();
            let p = parsed.path.unwrap_or("/").to_string();
            let mut hdrs = Vec::with_capacity(parsed.headers.len());
            let mut cl: Option<usize> = None;
            let mut chunked = false;
            let mut close = false;
            let mut accept = String::new();

            for h in parsed.headers {
                let name = h.name.to_string();
                let val = h.value.to_vec();
                if name.eq_ignore_ascii_case("content-length") {
                    if let Ok(s) = std::str::from_utf8(&val) {
                        cl = s.trim().parse::<usize>().ok();
                    }
                } else if name.eq_ignore_ascii_case("transfer-encoding") {
                    if let Ok(s) = std::str::from_utf8(&val) {
                        if s.to_ascii_lowercase().contains("chunked") {
                            chunked = true;
                        }
                    }
                } else if name.eq_ignore_ascii_case("connection") {
                    if let Ok(s) = std::str::from_utf8(&val) {
                        if s.to_ascii_lowercase().contains("close") {
                            close = true;
                        }
                    }
                } else if name.eq_ignore_ascii_case("accept") {
                    accept = String::from_utf8_lossy(&val).to_ascii_lowercase();
                }
                hdrs.push((name, val));
            }
            (m, p, hdrs, cl, chunked, close, accept)
        };

        client_buf = req_head.leftover;

        // Read complete request body (if any) before deciding block vs forward
        let req_body = read_http_body(
            &mut client_tls,
            &mut client_buf,
            req_cl,
            req_chunked,
            MAX_SCRUB_BODY_BYTES,
        )
        .await?;

        if shared.filter.is_youtube_ad_path(host, &path) {
            shared.stats.record_blocked(
                EventKind::YouTube,
                host,
                &format!("Chặn ad request {}", truncate(&path, 48)),
            );
            client_tls
                .write_all(b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n")
                .await
                .map_err(|_| ())?;
            if req_close {
                break;
            }
            continue;
        }

        let scrub_mode = decide_scrub_mode(host, &method, &path, &accept_hdr);

        // Forward request to upstream
        let mut out_req = Vec::with_capacity(req_head.head_bytes.len() + req_body.len() + 64);
        out_req.extend_from_slice(format!("{method} {path} HTTP/1.1\r\n").as_bytes());
        for (name, val) in &req_headers {
            if scrub_mode != ScrubMode::None && name.eq_ignore_ascii_case("accept-encoding") {
                continue;
            }
            if req_chunked && name.eq_ignore_ascii_case("transfer-encoding") {
                continue;
            }
            if req_chunked && name.eq_ignore_ascii_case("content-length") {
                continue;
            }
            out_req.extend_from_slice(name.as_bytes());
            out_req.extend_from_slice(b": ");
            out_req.extend_from_slice(val);
            out_req.extend_from_slice(b"\r\n");
        }
        if scrub_mode != ScrubMode::None {
            out_req.extend_from_slice(b"Accept-Encoding: gzip\r\n");
        }
        if req_chunked {
            out_req.extend_from_slice(format!("Content-Length: {}\r\n", req_body.len()).as_bytes());
        }
        out_req.extend_from_slice(b"\r\n");
        out_req.extend_from_slice(&req_body);

        if upstream_tls.write_all(&out_req).await.is_err() {
            break;
        }

        // Read upstream response head
        let Some(resp_head) = read_http_head(&mut upstream_tls, &mut upstream_buf).await? else {
            break;
        };

        let (status_code, reason, resp_headers, resp_cl, resp_chunked, resp_close, content_type, content_encoding) = {
            let mut hbuf = [httparse::EMPTY_HEADER; 64];
            let mut parsed = httparse::Response::new(&mut hbuf);
            match parsed.parse(&resp_head.head_bytes) {
                Ok(httparse::Status::Complete(_)) => {}
                _ => break,
            }
            let code = parsed.code.unwrap_or(200);
            let rsn = parsed.reason.unwrap_or("OK").to_string();
            let mut hdrs = Vec::with_capacity(parsed.headers.len());
            let mut cl: Option<usize> = None;
            let mut chunked = false;
            let mut close = false;
            let mut ct = String::new();
            let mut ce: Option<String> = None;

            for h in parsed.headers {
                let name = h.name.to_string();
                let val = h.value.to_vec();
                if name.eq_ignore_ascii_case("content-length") {
                    if let Ok(s) = std::str::from_utf8(&val) {
                        cl = s.trim().parse::<usize>().ok();
                    }
                } else if name.eq_ignore_ascii_case("transfer-encoding") {
                    if let Ok(s) = std::str::from_utf8(&val) {
                        if s.to_ascii_lowercase().contains("chunked") {
                            chunked = true;
                        }
                    }
                } else if name.eq_ignore_ascii_case("connection") {
                    if let Ok(s) = std::str::from_utf8(&val) {
                        if s.to_ascii_lowercase().contains("close") {
                            close = true;
                        }
                    }
                } else if name.eq_ignore_ascii_case("content-type") {
                    ct = String::from_utf8_lossy(&val).to_ascii_lowercase();
                } else if name.eq_ignore_ascii_case("content-encoding") {
                    ce = Some(String::from_utf8_lossy(&val).to_string());
                }
                hdrs.push((name, val));
            }
            (code, rsn, hdrs, cl, chunked, close, ct, ce)
        };

        upstream_buf = resp_head.leftover;

        let has_no_body = method.eq_ignore_ascii_case("HEAD")
            || (100..200).contains(&status_code)
            || status_code == 204
            || status_code == 304;

        let should_buffer_scrub = !has_no_body
            && status_code == 200
            && match scrub_mode {
                ScrubMode::YouTubeJson => {
                    content_type.contains("json") || content_type.contains("multipart")
                }
                ScrubMode::YouTubeHtml => content_type.contains("text/html"),
                ScrubMode::None => false,
            };

        if should_buffer_scrub {
            let raw_body = read_http_body(
                &mut upstream_tls,
                &mut upstream_buf,
                resp_cl,
                resp_chunked,
                MAX_SCRUB_BODY_BYTES,
            )
            .await?;

            let mut final_body = raw_body;
            let mut stripped_encoding = false;

            if let Some(decoded) = youtube::decompress_body(&final_body, content_encoding.as_deref()) {
                let scrubbed = match scrub_mode {
                    ScrubMode::YouTubeJson => {
                        if content_type.contains("multipart") {
                            youtube::scrub_multipart_json(&decoded)
                        } else {
                            youtube::scrub_json(&decoded)
                        }
                    }
                    ScrubMode::YouTubeHtml => youtube::scrub_html(&decoded),
                    ScrubMode::None => None,
                };
                if let Some((clean_bytes, count)) = scrubbed {
                    final_body = clean_bytes;
                    stripped_encoding = true;
                    match scrub_mode {
                        ScrubMode::YouTubeJson => {
                            shared.stats.record_blocked(
                                EventKind::YouTube,
                                host,
                                &format!("Lọc {count} quảng cáo trong {}", truncate(&path, 38)),
                            );
                        }
                        ScrubMode::YouTubeHtml => {
                            if count > 0 {
                                shared.stats.record_blocked(
                                    EventKind::YouTube,
                                    host,
                                    &format!("Lọc {count} ad trong HTML {}", truncate(&path, 36)),
                                );
                            } else {
                                shared.stats.record_info(
                                    host,
                                    &format!("Bảo vệ trang YouTube {}", truncate(&path, 38)),
                                );
                            }
                        }
                        ScrubMode::None => {}
                    }
                }
            }

            let mut out_resp = Vec::with_capacity(resp_head.head_bytes.len() + final_body.len() + 64);
            out_resp.extend_from_slice(format!("HTTP/1.1 {status_code} {reason}\r\n").as_bytes());
            for (name, val) in &resp_headers {
                if name.eq_ignore_ascii_case("transfer-encoding")
                    || name.eq_ignore_ascii_case("content-length")
                {
                    continue;
                }
                if stripped_encoding && name.eq_ignore_ascii_case("content-encoding") {
                    continue;
                }
                out_resp.extend_from_slice(name.as_bytes());
                out_resp.extend_from_slice(b": ");
                out_resp.extend_from_slice(val);
                out_resp.extend_from_slice(b"\r\n");
            }
            out_resp.extend_from_slice(format!("Content-Length: {}\r\n\r\n", final_body.len()).as_bytes());
            out_resp.extend_from_slice(&final_body);

            if client_tls.write_all(&out_resp).await.is_err() {
                break;
            }
        } else {
            // Stream unmodified response straight to client
            if client_tls.write_all(&resp_head.head_bytes).await.is_err() {
                break;
            }
            if !has_no_body {
                if resp_chunked {
                    if relay_chunked(&mut upstream_tls, &mut upstream_buf, &mut client_tls)
                        .await
                        .is_err()
                    {
                        break;
                    }
                } else if let Some(cl) = resp_cl {
                    if relay_exact(&mut upstream_tls, &mut upstream_buf, &mut client_tls, cl)
                        .await
                        .is_err()
                    {
                        break;
                    }
                } else {
                    // Close-delimited response
                    if !upstream_buf.is_empty() {
                        let _ = client_tls.write_all(&upstream_buf).await;
                        upstream_buf.clear();
                    }
                    let _ = tokio::io::copy(&mut upstream_tls, &mut client_tls).await;
                    break;
                }
            }
        }

        shared.stats.record_passed();
        if req_close || resp_close {
            break;
        }
    }

    Ok(())
}

async fn read_http_body<S: AsyncRead + Unpin>(
    stream: &mut S,
    buf: &mut Vec<u8>,
    content_length: Option<usize>,
    chunked: bool,
    max_bytes: usize,
) -> Result<Vec<u8>, ()> {
    if chunked {
        let mut out = Vec::new();
        loop {
            let line = read_crlf_line(stream, buf).await?;
            let size_hex = line.split(';').next().unwrap_or("").trim();
            let chunk_size = usize::from_str_radix(size_hex, 16).map_err(|_| ())?;
            if chunk_size == 0 {
                // Consume trailer headers until empty line
                loop {
                    let trailer = read_crlf_line(stream, buf).await?;
                    if trailer.is_empty() {
                        break;
                    }
                }
                break;
            }
            if out.len() + chunk_size > max_bytes {
                return Err(());
            }
            ensure_bytes(stream, buf, chunk_size + 2).await?;
            out.extend_from_slice(&buf[..chunk_size]);
            buf.drain(..chunk_size + 2);
        }
        return Ok(out);
    }

    if let Some(len) = content_length {
        if len > max_bytes {
            return Err(());
        }
        ensure_bytes(stream, buf, len).await?;
        let body = buf.drain(..len).collect();
        return Ok(body);
    }

    Ok(Vec::new())
}

async fn relay_exact<R: AsyncRead + Unpin, W: AsyncWrite + Unpin>(
    reader: &mut R,
    buf: &mut Vec<u8>,
    writer: &mut W,
    mut remaining: usize,
) -> Result<(), ()> {
    if !buf.is_empty() && remaining > 0 {
        let take = buf.len().min(remaining);
        writer.write_all(&buf[..take]).await.map_err(|_| ())?;
        buf.drain(..take);
        remaining -= take;
    }
    let mut tmp = [0u8; 16 * 1024];
    while remaining > 0 {
        let to_read = tmp.len().min(remaining);
        let n = reader.read(&mut tmp[..to_read]).await.map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        writer.write_all(&tmp[..n]).await.map_err(|_| ())?;
        remaining -= n;
    }
    Ok(())
}

async fn relay_chunked<R: AsyncRead + Unpin, W: AsyncWrite + Unpin>(
    reader: &mut R,
    buf: &mut Vec<u8>,
    writer: &mut W,
) -> Result<(), ()> {
    loop {
        let line = read_crlf_line(reader, buf).await?;
        writer.write_all(line.as_bytes()).await.map_err(|_| ())?;
        writer.write_all(b"\r\n").await.map_err(|_| ())?;

        let size_hex = line.split(';').next().unwrap_or("").trim();
        let chunk_size = usize::from_str_radix(size_hex, 16).map_err(|_| ())?;
        if chunk_size == 0 {
            loop {
                let trailer = read_crlf_line(reader, buf).await?;
                writer.write_all(trailer.as_bytes()).await.map_err(|_| ())?;
                writer.write_all(b"\r\n").await.map_err(|_| ())?;
                if trailer.is_empty() {
                    break;
                }
            }
            return Ok(());
        }
        relay_exact(reader, buf, writer, chunk_size + 2).await?;
    }
}

async fn read_crlf_line<S: AsyncRead + Unpin>(
    stream: &mut S,
    buf: &mut Vec<u8>,
) -> Result<String, ()> {
    let mut tmp = [0u8; 4096];
    loop {
        if let Some(pos) = buf.windows(2).position(|w| w == b"\r\n") {
            let line = String::from_utf8_lossy(&buf[..pos]).to_string();
            buf.drain(..pos + 2);
            return Ok(line);
        }
        if buf.len() > MAX_HEAD_BYTES {
            return Err(());
        }
        let n = stream.read(&mut tmp).await.map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        buf.extend_from_slice(&tmp[..n]);
    }
}

async fn ensure_bytes<S: AsyncRead + Unpin>(
    stream: &mut S,
    buf: &mut Vec<u8>,
    needed: usize,
) -> Result<(), ()> {
    let mut tmp = [0u8; 16 * 1024];
    while buf.len() < needed {
        let n = stream.read(&mut tmp).await.map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        buf.extend_from_slice(&tmp[..n]);
    }
    Ok(())
}

fn split_host_port(authority: &str, default_port: u16) -> (String, u16) {
    let trimmed = authority.trim();
    if let Some((h, p)) = trimmed.rsplit_once(':') {
        if let Ok(port) = p.parse::<u16>() {
            return (h.to_ascii_lowercase(), port);
        }
    }
    (trimmed.to_ascii_lowercase(), default_port)
}

fn parse_plain_http_target(
    target: &str,
    headers: &[httparse::Header<'_>],
) -> (String, u16, String) {
    if let Some(rest) = target
        .strip_prefix("http://")
        .or_else(|| target.strip_prefix("HTTP://"))
    {
        let (auth, path) = match rest.find('/') {
            Some(idx) => (&rest[..idx], &rest[idx..]),
            None => (rest, "/"),
        };
        let (h, p) = split_host_port(auth, 80);
        return (h, p, path.to_string());
    }

    for h in headers {
        if h.name.eq_ignore_ascii_case("host") {
            let auth = String::from_utf8_lossy(h.value);
            let (host, port) = split_host_port(&auth, 80);
            let path = if target.starts_with('/') {
                target.to_string()
            } else {
                format!("/{target}")
            };
            return (host, port, path);
        }
    }

    (String::new(), 80, "/".to_string())
}

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let mut t: String = s.chars().take(max.saturating_sub(1)).collect();
        t.push('…');
        t
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::AppConfig;

    #[tokio::test]
    async fn blocks_google_ads_over_connect_and_plain_http() {
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();

        let cfg = AppConfig::default();
        let filter = Arc::new(FilterEngine::new(&cfg));
        let stats = Arc::new(StatsStore::new());
        let ca = Arc::new(CaManager::load_or_create().unwrap());
        let shared = Arc::new(ProxyShared::new(
            filter,
            Arc::clone(&stats),
            ca,
            false,
            false,
        ));

        let probe = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = probe.local_addr().unwrap().port();
        drop(probe);

        let (tx, rx) = watch::channel(false);
        let shared_srv = Arc::clone(&shared);
        let srv_handle = tokio::spawn(async move {
            let _ = run_proxy_server(port, shared_srv, rx).await;
        });

        tokio::time::sleep(std::time::Duration::from_millis(80)).await;

        {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            stream
                .write_all(b"CONNECT googleads.g.doubleclick.net:443 HTTP/1.1\r\nHost: googleads.g.doubleclick.net:443\r\n\r\n")
                .await
                .unwrap();
            let mut resp = vec![0u8; 256];
            let n = stream.read(&mut resp).await.unwrap();
            let text = String::from_utf8_lossy(&resp[..n]);
            assert!(text.starts_with("HTTP/1.1 403 Forbidden"), "unexpected: {text}");
        }

        {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            stream
                .write_all(b"GET http://adeventtracker.spotify.com/track HTTP/1.1\r\nHost: adeventtracker.spotify.com\r\n\r\n")
                .await
                .unwrap();
            let mut resp = vec![0u8; 256];
            let n = stream.read(&mut resp).await.unwrap();
            let text = String::from_utf8_lossy(&resp[..n]);
            assert!(text.starts_with("HTTP/1.1 204 No Content"), "unexpected: {text}");
        }

        assert_eq!(stats.google_blocked.load(Ordering::Relaxed), 1);
        assert_eq!(stats.spotify_blocked.load(Ordering::Relaxed), 1);
        assert_eq!(stats.total_blocked.load(Ordering::Relaxed), 2);

        let _ = tx.send(true);
        let _ = srv_handle.await;
    }
}
