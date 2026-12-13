// src/stats.rs
use chrono::Local;
use parking_lot::Mutex;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};

const MAX_LOG_ENTRIES: usize = 250;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventKind {
    Google,
    YouTube,
    Spotify,
    Tracker,
    Custom,
    Info,
}

impl EventKind {
    pub fn label(self) -> &'static str {
        match self {
            EventKind::Google => "GOOGLE",
            EventKind::YouTube => "YOUTUBE",
            EventKind::Spotify => "SPOTIFY",
            EventKind::Tracker => "TRACKER",
            EventKind::Custom => "CUSTOM",
            EventKind::Info => "SYSTEM",
        }
    }
}

#[derive(Debug, Clone)]
pub struct LogEntry {
    pub time: String,
    pub category: String,
    pub target: String,
    pub detail: String,
    pub blocked: bool,
}

pub struct StatsStore {
    pub total_blocked: AtomicU64,
    pub google_blocked: AtomicU64,
    pub youtube_blocked: AtomicU64,
    pub spotify_blocked: AtomicU64,
    pub tracker_blocked: AtomicU64,
    pub total_passed: AtomicU64,
    logs: Mutex<VecDeque<LogEntry>>,
    log_version: AtomicU64,
}

impl StatsStore {
    pub fn new() -> Self {
        Self {
            total_blocked: AtomicU64::new(0),
            google_blocked: AtomicU64::new(0),
            youtube_blocked: AtomicU64::new(0),
            spotify_blocked: AtomicU64::new(0),
            tracker_blocked: AtomicU64::new(0),
            total_passed: AtomicU64::new(0),
            logs: Mutex::new(VecDeque::with_capacity(MAX_LOG_ENTRIES)),
            log_version: AtomicU64::new(1),
        }
    }

    pub fn record_blocked(&self, kind: EventKind, target: &str, detail: &str) {
        self.total_blocked.fetch_add(1, Ordering::Relaxed);
        match kind {
            EventKind::Google => {
                self.google_blocked.fetch_add(1, Ordering::Relaxed);
            }
            EventKind::YouTube => {
                self.youtube_blocked.fetch_add(1, Ordering::Relaxed);
            }
            EventKind::Spotify => {
                self.spotify_blocked.fetch_add(1, Ordering::Relaxed);
            }
            EventKind::Tracker | EventKind::Custom => {
                self.tracker_blocked.fetch_add(1, Ordering::Relaxed);
            }
            EventKind::Info => {}
        }
        self.push_log(kind, target, detail, true);
    }

    pub fn record_passed(&self) {
        self.total_passed.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_info(&self, target: &str, detail: &str) {
        self.push_log(EventKind::Info, target, detail, false);
    }

    fn push_log(&self, kind: EventKind, target: &str, detail: &str, blocked: bool) {
        let entry = LogEntry {
            time: Local::now().format("%H:%M:%S").to_string(),
            category: kind.label().to_string(),
            target: target.to_string(),
            detail: detail.to_string(),
            blocked,
        };
        let mut guard = self.logs.lock();
        if guard.len() >= MAX_LOG_ENTRIES {
            guard.pop_back();
        }
        guard.push_front(entry);
        self.log_version.fetch_add(1, Ordering::Relaxed);
    }

    pub fn snapshot_logs(&self) -> Vec<LogEntry> {
        self.logs.lock().iter().cloned().collect()
    }

    pub fn log_version(&self) -> u64 {
        self.log_version.load(Ordering::Relaxed)
    }

    pub fn clear_logs(&self) {
        self.logs.lock().clear();
        self.log_version.fetch_add(1, Ordering::Relaxed);
    }

    pub fn reset_counters(&self) {
        self.total_blocked.store(0, Ordering::Relaxed);
        self.google_blocked.store(0, Ordering::Relaxed);
        self.youtube_blocked.store(0, Ordering::Relaxed);
        self.spotify_blocked.store(0, Ordering::Relaxed);
        self.tracker_blocked.store(0, Ordering::Relaxed);
        self.total_passed.store(0, Ordering::Relaxed);
        self.log_version.fetch_add(1, Ordering::Relaxed);
    }
}
