use std::time::Duration;

const NANOS_PER_MILLI: u128 = 1_000_000;

/// Computes exponential backoff duration `base * 2^attempt` capped at `max`.
pub fn exponential_backoff(base: Duration, max: Duration, attempt: u32) -> Duration {
    if base >= max || base.is_zero() {
        return base.min(max);
    }

    let mut delay = base;
    for _ in 0..attempt {
        delay = delay.saturating_mul(2);
        if delay >= max {
            return max;
        }
    }
    delay
}

/// Applies symmetric jitter in `[-jitter_ratio, +jitter_ratio]` to `duration`
/// using a caller-supplied `unit_random` in `[0.0, 1.0]`.
pub fn apply_jitter_with_unit_random(
    duration: Duration,
    jitter_ratio: f64,
    unit_random: f64,
) -> Duration {
    if duration.is_zero() {
        return Duration::ZERO;
    }

    let ratio = if jitter_ratio.is_finite() {
        jitter_ratio.clamp(0.0, 1.0)
    } else {
        0.0
    };
    let unit = if unit_random.is_finite() {
        unit_random.clamp(0.0, 1.0)
    } else {
        0.5
    };
    let factor = 1.0 + (unit * 2.0 - 1.0) * ratio;

    let nanos = duration.as_nanos();
    if nanos >= NANOS_PER_MILLI && nanos.is_multiple_of(NANOS_PER_MILLI) {
        let base_ms = (nanos / NANOS_PER_MILLI) as f64;
        let jittered_ms = (base_ms * factor).round().max(1.0) as u64;
        Duration::from_millis(jittered_ms)
    } else {
        let jittered_nanos = (nanos as f64 * factor).round().max(1.0) as u64;
        Duration::from_nanos(jittered_nanos)
    }
}

/// Generates a uniform random `f64` in `[0.0, 1.0]`, falling back to `0.5` on RNG failure.
fn random_unit_f64() -> f64 {
    let mut bytes = [0u8; 8];
    if getrandom::fill(&mut bytes).is_ok() {
        u64::from_le_bytes(bytes) as f64 / u64::MAX as f64
    } else {
        0.5
    }
}

/// Applies symmetric jitter in `[-jitter_ratio, +jitter_ratio]` to `duration`
/// using OS randomness.
pub fn apply_jitter(duration: Duration, jitter_ratio: f64) -> Duration {
    apply_jitter_with_unit_random(duration, jitter_ratio, random_unit_f64())
}

/// Computes `exponential_backoff(base, max, attempt)` with deterministic symmetric jitter
/// from `unit_random` in `[0.0, 1.0]`.
pub fn exponential_backoff_with_unit_random(
    base: Duration,
    max: Duration,
    jitter_ratio: f64,
    attempt: u32,
    unit_random: f64,
) -> Duration {
    let base_delay = exponential_backoff(base, max, attempt);
    apply_jitter_with_unit_random(base_delay, jitter_ratio, unit_random)
}

/// Computes `exponential_backoff(base, max, attempt)` with symmetric OS-random jitter.
pub fn exponential_backoff_with_jitter(
    base: Duration,
    max: Duration,
    jitter_ratio: f64,
    attempt: u32,
) -> Duration {
    let base_delay = exponential_backoff(base, max, attempt);
    apply_jitter(base_delay, jitter_ratio)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exponential_backoff_doubles_and_caps_at_max() {
        let base = Duration::from_secs(2);
        let max = Duration::from_secs(30);

        assert_eq!(exponential_backoff(base, max, 0), Duration::from_secs(2));
        assert_eq!(exponential_backoff(base, max, 1), Duration::from_secs(4));
        assert_eq!(exponential_backoff(base, max, 2), Duration::from_secs(8));
        assert_eq!(exponential_backoff(base, max, 3), Duration::from_secs(16));
        assert_eq!(exponential_backoff(base, max, 4), Duration::from_secs(30));
        assert_eq!(
            exponential_backoff(base, max, u32::MAX),
            Duration::from_secs(30)
        );
    }

    #[test]
    fn exponential_backoff_handles_subsecond_zero_and_base_exceeding_max() {
        assert_eq!(
            exponential_backoff(Duration::from_millis(250), Duration::from_secs(1), 0),
            Duration::from_millis(250)
        );
        assert_eq!(
            exponential_backoff(Duration::from_millis(250), Duration::from_secs(1), 1),
            Duration::from_millis(500)
        );
        assert_eq!(
            exponential_backoff(Duration::from_millis(250), Duration::from_secs(1), 2),
            Duration::from_secs(1)
        );
        assert_eq!(
            exponential_backoff(Duration::ZERO, Duration::from_secs(10), 5),
            Duration::ZERO
        );
        assert_eq!(
            exponential_backoff(Duration::from_secs(60), Duration::from_secs(30), 0),
            Duration::from_secs(30)
        );
    }

    #[test]
    fn apply_jitter_with_unit_random_scales_symmetrically_and_clamps_inputs() {
        let base = Duration::from_secs(2);
        assert_eq!(
            apply_jitter_with_unit_random(base, 0.20, 0.0),
            Duration::from_millis(1600)
        );
        assert_eq!(
            apply_jitter_with_unit_random(base, 0.20, 0.5),
            Duration::from_millis(2000)
        );
        assert_eq!(
            apply_jitter_with_unit_random(base, 0.20, 1.0),
            Duration::from_millis(2400)
        );

        // Out-of-bounds or non-finite inputs are clamped safely
        assert_eq!(
            apply_jitter_with_unit_random(base, 0.20, -5.0),
            Duration::from_millis(1600)
        );
        assert_eq!(
            apply_jitter_with_unit_random(base, 0.20, 5.0),
            Duration::from_millis(2400)
        );
        assert_eq!(apply_jitter_with_unit_random(base, 0.20, f64::NAN), base);
        assert_eq!(apply_jitter_with_unit_random(base, -0.5, 0.0), base);
        assert_eq!(apply_jitter_with_unit_random(base, f64::NAN, 1.0), base);
        assert_eq!(
            apply_jitter_with_unit_random(Duration::ZERO, 0.20, 1.0),
            Duration::ZERO
        );

        // Sub-millisecond durations preserve nanosecond scaling and stay non-zero
        assert_eq!(
            apply_jitter_with_unit_random(Duration::from_micros(500), 0.20, 0.0),
            Duration::from_micros(400)
        );
        assert_eq!(
            apply_jitter_with_unit_random(Duration::from_millis(1), 1.0, 0.0),
            Duration::from_millis(1)
        );
    }

    #[test]
    fn exponential_backoff_with_jitter_stays_within_expected_bounds() {
        let base = Duration::from_secs(2);
        let max = Duration::from_secs(30);
        let delay = exponential_backoff_with_jitter(base, max, 0.20, 1);
        assert!(delay >= Duration::from_millis(3200));
        assert!(delay <= Duration::from_millis(4800));
    }
}
