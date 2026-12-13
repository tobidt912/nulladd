// src/ca.rs
use crate::config::app_data_dir;
use chrono::{Datelike, Duration, Utc};
use parking_lot::RwLock;
use rcgen::{
    BasicConstraints, Certificate, CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa,
    KeyPair, KeyUsagePurpose, SanType,
};
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::ServerConfig;
use std::collections::HashMap;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;

const CA_COMMON_NAME: &str = "NullAd Local Root CA";
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub struct CaManager {
    ca_cert: Certificate,
    ca_key: KeyPair,
    ca_cert_der: Vec<u8>,
    cert_path: PathBuf,
    server_cache: RwLock<HashMap<String, Arc<ServerConfig>>>,
}

impl CaManager {
    pub fn load_or_create() -> Result<Self, String> {
        let dir = app_data_dir().join("ca");
        fs::create_dir_all(&dir).map_err(|e| format!("Tạo thư mục CA lỗi: {e}"))?;

        let cert_path = dir.join("nullad_root_ca.crt");
        let key_path = dir.join("nullad_root_ca.key");

        if cert_path.exists() && key_path.exists() {
            let cert_pem = fs::read_to_string(&cert_path)
                .map_err(|e| format!("Đọc CA cert lỗi: {e}"))?;
            let key_pem = fs::read_to_string(&key_path)
                .map_err(|e| format!("Đọc CA key lỗi: {e}"))?;

            if let (Ok(ca_key), Ok(params)) = (
                KeyPair::from_pem(&key_pem),
                CertificateParams::from_ca_cert_pem(&cert_pem),
            ) {
                if let Ok(ca_cert) = params.self_signed(&ca_key) {
                    let mut reader = std::io::BufReader::new(cert_pem.as_bytes());
                    let certs: Vec<CertificateDer<'static>> =
                        rustls_pemfile::certs(&mut reader)
                            .filter_map(Result::ok)
                            .collect();
                    if let Some(first) = certs.first() {
                        return Ok(Self {
                            ca_cert,
                            ca_key,
                            ca_cert_der: first.as_ref().to_vec(),
                            cert_path,
                            server_cache: RwLock::new(HashMap::new()),
                        });
                    }
                }
            }
        }

        let mut params = CertificateParams::default();
        params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        params
            .distinguished_name
            .push(DnType::CommonName, CA_COMMON_NAME);
        params
            .distinguished_name
            .push(DnType::OrganizationName, "NullAd Security");
        params.key_usages = vec![
            KeyUsagePurpose::KeyCertSign,
            KeyUsagePurpose::CrlSign,
            KeyUsagePurpose::DigitalSignature,
        ];
        let now = Utc::now();
        let before = now - Duration::days(30);
        let after = now + Duration::days(3650);
        params.not_before =
            rcgen::date_time_ymd(before.year(), before.month() as u8, before.day() as u8);
        params.not_after =
            rcgen::date_time_ymd(after.year(), after.month() as u8, after.day() as u8);

        let ca_key = KeyPair::generate().map_err(|e| format!("Tạo CA key lỗi: {e}"))?;
        let ca_cert = params
            .self_signed(&ca_key)
            .map_err(|e| format!("Tự ký Root CA lỗi: {e}"))?;

        let cert_pem = ca_cert.pem();
        let key_pem = ca_key.serialize_pem();
        fs::write(&cert_path, &cert_pem).map_err(|e| format!("Lưu CA cert lỗi: {e}"))?;
        fs::write(&key_path, &key_pem).map_err(|e| format!("Lưu CA key lỗi: {e}"))?;

        let ca_cert_der = ca_cert.der().as_ref().to_vec();

        Ok(Self {
            ca_cert,
            ca_key,
            ca_cert_der,
            cert_path,
            server_cache: RwLock::new(HashMap::new()),
        })
    }

    pub fn cert_path(&self) -> &PathBuf {
        &self.cert_path
    }

    #[cfg(test)]
    pub fn ca_cert_der(&self) -> &[u8] {
        &self.ca_cert_der
    }

    pub fn server_config_for_host(&self, host: &str) -> Result<Arc<ServerConfig>, String> {
        let clean = host.trim().to_ascii_lowercase();
        if let Some(cached) = self.server_cache.read().get(&clean) {
            return Ok(Arc::clone(cached));
        }

        let mut params = CertificateParams::new(vec![clean.clone()])
            .map_err(|e| format!("Tạo params cert cho {clean} lỗi: {e}"))?;
        params.distinguished_name.push(DnType::CommonName, &clean);
        params.key_usages = vec![
            KeyUsagePurpose::DigitalSignature,
            KeyUsagePurpose::KeyEncipherment,
        ];
        params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];

        // Chrome enforces <= 398 days leaf certificate lifetime
        let now = Utc::now();
        let before = now - Duration::days(2);
        let after = now + Duration::days(365);
        params.not_before =
            rcgen::date_time_ymd(before.year(), before.month() as u8, before.day() as u8);
        params.not_after =
            rcgen::date_time_ymd(after.year(), after.month() as u8, after.day() as u8);

