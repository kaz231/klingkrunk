/// Trims an optional string slice and drops empty/whitespace-only values without allocating.
pub fn trim_non_empty_str(val: Option<&str>) -> Option<&str> {
    val.map(str::trim).filter(|s| !s.is_empty())
}

/// Trims an optional string slice and drops empty/whitespace-only values.
pub fn trim_non_empty(val: Option<&str>) -> Option<String> {
    trim_non_empty_str(val).map(ToString::to_string)
}

/// Truncates `s` to at most `max_chars` Unicode scalar values, appending `"..."` if truncated.
pub fn truncate_preview(s: &str, max_chars: usize) -> String {
    let mut chars = s.chars();
    let prefix: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{prefix}...")
    } else {
        prefix
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trim_non_empty_filters_blank_values() {
        assert_eq!(trim_non_empty_str(None), None);
        assert_eq!(trim_non_empty_str(Some("   ")), None);
        assert_eq!(trim_non_empty_str(Some("  ENG  ")), Some("ENG"));
        assert_eq!(trim_non_empty(None), None);
        assert_eq!(trim_non_empty(Some("   ")), None);
        assert_eq!(trim_non_empty(Some("  ENG  ")), Some("ENG".to_string()));
    }

    #[test]
    fn truncate_preview_handles_short_exact_and_long_strings() {
        assert_eq!(truncate_preview("hello", 5), "hello");
        assert_eq!(truncate_preview("hello", 10), "hello");
        assert_eq!(truncate_preview("hello world", 5), "hello...");
    }
}
