use std::time::{SystemTime, UNIX_EPOCH};

const JST_OFFSET_SECS: i64 = 9 * 3600;
const SECS_PER_DAY: i64 = 86_400;

/// Clock abstraction allowing deterministic time control in quota and rate-limit tests.
pub trait Clock: Send + Sync {
    fn now_unix_secs(&self) -> i64;
}

/// Production wall-clock implementation backed by [`SystemTime`].
#[derive(Debug, Default, Clone, Copy)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now_unix_secs(&self) -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
            .unwrap_or(0)
    }
}

/// Quota period keys aligned to JST (UTC+9) 00:00 reset boundaries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JstPeriod {
    pub daily_key: String,
    pub monthly_key: String,
    pub reset_at_utc: String,
}

impl JstPeriod {
    /// Derive JST daily/monthly keys and the next JST 00:00:00 reset timestamp in ISO-8601 UTC.
    pub fn from_unix_secs(unix_secs: i64) -> Self {
        let jst_secs = unix_secs.saturating_add(JST_OFFSET_SECS);
        let jst_days = jst_secs.div_euclid(SECS_PER_DAY);
        let (year, month, day) = civil_from_days(jst_days);

        // Next JST 00:00:00 is always (jst_day + 1) 00:00:00 JST == jst_day 15:00:00 UTC.
        Self {
            daily_key: format!("{year:04}-{month:02}-{day:02}"),
            monthly_key: format!("{year:04}-{month:02}"),
            reset_at_utc: format!("{year:04}-{month:02}-{day:02}T15:00:00Z"),
        }
    }
}

/// Format a Unix epoch second as UTC ISO-8601 `YYYY-MM-DDTHH:MM:SS.000Z`
/// matching SQLite's `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')` lexical format.
pub fn format_utc_iso8601(unix_secs: i64) -> String {
    let days = unix_secs.div_euclid(SECS_PER_DAY);
    let secs_of_day = unix_secs.rem_euclid(SECS_PER_DAY);
    let (year, month, day) = civil_from_days(days);
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.000Z")
}

/// Validate an optional ISO-8601 UTC / offset timestamp string.
pub fn is_valid_iso8601_timestamp(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.len() < 20 || trimmed.len() > 35 {
        return false;
    }
    let bytes = trimmed.as_bytes();
    if bytes.get(4) != Some(&b'-')
        || bytes.get(7) != Some(&b'-')
        || (bytes.get(10) != Some(&b'T') && bytes.get(10) != Some(&b't'))
        || bytes.get(13) != Some(&b':')
        || bytes.get(16) != Some(&b':')
    {
        return false;
    }

    let Ok(year) = trimmed[0..4].parse::<i32>() else {
        return false;
    };
    let Ok(month) = trimmed[5..7].parse::<u32>() else {
        return false;
    };
    let Ok(day) = trimmed[8..10].parse::<u32>() else {
        return false;
    };
    let Ok(hour) = trimmed[11..13].parse::<u32>() else {
        return false;
    };
    let Ok(minute) = trimmed[14..16].parse::<u32>() else {
        return false;
    };
    let Ok(second) = trimmed[17..19].parse::<u32>() else {
        return false;
    };

    if !(1970..=9999).contains(&year)
        || !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 59
    {
        return false;
    }

    let rest = &trimmed[19..];
    let tz = if let Some(after_dot) = rest.strip_prefix('.') {
        let frac_len = after_dot.bytes().take_while(|b| b.is_ascii_digit()).count();
        if frac_len == 0 || frac_len > 9 {
            return false;
        }
        &after_dot[frac_len..]
    } else {
        rest
    };

    if tz == "Z" || tz == "z" {
        return true;
    }

    if tz.len() == 6 && (tz.starts_with('+') || tz.starts_with('-')) && tz.as_bytes()[3] == b':' {
        let Ok(tz_h) = tz[1..3].parse::<u32>() else {
            return false;
        };
        let Ok(tz_m) = tz[4..6].parse::<u32>() else {
            return false;
        };
        return tz_h <= 23 && tz_m <= 59;
    }

    false
}

/// Howard Hinnant's civil-from-days conversion (proleptic Gregorian calendar, days since 1970-01-01).
fn civil_from_days(days_since_epoch: i64) -> (i64, u32, u32) {
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let mut y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    if m <= 2 {
        y += 1;
    }
    (y, m as u32, d as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_jst_rollover_month_end_and_leap_year() {
        // 2026-11-24T14:59:59Z == 2026-11-24T23:59:59+09:00
        let before_midnight_jst = 1_795_532_399;
        let before = JstPeriod::from_unix_secs(before_midnight_jst);
        assert_eq!(before.daily_key, "2026-11-24");
        assert_eq!(before.monthly_key, "2026-11");
        assert_eq!(before.reset_at_utc, "2026-11-24T15:00:00Z");

        // 1 second later: 2026-11-24T15:00:00Z == 2026-11-25T00:00:00+09:00
        let at_midnight_jst = before_midnight_jst + 1;
        let after = JstPeriod::from_unix_secs(at_midnight_jst);
        assert_eq!(after.daily_key, "2026-11-25");
        assert_eq!(after.monthly_key, "2026-11");
        assert_eq!(after.reset_at_utc, "2026-11-25T15:00:00Z");

        // Year-end rollover: 2026-12-31T15:00:00Z == 2027-01-01T00:00:00+09:00
        // Days from 1970-01-01 to 2026-12-31 is 20818 -> *86400 + 15*3600 = 1798729200
        let new_year_jst = 20_818 * 86_400 + 15 * 3_600;
        let ny = JstPeriod::from_unix_secs(new_year_jst);
        assert_eq!(ny.daily_key, "2027-01-01");
        assert_eq!(ny.monthly_key, "2027-01");
        assert_eq!(ny.reset_at_utc, "2027-01-01T15:00:00Z");

        // Leap year 2024-02-29 in JST: 2024-02-28T15:00:00Z (19781 days)
        let leap_day_jst = 19_781 * 86_400 + 15 * 3_600;
        let leap = JstPeriod::from_unix_secs(leap_day_jst);
        assert_eq!(leap.daily_key, "2024-02-29");
        assert_eq!(leap.monthly_key, "2024-02");
        assert_eq!(leap.reset_at_utc, "2024-02-29T15:00:00Z");
    }

    #[test]
    fn formats_and_validates_iso8601_timestamps() {
        assert_eq!(format_utc_iso8601(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            format_utc_iso8601(1_795_532_399),
            "2026-11-24T14:59:59.000Z"
        );

        assert!(is_valid_iso8601_timestamp("2026-11-25T12:30:00Z"));
        assert!(is_valid_iso8601_timestamp("2026-11-25T12:30:00.123Z"));
        assert!(is_valid_iso8601_timestamp("2026-11-25T21:30:00+09:00"));
        assert!(!is_valid_iso8601_timestamp("not-a-timestamp"));
        assert!(!is_valid_iso8601_timestamp("2026-13-01T00:00:00Z"));
        assert!(!is_valid_iso8601_timestamp("2026-11-25T25:00:00Z"));
    }
}