        if let Ok(ia5) = clean.clone().try_into() {
            params.subject_alt_names = vec![SanType::DnsName(ia5)];
        }

        let leaf_key = KeyPair::generate().map_err(|e| format!("Sinh key leaf lỗi: {e}"))?;
        let leaf_cert = params
            .signed_by(&leaf_key, &self.ca_cert, &self.ca_key)
            .map_err(|e| format!("Ký leaf cert cho {clean} lỗi: {e}"))?;

        let cert_chain = vec![
            CertificateDer::from(leaf_cert.der().as_ref().to_vec()),
            CertificateDer::from(self.ca_cert_der.clone()),
        ];

        let key_der = PrivateKeyDer::try_from(leaf_key.serialize_der())
            .map_err(|e| format!("Chuyển private key DER lỗi: {e}"))?;

        #[allow(deprecated)]
        let mut cfg = ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(cert_chain, key_der)
            .map_err(|e| format!("Build ServerConfig cho {clean} lỗi: {e}"))?;

        // Force HTTP/1.1 inside selective MITM tunnel for deterministic JSON/HTML scrubbing
        cfg.alpn_protocols = vec![b"http/1.1".to_vec()];

        let arc = Arc::new(cfg);
        self.server_cache.write().insert(clean, Arc::clone(&arc));
        Ok(arc)
    }

    pub fn is_installed_in_windows(&self) -> bool {
        let output = Command::new("certutil")
            .args(["-user", "-verifystore", "Root", CA_COMMON_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        match output {
            Ok(out) => out.status.success(),
            Err(_) => false,
        }
    }

    pub fn install_in_windows(&self) -> Result<String, String> {
        let path_str = self.cert_path.to_string_lossy().to_string();
        let output = Command::new("certutil")
            .args(["-user", "-addstore", "Root", &path_str])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Không chạy được certutil: {e}"))?;

        if output.status.success() {
            Ok("Đã cài Root CA vào CurrentUser\\Root. Tải lại tab YouTube (Ctrl+F5) để áp dụng ngay.".to_string())
        } else {
            let err = String::from_utf8_lossy(&output.stderr);
            let out = String::from_utf8_lossy(&output.stdout);
            Err(format!("Cài CA bị hủy hoặc lỗi: {} {}", out.trim(), err.trim()))
        }
    }

    pub fn uninstall_from_windows(&self) -> Result<String, String> {
        let output = Command::new("certutil")
            .args(["-user", "-delstore", "Root", CA_COMMON_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Không chạy được certutil: {e}"))?;

        if output.status.success() {
            Ok("Đã gỡ NullAd Local Root CA khỏi Windows.".to_string())
        } else {
            let out = String::from_utf8_lossy(&output.stdout);
            Err(format!("Gỡ CA lỗi hoặc chưa cài: {}", out.trim()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rustls::pki_types::ServerName;
    use rustls::{ClientConfig, RootCertStore};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio_rustls::{TlsAcceptor, TlsConnector};

    #[tokio::test]
    async fn generates_ca_and_leaf_verifies_in_real_tls_handshake() {
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
        let ca = CaManager::load_or_create().expect("CA load_or_create");
        assert!(ca.cert_path().exists());
        let server_cfg = ca
            .server_config_for_host("www.youtube.com")
            .expect("sign youtube leaf");
        let cached = ca
            .server_config_for_host("www.youtube.com")
            .expect("cached youtube leaf");
        assert!(Arc::ptr_eq(&server_cfg, &cached));

        // Real TLS handshake verifying leaf cert against saved Root CA DER!
        let mut roots = RootCertStore::empty();
        roots
            .add(CertificateDer::from(ca.ca_cert_der().to_vec()))
            .expect("add root ca");
        #[allow(deprecated)]
        let client_cfg = ClientConfig::builder()
            .with_root_certificates(roots)
            .with_no_client_auth();

        let (c_io, s_io) = tokio::io::duplex(16 * 1024);
        let acceptor = TlsAcceptor::from(server_cfg);
        let connector = TlsConnector::from(Arc::new(client_cfg));

        let server_task = tokio::spawn(async move {
            let mut tls = acceptor.accept(s_io).await.expect("server TLS accept");
            let mut buf = [0u8; 4];
            tls.read_exact(&mut buf).await.unwrap();
            assert_eq!(&buf, b"ping");
            tls.write_all(b"pong").await.unwrap();
        });

        let sn = ServerName::try_from("www.youtube.com".to_string()).unwrap();
        let mut client_tls = connector
            .connect(sn, c_io)
            .await
            .expect("client MUST trust leaf signed by reloaded Root CA");
        client_tls.write_all(b"ping").await.unwrap();
        let mut resp = [0u8; 4];
        client_tls.read_exact(&mut resp).await.unwrap();
        assert_eq!(&resp, b"pong");
        server_task.await.unwrap();
    }
}
