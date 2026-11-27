use std::{
    collections::{HashMap, VecDeque},
    sync::Mutex,
};

use crate::error::ApiError;

const DEFAULT_WINDOW_SECS: i64 = 60;
const PRUNE_THRESHOLD: usize = 4096;
const MAX_TRACKED_SUBJECTS: usize = 16_384;
const PRUNE_INTERVAL_SECS: i64 = 10;

struct RateLimitState {
    buckets: HashMap<String, VecDeque<i64>>,
    last_pruned_at: i64,
}

/// In-memory per-subject sliding window burst rate limiter with bounded memory.
pub struct BurstRateLimiter {
    max_requests: usize,
    window_secs: i64,
    state: Mutex<RateLimitState>,
}

impl BurstRateLimiter {
    pub fn new(max_per_minute: usize) -> Self {
        Self::with_window(max_per_minute, DEFAULT_WINDOW_SECS)
    }

    pub fn with_window(max_requests: usize, window_secs: i64) -> Self {
        Self {
            max_requests: max_requests.max(1),
            window_secs: window_secs.max(1),
            state: Mutex::new(RateLimitState {
                buckets: HashMap::new(),
                last_pruned_at: 0,
            }),
        }
    }

    /// Check the sliding window for `subject_key` and record the attempt if allowed.
    ///
    /// Rejected requests do not record a timestamp.
    pub fn check_and_record(&self, subject_key: &str, now_unix_secs: i64) -> Result<(), ApiError> {
        let cutoff = now_unix_secs.saturating_sub(self.window_secs);
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        let should_prune = guard.buckets.len() >= MAX_TRACKED_SUBJECTS
            || (guard.buckets.len() > PRUNE_THRESHOLD
                && now_unix_secs.saturating_sub(guard.last_pruned_at) >= PRUNE_INTERVAL_SECS);
        if should_prune {
            guard.buckets.retain(|_, deque| {
                while matches!(deque.front(), Some(&ts) if ts <= cutoff) {
                    deque.pop_front();
                }
                !deque.is_empty()
            });
            guard.last_pruned_at = now_unix_secs;
        }

        if !guard.buckets.contains_key(subject_key) && guard.buckets.len() >= MAX_TRACKED_SUBJECTS {
            return Err(ApiError::rate_limited(
                "現在アクセスが集中しています。少し時間をおいてからお試しください。",
            ));
        }

        let deque = guard.buckets.entry(subject_key.to_owned()).or_default();
        while matches!(deque.front(), Some(&ts) if ts <= cutoff) {
            deque.pop_front();
        }

        if deque.len() >= self.max_requests {
            return Err(ApiError::rate_limited(
                "リクエストが集中しています。少し時間をおいてからお試しください。",
            ));
        }

        deque.push_back(now_unix_secs);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_sliding_window_without_recording_rejected_attempts() {
        let limiter = BurstRateLimiter::new(10);
        for i in 0..10 {
            limiter
                .check_and_record("user:u1", 1000 + i)
                .expect("first 10 requests should pass");
        }

        // 11th within 60 seconds is rejected
        let err = limiter
            .check_and_record("user:u1", 1059)
            .expect_err("11th request should be rate limited");
        assert_eq!(err.code(), "RATE_LIMITED");

        // At t = 1060, the oldest entry (1000) expires
        limiter
            .check_and_record("user:u1", 1060)
            .expect("slot freed after 60s");

        // Independent subject is unaffected
        limiter
            .check_and_record("user:u2", 1059)
            .expect("other subject has independent bucket");
    }
}
