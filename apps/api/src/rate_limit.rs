use std::{
    collections::{HashMap, VecDeque},
    sync::Mutex,
};

use crate::error::ApiError;

const WINDOW_SECS: i64 = 60;
const PRUNE_THRESHOLD: usize = 4096;

/// In-memory per-subject sliding 60-second burst rate limiter.
pub struct BurstRateLimiter {
    max_per_minute: usize,
    buckets: Mutex<HashMap<String, VecDeque<i64>>>,
}

impl BurstRateLimiter {
    pub fn new(max_per_minute: usize) -> Self {
        Self {
            max_per_minute: max_per_minute.max(1),
            buckets: Mutex::new(HashMap::new()),
        }
    }

    /// Check the sliding 60-second window for `subject_key` and record the attempt if allowed.
    ///
    /// Rejected requests do not record a timestamp.
    pub fn check_and_record(&self, subject_key: &str, now_unix_secs: i64) -> Result<(), ApiError> {
        let cutoff = now_unix_secs.saturating_sub(WINDOW_SECS);
        let mut guard = self
            .buckets
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        if guard.len() > PRUNE_THRESHOLD {
            guard.retain(|_, deque| {
                while matches!(deque.front(), Some(&ts) if ts <= cutoff) {
                    deque.pop_front();
                }
                !deque.is_empty()
            });
        }

        let deque = guard.entry(subject_key.to_owned()).or_default();
        while matches!(deque.front(), Some(&ts) if ts <= cutoff) {
            deque.pop_front();
        }

        if deque.len() >= self.max_per_minute {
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
