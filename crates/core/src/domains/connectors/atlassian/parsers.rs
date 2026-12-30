use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JiraProject {
    pub id: String,
    pub key: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JiraIssueType {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    #[serde(default)]
    pub subtask: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreatedJiraIssue {
    pub key: String,
    pub id: Option<String>,
    pub summary: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JiraIssueSummary {
    pub key: String,
    pub summary: String,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub issue_type: Option<String>,
    pub assignee: Option<String>,
    pub updated: Option<String>,
    pub url: Option<String>,
    #[serde(default)]
    pub parent_key: Option<String>,
    #[serde(default)]
    pub is_subtask: bool,
    #[serde(default)]
    pub subtask_count: usize,
    #[serde(default)]
    pub subtasks: Vec<JiraIssueSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JiraComment {
    pub author: Option<String>,
    pub created: Option<String>,
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JiraIssueDetail {
    pub key: String,
    pub summary: String,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub issue_type: Option<String>,
    pub assignee: Option<String>,
    pub reporter: Option<String>,
    pub labels: Vec<String>,
    pub created: Option<String>,
    pub updated: Option<String>,
    pub description: String,
    pub comments: Vec<JiraComment>,
    pub url: Option<String>,
}

/// Converts plain text or a Jira issue key into JQL, passing existing JQL through untouched.
pub fn build_jql(query: &str) -> String {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return "updated >= -30d ORDER BY updated DESC".to_string();
    }

    let upper = format!(" {} ", trimmed.to_ascii_uppercase());
    let looks_like_jql = trimmed.contains('=')
        || trimmed.contains('~')
        || trimmed.contains("!=")
        || trimmed.contains(">=")
        || trimmed.contains("<=")
        || upper.contains(" AND ")
        || upper.contains(" OR ")
        || upper.contains(" ORDER BY ")
        || upper.contains(" IN ");

    if looks_like_jql {
        return trimmed.to_string();
    }

    let is_issue_key = trimmed
        .split_once('-')
        .map(|(proj, num)| {
            !proj.is_empty()
                && proj
                    .chars()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
                && !num.is_empty()
                && num.chars().all(|c| c.is_ascii_digit())
        })
        .unwrap_or(false);

    if is_issue_key {
        return format!("key = \"{trimmed}\"");
    }

    let escaped = trimmed.replace('\\', "\\\\").replace('"', "\\\"");
    format!("text ~ \"{escaped}\" ORDER BY updated DESC")
}

fn apply_adf_marks(text: &str, marks: Option<&Vec<Value>>) -> String {
    let Some(marks) = marks else {
        return text.to_string();
    };
    if text.trim().is_empty() {
        return text.to_string();
    }
    let mut out = text.to_string();
    for mark in marks {
        let mark_type = mark.get("type").and_then(|v| v.as_str()).unwrap_or("");
        match mark_type {
            "code" => {
                if out.contains('`') {
                    out = format!("`` {out} ``");
                } else {
                    out = format!("`{out}`");
                }
            }
            "strong" => out = format!("**{out}**"),
            "em" => out = format!("*{out}*"),
            "strike" => out = format!("~~{out}~~"),
            "link" => {
                if let Some(href) = mark
                    .get("attrs")
                    .and_then(|a| a.get("href"))
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                {
                    out = format!("[{out}]({href})");
                }
            }
            _ => {}
        }
    }
    out
}

fn extract_adf_list_item_body(item: &Value) -> String {
    if let Some(map) = item.as_object()
        && map.get("type").and_then(|v| v.as_str()) == Some("listItem")
    {
        return map
            .get("content")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(extract_adf_text)
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default();
    }
    extract_adf_text(item)
}

/// Extracts readable Markdown text from either a plain string or an Atlassian Document Format (ADF) JSON object.
pub fn extract_adf_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Array(arr) => arr
            .iter()
            .map(extract_adf_text)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Object(map) => {
            if let Some(text) = map.get("text").and_then(|v| v.as_str()) {
                let marks = map.get("marks").and_then(|v| v.as_array());
                return apply_adf_marks(text, marks);
            }
            let node_type = map.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if node_type == "hardBreak" {
                return "\n".to_string();
            }
            if node_type == "rule" {
                return "---".to_string();
            }
            if node_type == "mention"
                && let Some(txt) = map
                    .get("attrs")
                    .and_then(|a| a.get("text"))
                    .and_then(|v| v.as_str())
            {
                return txt.to_string();
            }
            if node_type == "inlineCard"
                && let Some(url) = map
                    .get("attrs")
                    .and_then(|a| a.get("url"))
                    .and_then(|v| v.as_str())
            {
                return url.to_string();
            }
            if node_type == "orderedList" {
                return map
                    .get("content")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .enumerate()
                            .filter_map(|(idx, item)| {
                                let body = extract_adf_list_item_body(item);
                                if body.is_empty() {
                                    None
                                } else {
                                    Some(format!("{}. {body}", idx + 1))
                                }
                            })
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                    .unwrap_or_default();
            }
            map.get("content")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    let sep = match node_type {
                        "doc" | "bulletList" | "blockquote" | "codeBlock" => "\n",
                        "paragraph" | "heading" | "listItem" => "",
                        _ => "",
                    };
                    let joined = arr
                        .iter()
                        .map(extract_adf_text)
                        .collect::<Vec<_>>()
                        .join(sep);
                    match node_type {
                        "listItem" if !joined.is_empty() => format!("- {joined}"),
                        "heading" if !joined.is_empty() => {
                            let level = map
                                .get("attrs")
                                .and_then(|a| a.get("level"))
                                .and_then(|v| v.as_u64())
                                .unwrap_or(1)
                                .clamp(1, 6) as usize;
                            format!("{} {joined}", "#".repeat(level))
                        }
                        "codeBlock" => {
                            let lang = map
                                .get("attrs")
                                .and_then(|a| a.get("language"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            format!("```{lang}\n{joined}\n```")
                        }
                        "blockquote" if !joined.is_empty() => joined
                            .lines()
                            .map(|line| {
                                if line.is_empty() {
                                    ">".to_string()
                                } else {
                                    format!("> {line}")
                                }
                            })
                            .collect::<Vec<_>>()
                            .join("\n"),
                        _ => joined,
                    }
                })
                .unwrap_or_default()
        }
        _ => String::new(),
    }
}

fn str_field(obj: &Value, keys: &[&str]) -> Option<String> {
    for k in keys {
        if let Some(v) = obj.get(*k) {
            if let Some(s) = v.as_str() {
                if !s.is_empty() {
                    return Some(s.to_string());
                }
            } else if let Some(name) = v
                .get("displayName")
                .or_else(|| v.get("name"))
                .and_then(|n| n.as_str())
                && !name.is_empty()
            {
                return Some(name.to_string());
            }
        }
    }
    None
}

fn issue_browse_url(
    tenant_url: Option<&str>,
    key: &str,
    existing: Option<String>,
) -> Option<String> {
    if existing.is_some() {
        return existing;
    }
    tenant_url.map(|base| format!("{}/browse/{key}", base.trim_end_matches('/')))
}

fn extract_parent_key(
    item: &Value,
    fields: &Value,
    fallback_parent_key: Option<&str>,
) -> Option<String> {
    let from_val = |val: &Value| {
        val.as_str()
            .and_then(|s| crate::text::trim_non_empty(Some(s)))
            .or_else(|| {
                val.get("key")
                    .or_else(|| val.get("issueKey"))
                    .and_then(|k| k.as_str())
                    .and_then(|s| crate::text::trim_non_empty(Some(s)))
            })
    };

    fields
        .get("parent")
        .or_else(|| item.get("parent"))
        .and_then(from_val)
        .or_else(|| crate::text::trim_non_empty(fallback_parent_key))
}

fn extract_issue_array(val: &Value) -> Option<&Vec<Value>> {
    val.as_array()
        .or_else(|| val.get("issues").and_then(|v| v.as_array()))
        .or_else(|| {
            val.get("issues")
                .and_then(|v| v.get("nodes"))
                .and_then(|v| v.as_array())
        })
        .or_else(|| {
            val.get("issues")
                .and_then(|v| v.get("items"))
                .and_then(|v| v.as_array())
        })
        .or_else(|| val.get("results").and_then(|v| v.as_array()))
        .or_else(|| val.get("nodes").and_then(|v| v.as_array()))
        .or_else(|| val.get("items").and_then(|v| v.as_array()))
        .or_else(|| val.get("searchResults").and_then(|v| v.as_array()))
        .or_else(|| {
            val.get("result")
                .and_then(|r| r.get("issues"))
                .and_then(|v| v.as_array())
        })
        .or_else(|| {
            val.get("data")
                .and_then(|d| d.get("issues"))
                .and_then(|v| v.as_array())
        })
        .or_else(|| {
            val.get("data")
                .and_then(|d| d.get("issues"))
                .and_then(|v| v.get("nodes"))
                .and_then(|v| v.as_array())
        })
        .or_else(|| {
            val.get("data")
                .and_then(|d| d.get("results"))
                .and_then(|v| v.as_array())
        })
        .or_else(|| {
            val.get("data")
                .and_then(|d| d.get("nodes"))
                .and_then(|v| v.as_array())
        })
}

const FALLBACK_ISSUE_SUMMARY: &str = "(No summary)";

fn extract_subtask_item(
    sub: &Value,
    parent_key: &str,
    tenant_url: Option<&str>,
) -> Option<JiraIssueSummary> {
    if let Some(raw_key) = sub
        .as_str()
        .and_then(|s| crate::text::trim_non_empty(Some(s)))
    {
        return Some(JiraIssueSummary {
            url: issue_browse_url(tenant_url, &raw_key, None),
            key: raw_key,
            summary: FALLBACK_ISSUE_SUMMARY.to_string(),
            status: None,
            priority: None,
            issue_type: None,
            assignee: None,
            updated: None,
            parent_key: Some(parent_key.to_string()),
            is_subtask: true,
            subtask_count: 0,
            subtasks: Vec::new(),
        });
    }
    parse_issue_summary_item(sub, tenant_url, Some(parent_key), false)
}

fn extract_inline_subtasks(
    item: &Value,
    fields: &Value,
    parent_key: &str,
    tenant_url: Option<&str>,
) -> (Vec<JiraIssueSummary>, usize) {
    let raw_subtasks = fields.get("subtasks").or_else(|| item.get("subtasks"));
    let parsed_json_subtasks = raw_subtasks
        .and_then(|v| v.as_str())
        .and_then(|s| serde_json::from_str::<Value>(s.trim()).ok());
    let subtasks_val = parsed_json_subtasks.as_ref().or(raw_subtasks);

    let mut seen = HashSet::new();
    let parent_upper = parent_key.trim().to_ascii_uppercase();
    let subtasks: Vec<JiraIssueSummary> = subtasks_val
        .and_then(extract_issue_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|sub| extract_subtask_item(sub, parent_key, tenant_url))
                .filter(|sub| {
                    let norm = sub.key.trim().to_ascii_uppercase();
                    !norm.is_empty() && norm != parent_upper && seen.insert(norm)
                })
                .collect()
        })
        .unwrap_or_default();

    let explicit_count = [
        item.get("subtask_count"),
        fields.get("subtask_count"),
        subtasks_val.and_then(|v| v.get("total")),
        subtasks_val.and_then(|v| v.get("totalCount")),
        subtasks_val.and_then(|v| v.get("count")),
    ]
    .into_iter()
    .flatten()
    .filter_map(|v| v.as_u64())
    .map(|n| n as usize)
    .max()
    .unwrap_or(0);

    let subtask_count = subtasks.len().max(explicit_count);
    (subtasks, subtask_count)
}

