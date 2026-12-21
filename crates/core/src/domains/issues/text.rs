use std::collections::HashSet;

/// Parses a JSON array of label strings, returning an empty list on invalid JSON.
pub(crate) fn parse_labels_json(raw: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

/// Trims, drops empty entries, and deduplicates labels while preserving first-seen order.
pub(crate) fn normalize_labels(labels: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    labels
        .iter()
        .map(String::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && seen.insert(*s))
        .map(ToString::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_labels_trims_and_deduplicates_in_order() {
        let input = vec![
            " backend ".to_string(),
            "".to_string(),
            "   ".to_string(),
            "api".to_string(),
            "backend".to_string(),
        ];
        assert_eq!(normalize_labels(&input), vec!["backend", "api"]);
    }

    #[test]
    fn parse_labels_json_handles_valid_and_invalid_json() {
        assert_eq!(parse_labels_json(r#"["bug","ui"]"#), vec!["bug", "ui"]);
        assert!(parse_labels_json("not-json").is_empty());
    }
}
