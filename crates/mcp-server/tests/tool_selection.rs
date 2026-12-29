mod common;

use common::tokenize_words;
use klingkrunk_mcp_server::protocol::ToolDefinition;
use klingkrunk_mcp_server::tools::list_tool_definitions;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

const FIXTURE_JSON: &str = include_str!("fixtures/tool_selection_tasks.json");

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct SelectionFixture {
    positive_tasks: Vec<PositiveTask>,
    negative_tasks: Vec<NegativeTask>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct PositiveTask {
    id: String,
    prompt: String,
    expected_tool: String,
    key_terms: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct NegativeTask {
    id: String,
    prompt: String,
    expected_tool: Option<String>,
    out_of_scope_terms: Vec<String>,
    reason: String,
}

fn tokenize(text: &str) -> HashSet<String> {
    tokenize_words(text).into_iter().collect()
}

fn tool_vocabulary(tool: &ToolDefinition) -> HashSet<String> {
    let mut vocab = tokenize(&tool.description);
    vocab.insert(tool.name.to_lowercase());
    for part in tool.name.split('_').filter(|p| !p.is_empty()) {
        vocab.insert(part.to_lowercase());
    }
    vocab
}

fn load_fixture() -> SelectionFixture {
    serde_json::from_str(FIXTURE_JSON).expect("tool_selection_tasks.json must parse cleanly")
}

#[test]
fn task_selection_fixture_covers_every_tool_and_includes_negative_prompts() {
    let fixture = load_fixture();
    let tools = list_tool_definitions();

    let mut positive_counts: HashMap<&str, usize> =
        tools.iter().map(|t| (t.name.as_str(), 0)).collect();
    let mut seen_ids = HashSet::new();

    for task in &fixture.positive_tasks {
        assert!(
            !task.id.trim().is_empty(),
            "positive task id must be non-empty"
        );
        assert!(
            seen_ids.insert(task.id.as_str()),
            "duplicate task id `{}` in tool_selection_tasks.json",
            task.id
        );
        assert!(
            !task.prompt.trim().is_empty(),
            "positive task `{}` prompt must be non-empty",
            task.id
        );
        assert!(
            !task.key_terms.is_empty(),
            "positive task `{}` must specify key_terms",
            task.id
        );
        let count = positive_counts
            .get_mut(task.expected_tool.as_str())
            .unwrap_or_else(|| {
                panic!(
                    "positive task `{}` references unknown expected_tool `{}`",
                    task.id, task.expected_tool
                )
            });
        *count += 1;
    }

    for (tool_name, count) in positive_counts {
        assert!(
            count >= 1,
            "tool `{tool_name}` must have at least one positive prompt in tool_selection_tasks.json"
        );
    }

    assert!(
        fixture.negative_tasks.len() >= 3,
        "fixture must include multiple negative out-of-scope prompts, found {}",
        fixture.negative_tasks.len()
    );
    for neg in &fixture.negative_tasks {
        assert!(
            !neg.id.trim().is_empty(),
            "negative task id must be non-empty"
        );
        assert!(
            seen_ids.insert(neg.id.as_str()),
            "duplicate task id `{}` in tool_selection_tasks.json",
            neg.id
        );
        assert!(
            !neg.prompt.trim().is_empty(),
            "negative task `{}` prompt must be non-empty",
            neg.id
        );
        assert!(
            neg.expected_tool.is_none(),
            "negative task `{}` must have expected_tool: null",
            neg.id
        );
        assert!(
            !neg.out_of_scope_terms.is_empty() && !neg.reason.trim().is_empty(),
            "negative task `{}` must specify out_of_scope_terms and reason",
            neg.id
        );
    }
}

#[test]
fn positive_task_key_terms_appear_in_target_tool_and_disambiguate_from_other_tools() {
    let fixture = load_fixture();
    let tools = list_tool_definitions();
    let vocabs: Vec<(&str, HashSet<String>)> = tools
        .iter()
        .map(|tool| (tool.name.as_str(), tool_vocabulary(tool)))
        .collect();

    for task in &fixture.positive_tasks {
        let prompt_tokens = tokenize(&task.prompt);
        let (_, target_vocab) = vocabs
            .iter()
            .find(|(name, _)| *name == task.expected_tool)
            .unwrap_or_else(|| panic!("missing tool `{}`", task.expected_tool));

        for raw_term in &task.key_terms {
            let term = raw_term.to_lowercase();
            assert!(
                prompt_tokens.contains(&term),
                "positive task `{}` key_term `{term}` must actually appear in prompt: `{}`",
                task.id,
                task.prompt
            );
            assert!(
                target_vocab.contains(&term),
                "positive task `{}` key_term `{term}` not found in target tool `{}` name or description",
                task.id,
                task.expected_tool
            );
        }

        // Verify the positive task's key terms do not all appear in any competing tool.
        for (other_name, other_vocab) in &vocabs {
            if *other_name == task.expected_tool {
                continue;
            }
            let matches_all = task
                .key_terms
                .iter()
                .all(|t| other_vocab.contains(&t.to_lowercase()));
            assert!(
                !matches_all,
                "positive task `{}` key_terms {:?} are ambiguous: also fully matched by `{other_name}`",
                task.id, task.key_terms
            );
        }
    }
}

#[test]
fn negative_out_of_scope_prompts_are_not_matched_by_tool_catalog() {
    let fixture = load_fixture();
    let tools = list_tool_definitions();
    let vocabs: Vec<(&str, HashSet<String>)> = tools
        .iter()
        .map(|tool| (tool.name.as_str(), tool_vocabulary(tool)))
        .collect();

    for neg in &fixture.negative_tasks {
        let prompt_tokens = tokenize(&neg.prompt);
        for raw_term in &neg.out_of_scope_terms {
            let term = raw_term.to_lowercase();
            assert!(
                prompt_tokens.contains(&term),
                "negative task `{}` out_of_scope_term `{term}` must appear in prompt: `{}`",
                neg.id,
                neg.prompt
            );
        }

        for (tool_name, vocab) in &vocabs {
            let false_match = neg
                .out_of_scope_terms
                .iter()
                .any(|t| vocab.contains(&t.to_lowercase()));
            assert!(
                !false_match,
                "negative task `{}` out_of_scope_terms {:?} unexpectedly appear in tool `{tool_name}`",
                neg.id, neg.out_of_scope_terms
            );
        }
    }
}