fn parse_issue_summary_item(
    item: &Value,
    tenant_url: Option<&str>,
    fallback_parent_key: Option<&str>,
    include_subtasks: bool,
) -> Option<JiraIssueSummary> {
    let fields = item.get("fields").unwrap_or(item);
    let key = str_field(item, &["key", "issueKey"])
        .or_else(|| str_field(fields, &["key", "issueKey"]))?;
    let summary = str_field(fields, &["summary", "title"])
        .or_else(|| str_field(item, &["summary", "title"]))
        .unwrap_or_else(|| FALLBACK_ISSUE_SUMMARY.to_string());
    let status = str_field(fields, &["status", "statusName"]);
    let priority = str_field(fields, &["priority", "priorityName"]);
    let issue_type = str_field(fields, &["issuetype", "issueType", "type"]);
    let assignee = str_field(fields, &["assignee", "assigneeName"]);
    let updated = str_field(fields, &["updated", "updatedAt"]);
    let url = issue_browse_url(tenant_url, &key, str_field(item, &["url", "webUrl"]));
    let parent_key = extract_parent_key(item, fields, fallback_parent_key);
    let is_subtask_field = fields
        .get("issuetype")
        .or_else(|| fields.get("issueType"))
        .and_then(|issue_type_val| issue_type_val.get("subtask"))
        .and_then(|value| value.as_bool())
        .unwrap_or(false);

    let (subtasks, subtask_count) = if include_subtasks {
        extract_inline_subtasks(item, fields, &key, tenant_url)
    } else {
        (Vec::new(), 0)
    };
    let is_subtask = fallback_parent_key.is_some() || (is_subtask_field && subtask_count == 0);

    Some(JiraIssueSummary {
        key,
        summary,
        status,
        priority,
        issue_type,
        assignee,
        updated,
        url,
        parent_key,
        is_subtask,
        subtask_count,
        subtasks,
    })
}

pub fn parse_issue_summary_list(val: &Value, tenant_url: Option<&str>) -> Vec<JiraIssueSummary> {
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
            return parse_issue_summary_list(&parsed, tenant_url);
        }
        if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}'))
            && start < end
            && let Ok(parsed) = serde_json::from_str::<Value>(&trimmed[start..=end])
        {
            return parse_issue_summary_list(&parsed, tenant_url);
        }
        if let (Some(start), Some(end)) = (trimmed.find('['), trimmed.rfind(']'))
            && start < end
            && let Ok(parsed) = serde_json::from_str::<Value>(&trimmed[start..=end])
        {
            return parse_issue_summary_list(&parsed, tenant_url);
        }
        return Vec::new();
    }

    let Some(items) = extract_issue_array(val) else {
        return Vec::new();
    };

    items
        .iter()
        .filter_map(|item| parse_issue_summary_item(item, tenant_url, None, true))
        .collect()
}

pub fn parse_issue_detail(
    val: &Value,
    fallback_key: &str,
    tenant_url: Option<&str>,
) -> JiraIssueDetail {
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
            return parse_issue_detail(&parsed, fallback_key, tenant_url);
        }
        if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}'))
            && start < end
            && let Ok(parsed) = serde_json::from_str::<Value>(&trimmed[start..=end])
        {
            return parse_issue_detail(&parsed, fallback_key, tenant_url);
        }
        let key = fallback_key.trim().to_uppercase();
        let first_line = trimmed
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .map(|l| l.trim_start_matches('#').trim().to_string())
            .filter(|l| !l.is_empty())
            .unwrap_or_else(|| "(No summary)".to_string());
        return JiraIssueDetail {
            key: key.clone(),
            summary: first_line,
            status: None,
            priority: None,
            issue_type: None,
            assignee: None,
            reporter: None,
            labels: Vec::new(),
            created: None,
            updated: None,
            description: trimmed.to_string(),
            comments: Vec::new(),
            url: issue_browse_url(tenant_url, &key, None),
        };
    }

    let root = val
        .get("issue")
        .or_else(|| val.get("result"))
        .or_else(|| val.get("data").map(|d| d.get("issue").unwrap_or(d)))
        .or_else(|| {
            val.get("issues")
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
        })
        .unwrap_or(val);
    let fields = root.get("fields").unwrap_or(root);

    let key = str_field(root, &["key", "issueKey"])
        .or_else(|| str_field(fields, &["key", "issueKey"]))
        .unwrap_or_else(|| fallback_key.trim().to_uppercase());
    let summary = str_field(fields, &["summary", "title", "name"])
        .or_else(|| str_field(root, &["summary", "title", "name"]))
        .unwrap_or_else(|| "(No summary)".to_string());
    let status = str_field(fields, &["status", "statusName"]);
    let priority = str_field(fields, &["priority", "priorityName"]);
    let issue_type = str_field(fields, &["issuetype", "issueType", "type"]);
    let assignee = str_field(fields, &["assignee", "assigneeName"]);
    let reporter = str_field(fields, &["reporter", "creator"]);
    let created = str_field(fields, &["created", "createdAt"]);
    let updated = str_field(fields, &["updated", "updatedAt"]);
    let labels = fields
        .get("labels")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|l| l.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();

    let description = fields
        .get("description")
        .or_else(|| root.get("description"))
        .or_else(|| {
            root.get("renderedFields")
                .and_then(|r| r.get("description"))
        })
        .map(extract_adf_text)
        .unwrap_or_default()
        .trim()
        .to_string();

    let comments_arr = fields
        .get("comment")
        .and_then(|c| c.get("comments"))
        .or_else(|| fields.get("comments"))
        .or_else(|| root.get("comments"))
        .and_then(|v| v.as_array());

    let comments = comments_arr
        .map(|arr| {
            arr.iter()
                .filter_map(|c| {
                    let body = c
                        .get("body")
                        .map(extract_adf_text)
                        .unwrap_or_default()
                        .trim()
                        .to_string();
                    if body.is_empty() {
                        return None;
                    }
                    Some(JiraComment {
                        author: str_field(c, &["author", "displayName"]),
                        created: str_field(c, &["created", "createdAt"]),
                        body,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let url = issue_browse_url(tenant_url, &key, str_field(root, &["url", "webUrl"]));

    JiraIssueDetail {
        key,
        summary,
        status,
        priority,
        issue_type,
        assignee,
        reporter,
        labels,
        created,
        updated,
        description,
        comments,
        url,
    }
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2Project {
    id: String,
    key: String,
    name: String,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2ProjectsResponse {
    values: Vec<AtlassianMcpV2Project>,
    #[serde(rename = "isLast", default)]
    is_last: Option<bool>,
    #[serde(default)]
    total: Option<usize>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2IssueType {
    id: String,
    name: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    subtask: Option<bool>,
    #[serde(rename = "hierarchyLevel", default)]
    hierarchy_level: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2IssueTypesResponse {
    #[serde(rename = "issueTypes")]
    issue_types: Vec<AtlassianMcpV2IssueType>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2CreatedIssueResponse {
    key: String,
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2CommentAuthor {
    #[serde(rename = "displayName", default)]
    display_name: Option<String>,
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2Comment {
    #[serde(default)]
    author: Option<AtlassianMcpV2CommentAuthor>,
    #[serde(default)]
    created: Option<String>,
    #[serde(default)]
    body: Value,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2CommentsResponse {
    comments: Vec<AtlassianMcpV2Comment>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2CommentMeta {
    #[serde(default)]
    total: u64,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2IssueCommentCountFields {
    #[serde(default)]
    comment: Option<AtlassianMcpV2CommentMeta>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2IssueCommentCount {
    #[serde(default)]
    fields: Option<AtlassianMcpV2IssueCommentCountFields>,
}

#[derive(Debug, Deserialize)]
struct JiraTransitionToDto {
    name: String,
}

#[derive(Debug, Deserialize)]
struct JiraTransitionDto {
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    to: Option<JiraTransitionToDto>,
}

#[derive(Debug, Deserialize)]
struct JiraTransitionsResponseDto {
    #[serde(default)]
    transitions: Vec<JiraTransitionDto>,
}

#[derive(Debug, Deserialize)]
struct JiraStatusDto {
    name: String,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum JiraStatusesResponseDto {
    List(Vec<JiraStatusDto>),
    Wrapped {
        #[serde(default)]
        statuses: Vec<JiraStatusDto>,
        #[serde(default)]
        values: Vec<JiraStatusDto>,
    },
}

#[derive(Debug, Deserialize)]
struct JiraSearchStatusFieldsDto {
    #[serde(default)]
    status: Option<JiraStatusDto>,
}

#[derive(Debug, Deserialize)]
struct JiraSearchStatusIssueDto {
    #[serde(default)]
    fields: Option<JiraSearchStatusFieldsDto>,
}

#[derive(Debug, Deserialize)]
struct JiraSearchStatusResponseDto {
    #[serde(default)]
    issues: Vec<JiraSearchStatusIssueDto>,
}

pub(crate) fn decode_mcp_v2_json<T: serde::de::DeserializeOwned>(
    val: &Value,
    context: &str,
) -> Result<T, String> {
    let parsed_string;
    let root = match val {
        Value::String(s) => {
            parsed_string = serde_json::from_str::<Value>(s.trim()).map_err(|err| {
                crate::logging::warn(
                    "connectors.atlassian.parsers",
                    "Unexpected Atlassian MCP v2 JSON response",
                    serde_json::json!({
                        "context": context,
                        "origin_error": err.to_string(),
                        "response": val,
                    }),
                );
                format!("Unexpected Atlassian MCP v2 {context} response: {err}")
            })?;
            &parsed_string
        }
        other => other,
    };
    let target = root
        .get("data")
        .filter(|d| d.is_object() || d.is_array())
        .unwrap_or(root);
    serde_json::from_value::<T>(target.clone()).map_err(|err| {
        crate::logging::warn(
            "connectors.atlassian.parsers",
            "Unexpected Atlassian MCP v2 typed response",
            serde_json::json!({
                "context": context,
                "origin_error": err.to_string(),
                "response": val,
            }),
        );
        format!("Unexpected Atlassian MCP v2 {context} response: {err}")
    })
}

pub(crate) fn parse_issue_comment_total_v2(val: &Value) -> u64 {
    decode_mcp_v2_json::<AtlassianMcpV2IssueCommentCount>(val, "issue comment count")
        .ok()
        .and_then(|dto| dto.fields)
        .and_then(|fields| fields.comment)
        .map(|c| c.total)
        .unwrap_or(0)
}

pub(crate) fn parse_jira_issue_comments_v2(val: &Value) -> Result<Vec<JiraComment>, String> {
    let parsed: AtlassianMcpV2CommentsResponse = decode_mcp_v2_json(val, "issue comments")?;
    Ok(parsed
        .comments
        .into_iter()
        .filter_map(|c| {
            let body = extract_adf_text(&c.body).trim().to_string();
            if body.is_empty() {
                return None;
            }
            let author = c.author.and_then(|a| {
                crate::text::trim_non_empty(a.display_name.as_deref())
                    .or_else(|| crate::text::trim_non_empty(a.name.as_deref()))
            });
            Some(JiraComment {
                author,
                created: crate::text::trim_non_empty(c.created.as_deref()),
                body,
            })
        })
        .collect())
}

#[derive(Debug)]
pub(crate) struct JiraProjectsPage {
    pub projects: Vec<JiraProject>,
    pub raw_count: usize,
    pub is_last: Option<bool>,
    pub total: Option<usize>,
}

pub(crate) fn parse_jira_projects_page_v2(val: &Value) -> Result<JiraProjectsPage, String> {
    let parsed: AtlassianMcpV2ProjectsResponse = decode_mcp_v2_json(val, "projects")?;
    let raw_count = parsed.values.len();
    let projects = parsed
        .values
        .into_iter()
        .filter(|p| !p.key.trim().is_empty())
        .map(|p| JiraProject {
            id: p.id,
            key: p.key,
            name: p.name,
        })
        .collect();
    Ok(JiraProjectsPage {
        projects,
        raw_count,
        is_last: parsed.is_last,
        total: parsed.total,
    })
}

pub(crate) fn finalize_jira_projects(projects: Vec<JiraProject>) -> Vec<JiraProject> {
    let mut seen = HashSet::new();
    let mut out: Vec<JiraProject> = projects
        .into_iter()
        .filter(|p| !p.key.trim().is_empty() && seen.insert(p.key.clone()))
        .collect();
    out.sort_by_key(|a| a.name.to_lowercase());
    out
}

pub(crate) fn should_stop_jira_projects_pagination(
    page: &JiraProjectsPage,
    next_start_at: usize,
    added_new: bool,
    page_size: usize,
) -> bool {
    if page.is_last == Some(true) || page.raw_count == 0 || !added_new {
        return true;
    }
    if let Some(total) = page.total {
        return next_start_at >= total;
    }
    if page.is_last == Some(false) {
        return false;
    }
    page.raw_count < page_size
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn parse_jira_projects_v2(val: &Value) -> Result<Vec<JiraProject>, String> {
    let page = parse_jira_projects_page_v2(val)?;
    Ok(finalize_jira_projects(page.projects))
}

pub(crate) fn parse_jira_issue_types_v2(val: &Value) -> Result<Vec<JiraIssueType>, String> {
    let parsed: AtlassianMcpV2IssueTypesResponse = decode_mcp_v2_json(val, "issue types")?;
    let mut seen = HashSet::new();
    Ok(parsed
        .issue_types
        .into_iter()
        .filter(|t| !t.name.trim().is_empty() && seen.insert(t.name.clone()))
        .map(|t| JiraIssueType {
            id: t.id,
            name: t.name,
            description: t.description,
            subtask: t.subtask.unwrap_or_else(|| t.hierarchy_level == Some(-1)),
        })
        .collect())
}

fn is_subtask_issue_type_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    lower == "sub-task"
        || lower == "subtask"
        || lower == "sub task"
        || lower.contains("sub-task")
        || lower.contains("subtask")
}

pub(crate) fn select_jira_subtask_issue_type(types: &[JiraIssueType]) -> Option<&str> {
    types
        .iter()
        .find(|t| t.subtask && is_subtask_issue_type_name(&t.name))
        .or_else(|| types.iter().find(|t| t.subtask))
        .or_else(|| types.iter().find(|t| is_subtask_issue_type_name(&t.name)))
        .map(|t| t.name.as_str())
}

pub(crate) fn parse_created_jira_issue_v2(
    val: &Value,
    fallback_summary: &str,
    tenant_url: Option<&str>,
) -> Result<CreatedJiraIssue, String> {
    let parsed: AtlassianMcpV2CreatedIssueResponse = decode_mcp_v2_json(val, "create issue")?;
    if parsed.key.trim().is_empty() {
        crate::logging::warn(
            "connectors.atlassian.parsers",
            "Atlassian MCP v2 createJiraIssue response contained empty issue key",
            serde_json::json!({ "response": val }),
        );
        return Err("Atlassian MCP v2 createJiraIssue response contained an empty key".to_string());
    }
    let url = issue_browse_url(tenant_url, &parsed.key, parsed.url);

    Ok(CreatedJiraIssue {
        key: parsed.key,
        id: parsed.id,
        summary: fallback_summary.to_string(),
        url,
    })
}

pub(crate) fn parse_jira_transitions_v2(val: &Value) -> Result<Vec<(String, String)>, String> {
    let parsed: JiraTransitionsResponseDto = decode_mcp_v2_json(val, "issue transitions")?;
    Ok(parsed
        .transitions
        .into_iter()
        .filter_map(|t| {
            let id = t.id.trim().to_string();
            if id.is_empty() {
                return None;
            }
            let status_name = t.to.map(|to| to.name).unwrap_or(t.name).trim().to_string();
            if status_name.is_empty() {
                return None;
            }
            Some((id, status_name))
        })
        .collect())
}

pub(crate) fn parse_jira_statuses_v2(val: &Value) -> Result<Vec<String>, String> {
    let parsed: JiraStatusesResponseDto = decode_mcp_v2_json(val, "jira statuses")?;
    let raw = match parsed {
        JiraStatusesResponseDto::List(items) => items,
        JiraStatusesResponseDto::Wrapped { statuses, values } => {
            if !statuses.is_empty() {
                statuses
            } else {
                values
            }
        }
    };
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in raw {
        let name = item.name.trim().to_string();
        if !name.is_empty() && seen.insert(name.to_ascii_lowercase()) {
            out.push(name);
        }
    }
    Ok(out)
}

pub(crate) fn parse_jira_statuses_from_search_v2(val: &Value) -> Result<Vec<String>, String> {
    let parsed: JiraSearchStatusResponseDto = decode_mcp_v2_json(val, "jira status search")?;
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for issue in parsed.issues {
        if let Some(name) = issue
            .fields
            .and_then(|f| f.status)
            .map(|s| s.name.trim().to_string())
            .filter(|s| !s.is_empty())
            && seen.insert(name.to_ascii_lowercase())
        {
            out.push(name);
        }
    }
    out.sort_by_key(|a| a.to_ascii_lowercase());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_build_jql_variants() {
        assert_eq!(build_jql(""), "updated >= -30d ORDER BY updated DESC");
        assert_eq!(build_jql("   "), "updated >= -30d ORDER BY updated DESC");
        assert_eq!(build_jql("SF-42"), "key = \"SF-42\"");
        assert_eq!(build_jql("ORDER BY updated DESC"), "ORDER BY updated DESC");
        assert_eq!(
            build_jql("(project = SF) AND assignee = currentUser()"),
            "(project = SF) AND assignee = currentUser()"
        );
        assert_eq!(
            build_jql("project = SF AND status != Done"),
            "project = SF AND status != Done"
        );
        assert_eq!(
            build_jql("login \"error\""),
            "text ~ \"login \\\"error\\\"\" ORDER BY updated DESC"
        );
    }

    #[test]
    fn test_extract_adf_text() {
        let adf = json!({
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [
                        { "type": "text", "text": "Hello " },
                        { "type": "text", "text": "world" }
                    ]
                },
                {
                    "type": "bulletList",
                    "content": [
                        {
                            "type": "listItem",
                            "content": [{ "type": "text", "text": "First item" }]
                        }
                    ]
                }
            ]
        });
        assert_eq!(extract_adf_text(&adf), "Hello world\n- First item");
    }

    #[test]
    fn test_extract_adf_markdown_formatting() {
        let adf = json!({
            "type": "doc",
            "content": [
                {
                    "type": "heading",
                    "attrs": { "level": 2 },
                    "content": [{ "type": "text", "text": "Acceptance Criteria" }]
                },
                {
                    "type": "paragraph",
                    "content": [
                        { "type": "text", "text": "Must support " },
                        { "type": "text", "text": "bold", "marks": [{ "type": "strong" }] },
                        { "type": "text", "text": ", " },
                        { "type": "text", "text": "italic", "marks": [{ "type": "em" }] },
                        { "type": "text", "text": ", " },
                        { "type": "text", "text": "code", "marks": [{ "type": "code" }] },
                        { "type": "text", "text": ", and " },
                        {
                            "type": "text",
                            "text": "links",
                            "marks": [{ "type": "link", "attrs": { "href": "https://example.com" } }]
                        }
                    ]
                },
                {
                    "type": "orderedList",
                    "content": [
                        { "type": "listItem", "content": [{ "type": "text", "text": "Step one" }] },
                        { "type": "listItem", "content": [{ "type": "text", "text": "Step two" }] }
                    ]
                },
                {
                    "type": "blockquote",
                    "content": [
                        { "type": "paragraph", "content": [{ "type": "text", "text": "Quoted note" }] }
                    ]
                },
                {
                    "type": "codeBlock",
                    "attrs": { "language": "rust" },
                    "content": [{ "type": "text", "text": "fn main() {}" }]
                },
                { "type": "rule" }
            ]
        });
        assert_eq!(
            extract_adf_text(&adf),
            "## Acceptance Criteria\nMust support **bold**, *italic*, `code`, and [links](https://example.com)\n1. Step one\n2. Step two\n> Quoted note\n```rust\nfn main() {}\n```\n---"
        );
    }

    #[test]
    fn test_parse_issue_summary_and_detail() {
        let search_payload = json!({
            "issues": [
                {
                    "key": "SF-101",
                    "fields": {
                        "summary": "Add Atlassian MCP v2 connector",
                        "status": { "name": "In Progress" },
                        "priority": { "name": "High" },
                        "issuetype": { "name": "Task" },
                        "assignee": { "displayName": "Kamil" },
                        "updated": "2026-11-21T10:00:00Z"
                    }
                }
            ]
        });

        let list = parse_issue_summary_list(&search_payload, Some("https://acme.atlassian.net"));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].key, "SF-101");
        assert_eq!(list[0].status.as_deref(), Some("In Progress"));
        assert_eq!(
            list[0].url.as_deref(),
            Some("https://acme.atlassian.net/browse/SF-101")
        );

        let detail_payload = json!({
            "key": "SF-101",
            "fields": {
                "summary": "Add Atlassian MCP v2 connector",
                "status": { "name": "In Progress" },
                "reporter": { "displayName": "Ada" },
                "labels": ["mcp", "jira"],
                "description": {
                    "type": "doc",
                    "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Implement OAuth 2.1 + DCR." }] }]
                },
                "comment": {
                    "comments": [
                        {
                            "author": { "displayName": "Ada" },
                            "created": "2026-11-21T11:00:00Z",
                            "body": "Looks good!"
                        }
                    ]
                }
            }
        });

        let detail = parse_issue_detail(
            &detail_payload,
            "SF-101",
            Some("https://acme.atlassian.net"),
        );
        assert_eq!(detail.key, "SF-101");
        assert_eq!(detail.description, "Implement OAuth 2.1 + DCR.");
        assert_eq!(detail.labels, vec!["mcp", "jira"]);
        assert_eq!(detail.comments.len(), 1);
        assert_eq!(detail.comments[0].body, "Looks good!");
    }

    #[test]
    fn test_parse_issue_summary_parent_subtask_and_backward_compat_deserialization() {
        let payload = json!({
            "issues": [
                {
                    "key": "SF-101",
                    "fields": {
                        "summary": "Parent story",
                        "status": { "name": "In Progress" },
                        "issuetype": { "name": "Story", "subtask": false },
                        "parent": { "key": "SF-1" }
                    }
                },
                {
                    "key": "SF-102",
                    "fields": {
                        "summary": "Child sub-task",
                        "status": { "name": "To Do" },
                        "issuetype": { "name": "Sub-task", "subtask": true },
                        "parent": { "key": " SF-101 " }
                    }
                },
                {
                    "key": "SF-103",
                    "fields": {
                        "summary": "Sub-task with blank parent",
                        "issuetype": { "name": "Sub-task", "subtask": true },
                        "parent": { "key": "   " }
                    }
                }
            ]
        });

        let list = parse_issue_summary_list(&payload, Some("https://acme.atlassian.net"));
        assert_eq!(list.len(), 3);

        assert_eq!(list[0].key, "SF-101");
        assert_eq!(list[0].parent_key.as_deref(), Some("SF-1"));
        assert!(!list[0].is_subtask);

        assert_eq!(list[1].key, "SF-102");
        assert_eq!(list[1].parent_key.as_deref(), Some("SF-101"));
        assert!(list[1].is_subtask);

        assert_eq!(list[2].key, "SF-103");
        assert_eq!(list[2].parent_key, None);
        assert!(list[2].is_subtask);

        // Existing serialized payload without parent_key / is_subtask deserializes with defaults
        let legacy_json = r#"{
            "key": "SF-99",
            "summary": "Legacy issue",
            "status": "Open",
            "priority": null,
            "issue_type": "Task",
            "assignee": null,
            "updated": null,
            "url": null
        }"#;
        let deserialized: JiraIssueSummary = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(deserialized.key, "SF-99");
        assert_eq!(deserialized.parent_key, None);
        assert!(!deserialized.is_subtask);
        assert_eq!(deserialized.subtask_count, 0);
        assert!(deserialized.subtasks.is_empty());
    }

    #[test]
    fn test_parse_issue_summary_list_parses_fields_subtasks_for_stories() {
        let payload = json!({
            "issues": [
                {
                    "key": "SF-200",
                    "fields": {
                        "summary": "Story with nested subtasks",
                        "status": { "name": "In Progress" },
                        "issuetype": { "name": "Story", "subtask": false },
                        "subtasks": [
                            {
                                "id": "10201",
                                "key": "SF-201",
                                "fields": {
                                    "summary": "First inline sub-task",
                                    "status": { "name": "To Do" },
                                    "priority": { "name": "High" },
                                    "issuetype": { "name": "Sub-task", "subtask": true }
                                }
                            },
                            {
                                "id": "10202",
                                "key": "SF-202",
                                "fields": {
                                    "summary": "Second inline sub-task",
                                    "status": { "name": "Done" }
                                }
                            }
                        ]
                    }
                },
                {
                    "key": "SF-203",
                    "fields": {
                        "summary": "Standalone story",
                        "issuetype": { "name": "Story", "subtask": false },
                        "subtasks": []
                    }
                }
            ]
        });

        let list = parse_issue_summary_list(&payload, Some("https://acme.atlassian.net"));
        assert_eq!(list.len(), 2);

        assert_eq!(list[0].key, "SF-200");
        assert!(!list[0].is_subtask);
        assert_eq!(list[0].subtask_count, 2);
        assert_eq!(list[0].subtasks.len(), 2);

        assert_eq!(list[0].subtasks[0].key, "SF-201");
        assert_eq!(list[0].subtasks[0].summary, "First inline sub-task");
        assert_eq!(list[0].subtasks[0].status.as_deref(), Some("To Do"));
        assert_eq!(list[0].subtasks[0].priority.as_deref(), Some("High"));
        assert_eq!(list[0].subtasks[0].issue_type.as_deref(), Some("Sub-task"));
        assert_eq!(list[0].subtasks[0].parent_key.as_deref(), Some("SF-200"));
        assert!(list[0].subtasks[0].is_subtask);
        assert_eq!(
            list[0].subtasks[0].url.as_deref(),
            Some("https://acme.atlassian.net/browse/SF-201")
        );

        assert_eq!(list[0].subtasks[1].key, "SF-202");
        assert_eq!(list[0].subtasks[1].parent_key.as_deref(), Some("SF-200"));
        assert!(list[0].subtasks[1].is_subtask);
        assert_eq!(list[0].subtasks[1].status.as_deref(), Some("Done"));

        assert_eq!(list[1].key, "SF-203");
        assert_eq!(list[1].subtask_count, 0);
        assert!(list[1].subtasks.is_empty());
    }

    #[test]
    fn test_parse_issue_summary_list_preserves_parent_on_missing_or_unexpected_subtask_fields() {
        let payload = json!({
            "data": {
                "issues": {
                    "nodes": [
                        {
                            "key": "SF-301",
                            "fields": {
                                "summary": "Story with null subtasks",
                                "status": { "name": "To Do" },
                                "issuetype": null,
                                "parent": { "key": "EPIC-1" },
                                "subtasks": null
                            }
                        },
                        {
                            "key": "SF-302",
                            "fields": {
                                "summary": "Story with wrapped subtasks and malformed entries",
                                "status": { "name": "In Progress" },
                                "issuetype": { "name": "Story", "subtask": true },
                                "parent": "EPIC-1",
                                "subtasks": {
                                    "total": 3,
                                    "nodes": [
                                        null,
                                        { "id": "missing-key" },
                                        { "key": "SF-302", "fields": { "summary": "Self reference" } },
                                        { "key": "SF-303", "fields": { "summary": "Valid child 1" } },
                                        { "key": "sf-303", "fields": { "summary": "Duplicate child 1" } },
                                        "SF-304"
                                    ]
                                }
                            }
                        },
                        {
                            "key": "SF-305",
                            "fields": {
                                "summary": "Story with unexpected string subtasks",
                                "subtasks": "unexpected-shape"
                            }
                        }
                    ]
                }
            }
        });

        let list = parse_issue_summary_list(&payload, Some("https://acme.atlassian.net"));
        assert_eq!(list.len(), 3);

        assert_eq!(list[0].key, "SF-301");
        assert_eq!(list[0].parent_key.as_deref(), Some("EPIC-1"));
        assert!(!list[0].is_subtask);
        assert_eq!(list[0].subtask_count, 0);
        assert!(list[0].subtasks.is_empty());

        assert_eq!(list[1].key, "SF-302");
        assert_eq!(list[1].parent_key.as_deref(), Some("EPIC-1"));
        // Has sub-tasks, so unexpected issuetype.subtask=true must not hide it as a sub-task
        assert!(!list[1].is_subtask);
        assert_eq!(list[1].subtask_count, 3);
        assert_eq!(list[1].subtasks.len(), 2);
        assert_eq!(list[1].subtasks[0].key, "SF-303");
        assert_eq!(list[1].subtasks[0].parent_key.as_deref(), Some("SF-302"));
        assert!(list[1].subtasks[0].is_subtask);
        assert_eq!(list[1].subtasks[1].key, "SF-304");
        assert_eq!(list[1].subtasks[1].parent_key.as_deref(), Some("SF-302"));
        assert!(list[1].subtasks[1].is_subtask);

        assert_eq!(list[2].key, "SF-305");
        assert!(!list[2].is_subtask);
        assert_eq!(list[2].subtask_count, 0);
        assert!(list[2].subtasks.is_empty());
    }

    #[test]
    fn test_parse_jira_projects_issue_types_and_created_issue() {
        let projects_val = json!({
            "values": [
                { "id": "10002", "key": "WEB", "name": "Web App" },
                { "id": "10001", "key": "API", "name": "API Core" },
                { "id": "10001", "key": "API", "name": "API Core Duplicate" }
            ]
        });
        let projects = parse_jira_projects_v2(&projects_val).unwrap();
        assert_eq!(projects.len(), 2);
        assert_eq!(projects[0].key, "API");
        assert_eq!(projects[1].key, "WEB");
        assert!(parse_jira_projects_v2(&json!("not valid json")).is_err());

        let types_val = json!({
            "issueTypes": [
                { "id": "10010", "name": "Story", "description": "User story" },
                { "id": "10011", "name": "Bug" }
            ]
        });
        let types = parse_jira_issue_types_v2(&types_val).unwrap();
        assert_eq!(types.len(), 2);
        assert_eq!(types[0].name, "Story");
        assert_eq!(types[1].name, "Bug");
        assert!(parse_jira_issue_types_v2(&json!({"unexpected": []})).is_err());

        let created_val = json!({
            "id": "55555",
            "key": "WEB-42",
            "self": "https://api.atlassian.com/ex/jira/abc/rest/api/3/issue/55555"
        });
        let created = parse_created_jira_issue_v2(
            &created_val,
            "Fix login redirect",
            Some("https://acme.atlassian.net"),
        )
        .unwrap();
        assert_eq!(created.key, "WEB-42");
        assert_eq!(created.id.as_deref(), Some("55555"));
        assert_eq!(created.summary, "Fix login redirect");
        assert_eq!(
            created.url.as_deref(),
            Some("https://acme.atlassian.net/browse/WEB-42")
        );
        assert!(parse_created_jira_issue_v2(&json!({"id": "55555"}), "Missing key", None).is_err());

        // Wrapped {"data": ...} responses from live Atlassian MCP v2
        let wrapped_projects = json!({ "data": projects_val });
        assert_eq!(parse_jira_projects_v2(&wrapped_projects).unwrap().len(), 2);

        let wrapped_types = json!({ "data": types_val });
        assert_eq!(parse_jira_issue_types_v2(&wrapped_types).unwrap().len(), 2);

        let wrapped_created = json!({ "data": created_val });
        assert_eq!(
            parse_created_jira_issue_v2(&wrapped_created, "Fix login redirect", None)
                .unwrap()
                .key,
            "WEB-42"
        );

        let wrapped_comments = json!({
            "data": {
                "comments": [
                    {
                        "author": { "displayName": "Ada" },
                        "created": "2026-11-30T10:00:00Z",
                        "body": "Looks ready"
                    }
                ]
            }
        });
        let comments = parse_jira_issue_comments_v2(&wrapped_comments).unwrap();
        assert_eq!(comments.len(), 1);
        assert_eq!(comments[0].author.as_deref(), Some("Ada"));
        assert_eq!(comments[0].body, "Looks ready");
    }

    #[test]
    fn test_parse_issue_comment_total_v2() {
        let wrapped = json!({ "data": { "fields": { "comment": { "total": 3 } } } });
        assert_eq!(parse_issue_comment_total_v2(&wrapped), 3);

        let stringified = json!(r#"{"data":{"fields":{"comment":{"total":2}}}}"#);
        assert_eq!(parse_issue_comment_total_v2(&stringified), 2);

        let without_comment = json!({ "data": { "fields": {} } });
        assert_eq!(parse_issue_comment_total_v2(&without_comment), 0);
    }

    #[test]
    fn test_jira_projects_pagination_metadata_and_stopping() {
        let first_page_val = json!({
            "data": {
                "isLast": false,
                "startAt": 0,
                "maxResults": 50,
                "total": 52,
                "values": [
                    { "id": "10002", "key": "WEB", "name": "Web App" },
                    { "id": "10001", "key": "API", "name": "API Core" }
                ]
            }
        });
        let first_page = parse_jira_projects_page_v2(&first_page_val).unwrap();
        assert_eq!(first_page.raw_count, 2);
        assert_eq!(first_page.is_last, Some(false));
        assert_eq!(first_page.total, Some(52));
        assert!(!should_stop_jira_projects_pagination(
            &first_page,
            2,
            true,
            50
        ));
        // Stops if no new keys were added (e.g. server ignored startAt)
        assert!(should_stop_jira_projects_pagination(
            &first_page,
            2,
            false,
            50
        ));
        // Stops when next_start_at reaches total
        assert!(should_stop_jira_projects_pagination(
            &first_page,
            52,
            true,
            50
        ));

        let last_page_val = json!({
            "data": {
                "isLast": true,
                "values": [
                    { "id": "10003", "key": "OPS", "name": "Operations" }
                ]
            }
        });
        let last_page = parse_jira_projects_page_v2(&last_page_val).unwrap();
        assert!(should_stop_jira_projects_pagination(
            &last_page, 53, true, 50
        ));

        // Omitted pagination fields: stops when raw_count < page_size, continues when == page_size
        let minimal_page = parse_jira_projects_page_v2(&json!({
            "values": [{ "id": "10004", "key": "DOC", "name": "Docs" }]
        }))
        .unwrap();
        assert!(should_stop_jira_projects_pagination(
            &minimal_page,
            1,
            true,
            50
        ));
        assert!(!should_stop_jira_projects_pagination(
            &minimal_page,
            1,
            true,
            1
        ));
    }

    #[test]
    fn test_finalize_jira_projects_dedupes_and_sorts_across_pages() {
        let finalized = finalize_jira_projects(vec![
            JiraProject {
                id: "1".into(),
                key: "ZEB".into(),
                name: "Zebra".into(),
            },
            JiraProject {
                id: "2".into(),
                key: "alp".into(),
                name: "alpha".into(),
            },
            JiraProject {
                id: "1".into(),
                key: "ZEB".into(),
                name: "Zebra Duplicate".into(),
            },
            JiraProject {
                id: "3".into(),
                key: "   ".into(),
                name: "Blank Key".into(),
            },
        ]);
        assert_eq!(finalized.len(), 2);
        assert_eq!(finalized[0].key, "alp");
        assert_eq!(finalized[1].key, "ZEB");
    }

    #[test]
    fn test_parse_jira_transitions_and_statuses_v2() {
        let transitions_val = json!({
            "transitions": [
                { "id": "11", "name": "Start Progress", "to": { "name": "In Progress" } },
                { "id": "21", "name": "Done", "to": { "name": "Done" } }
            ]
        });
        let transitions = parse_jira_transitions_v2(&transitions_val).unwrap();
        assert_eq!(
            transitions,
            vec![
                ("11".to_string(), "In Progress".to_string()),
                ("21".to_string(), "Done".to_string()),
            ]
        );

        let statuses_val = json!([
            { "name": "To Do" },
            { "name": "In Progress" },
            { "name": "in progress" },
            { "name": "Done" }
        ]);
        assert_eq!(
            parse_jira_statuses_v2(&statuses_val).unwrap(),
            vec!["To Do", "In Progress", "Done"]
        );

        let search_val = json!({
            "issues": [
                { "fields": { "status": { "name": "In Review" } } },
                { "fields": { "status": { "name": "Done" } } },
                { "fields": { "status": { "name": "in review" } } }
            ]
        });
        assert_eq!(
            parse_jira_statuses_from_search_v2(&search_val).unwrap(),
            vec!["Done", "In Review"]
        );

        assert!(parse_jira_transitions_v2(&json!("not-json")).is_err());
    }

    #[test]
    fn test_select_jira_subtask_issue_type_prefers_subtask_flag_and_name_fallback() {
        let with_flag = vec![
            JiraIssueType {
                id: "1".into(),
                name: "Story".into(),
                description: None,
                subtask: false,
            },
            JiraIssueType {
                id: "2".into(),
                name: "Child Work".into(),
                description: None,
                subtask: true,
            },
        ];
        assert_eq!(
            select_jira_subtask_issue_type(&with_flag),
            Some("Child Work")
        );

        let parsed = parse_jira_issue_types_v2(&json!({
            "issueTypes": [
                { "id": "10", "name": "Story", "hierarchyLevel": 0 },
                { "id": "11", "name": "Sub-task", "hierarchyLevel": -1 }
            ]
        }))
        .unwrap();
        assert!(!parsed[0].subtask);
        assert!(parsed[1].subtask);
        assert_eq!(select_jira_subtask_issue_type(&parsed), Some("Sub-task"));

        let name_fallback = vec![JiraIssueType {
            id: "3".into(),
            name: "Subtask".into(),
            description: None,
            subtask: false,
        }];
        assert_eq!(
            select_jira_subtask_issue_type(&name_fallback),
            Some("Subtask")
        );

        let none = vec![JiraIssueType {
            id: "4".into(),
            name: "Bug".into(),
            description: None,
            subtask: false,
        }];
        assert_eq!(select_jira_subtask_issue_type(&none), None);
    }
}
