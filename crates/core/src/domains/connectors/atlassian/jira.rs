use super::oauth::{
    AtlassianEndpoints, AtlassianSite, connect_atlassian_mcp_session, ensure_valid_access_token,
    fetch_accessible_sites, fetch_user_profile, has_jira_write_scope, resolve_cloud_id,
};
use super::parsers::{
    CreatedJiraIssue, JiraIssueDetail, JiraIssueSummary, JiraIssueType, JiraProject, build_jql,
    finalize_jira_projects, parse_created_jira_issue_v2, parse_issue_comment_total_v2,
    parse_issue_detail, parse_issue_summary_list, parse_jira_issue_comments_v2,
    parse_jira_issue_types_v2, parse_jira_projects_page_v2, parse_jira_statuses_from_search_v2,
    parse_jira_statuses_v2, parse_jira_transitions_v2, select_jira_subtask_issue_type,
    should_stop_jira_projects_pagination,
};
use crate::domains::connectors::mcp::McpClient;
use crate::domains::connectors::repository::{ConnectorRecord, upsert_connector};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashSet;
use std::sync::Mutex;

const TOOL_LIST_JIRA_PROJECTS: &str = "listJiraProjects";
const TOOL_GET_VISIBLE_JIRA_PROJECTS: &str = "getVisibleJiraProjects";
const TOOL_LIST_JIRA_ISSUE_TYPES_METADATA: &str = "listJiraProjectIssueTypesMetadata";
const TOOL_GET_JIRA_ISSUE_TYPES_METADATA: &str = "getJiraProjectIssueTypesMetadata";
const TOOL_SEARCH_JIRA_ISSUES_USING_JQL: &str = "searchJiraIssuesUsingJql";
const TOOL_GET_JIRA_ISSUE: &str = "getJiraIssue";
const TOOL_LIST_JIRA_ISSUE_COMMENTS: &str = "listJiraIssueComments";
const TOOL_CREATE_JIRA_ISSUE: &str = "createJiraIssue";
const TOOL_GET_TRANSITIONS_FOR_JIRA_ISSUE: &str = "getTransitionsForJiraIssue";
const TOOL_TRANSITION_JIRA_ISSUE: &str = "transitionJiraIssue";
const TOOL_EDIT_JIRA_ISSUE: &str = "editJiraIssue";
const TOOL_GET_JIRA_STATUSES: &str = "getJiraStatuses";
const TOOL_LIST_JIRA_STATUSES: &str = "listJiraStatuses";

const JIRA_PROJECTS_PAGE_SIZE: usize = 50;
const MAX_JIRA_PROJECT_PAGES: usize = 40;
const JIRA_SEARCH_SUMMARY_FIELDS: &[&str] = &[
    "summary",
    "status",
    "priority",
    "issuetype",
    "assignee",
    "updated",
    "parent",
    "subtasks",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UpdatedJiraIssue {
    pub key: String,
    pub summary: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreatedJiraIssueWithSubtasks {
    pub main_issue: CreatedJiraIssue,
    pub subtasks: Vec<CreatedJiraIssue>,
    pub failed_subtasks: Vec<crate::domains::issues::FailedSubtaskCreation>,
}

pub struct CreateAtlassianIssueParams<'a> {
    pub project_key: &'a str,
    pub issue_type_name: &'a str,
    pub summary: &'a str,
    pub description: &'a str,
    pub labels: &'a [String],
}

pub struct CreateAtlassianIssueWithSubtasksParams<'a> {
    pub project_key: &'a str,
    pub issue_type_name: &'a str,
    pub summary: &'a str,
    pub description: &'a str,
    pub labels: &'a [String],
    pub subtasks: &'a [crate::domains::issues::SubtaskDraft],
}

pub struct UpdateAtlassianIssueContentParams<'a> {
    pub issue_key: &'a str,
    pub summary: &'a str,
    pub description: &'a str,
}

fn record_token_or_empty(record: &ConnectorRecord) -> String {
    record.access_token.clone().unwrap_or_default()
}

fn select_mcp_tool<'a>(
    tools: &HashSet<String>,
    preferred: &'a str,
    fallback: &'a str,
) -> Option<&'a str> {
    if tools.is_empty() || tools.contains(preferred) {
        Some(preferred)
    } else if tools.contains(fallback) {
        Some(fallback)
    } else {
        None
    }
}

fn map_jira_write_error(err: String) -> String {
    let lower = err.to_ascii_lowercase();
    if lower.contains("forbidden") || lower.contains("scope") {
        format!(
            "{err}. Try disconnecting and reconnecting Atlassian MCP v2 in Settings → Connectors to grant Jira write access."
        )
    } else {
        err
    }
}

fn build_jql_search_args(cloud_id: &str, jql: &str, limit: u32) -> serde_json::Value {
    json!({
        "cloudId": cloud_id,
        "jql": jql,
        "maxResults": limit,
        "fields": JIRA_SEARCH_SUMMARY_FIELDS
    })
}

fn summarize_jira_mcp_response(payload: &serde_json::Value) -> serde_json::Value {
    match payload {
        serde_json::Value::Object(map) => {
            let mut summary = serde_json::Map::new();
            summary.insert("status".to_string(), json!("ok"));
            summary.insert("kind".to_string(), json!("object"));
            if let Some(issues) = map.get("issues").and_then(|v| v.as_array()) {
                summary.insert("issue_count".to_string(), json!(issues.len()));
            }
            if let Some(values) = map.get("values").and_then(|v| v.as_array()) {
                summary.insert("value_count".to_string(), json!(values.len()));
            }
            if let Some(key) = map.get("key").and_then(|v| v.as_str()) {
                summary.insert("issue_key".to_string(), json!(key));
            }
            serde_json::Value::Object(summary)
        }
        serde_json::Value::Array(items) => json!({
            "status": "ok",
            "kind": "array",
            "count": items.len(),
        }),
        serde_json::Value::String(s) => json!({
            "status": "ok",
            "kind": "string",
            "bytes": s.len(),
        }),
        _ => json!({
            "status": "ok",
            "kind": "scalar",
        }),
    }
}

async fn call_jira_mcp_tool(
    mcp: &mut McpClient,
    tool_name: &str,
    args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let started_at = std::time::Instant::now();
    let token = mcp.access_token().to_string();
    let redacted_args = crate::logging::redact_json_with_secrets(args.clone(), &[token.as_str()]);
    let request_meta = json!({
        "tool_name": tool_name,
        "arguments": redacted_args,
    });

    match mcp.call_tool(tool_name, args).await {
        Ok(payload) => {
            let duration_ms = started_at.elapsed().as_millis() as u64;
            crate::logging::debug(
                "connectors.atlassian.jira",
                "Jira MCP tool call completed",
                json!({
                    "tool_name": tool_name,
                    "duration_ms": duration_ms,
                    "request": request_meta,
                    "response": summarize_jira_mcp_response(&payload),
                }),
            );
            Ok(payload)
        }
        Err(err) => {
            let duration_ms = started_at.elapsed().as_millis() as u64;
            let redacted_err =
                crate::logging::redact_known_secret(&crate::logging::redact_string(&err), &token);
            crate::logging::debug(
                "connectors.atlassian.jira",
                "Jira MCP tool call failed",
                json!({
                    "tool_name": tool_name,
                    "duration_ms": duration_ms,
                    "request": request_meta,
                    "response": { "status": "error" },
                    "origin_error": redacted_err,
                }),
            );
            Err(err)
        }
    }
}

pub async fn search_atlassian_issues_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    query: &str,
    max_results: Option<u32>,
    endpoints: &AtlassianEndpoints,
) -> Result<Vec<JiraIssueSummary>, String> {
    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    let jql = build_jql(query);
    let limit = max_results.unwrap_or(25).clamp(1, 50);

    if tools.contains(TOOL_SEARCH_JIRA_ISSUES_USING_JQL) || tools.is_empty() {
        let cloud_id =
            resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;
        let payload = call_jira_mcp_tool(
            &mut mcp,
            TOOL_SEARCH_JIRA_ISSUES_USING_JQL,
            build_jql_search_args(&cloud_id, &jql, limit),
        )
        .await?;

        let mut parsed = parse_issue_summary_list(&payload, record.tenant_url.as_deref());
        if !parsed.is_empty() {
            return Ok(parsed);
        }

        // If the account has multiple accessible sites, try the other sites in case
        // the queried project lives on a different Atlassian site.
        let mut sites: Vec<AtlassianSite> = record
            .sites_json
            .as_deref()
            .and_then(|raw| serde_json::from_str(raw).ok())
            .unwrap_or_default();
        if sites.is_empty() {
            sites =
                fetch_accessible_sites(http, &record_token_or_empty(&record), &mut mcp, endpoints)
                    .await;
            if !sites.is_empty() {
                record.sites_json = serde_json::to_string(&sites).ok();
                if let Ok(conn) = crate::diagnostics::lock_db_mutex(
                    conn_mutex,
                    "atlassian_mcp::cache_accessible_sites",
                ) {
                    let _ = upsert_connector(&conn, &record);
                }
            }
        }

        for site in sites.into_iter().filter(|s| s.id != cloud_id).take(5) {
            if let Ok(alt_payload) = call_jira_mcp_tool(
                &mut mcp,
                TOOL_SEARCH_JIRA_ISSUES_USING_JQL,
                build_jql_search_args(&site.id, &jql, limit),
            )
            .await
            {
                let alt_parsed = parse_issue_summary_list(&alt_payload, Some(&site.url));
                if !alt_parsed.is_empty() {
                    record.tenant_id = Some(site.id);
                    record.tenant_name = Some(site.name);
                    record.tenant_url = Some(site.url);
                    if let Ok(conn) = crate::diagnostics::lock_db_mutex(
                        conn_mutex,
                        "atlassian_mcp::switch_tenant_on_search",
                    ) {
                        let _ = upsert_connector(&conn, &record);
                    }
                    return Ok(alt_parsed);
                }
            }
        }

        crate::logging::warn(
            "connectors.atlassian.jira",
            "Jira JQL search returned zero parsed issues",
            json!({
                "request": {
                    "tool_name": TOOL_SEARCH_JIRA_ISSUES_USING_JQL,
                    "jql": jql,
                },
                "response": payload,
            }),
        );
        parsed.clear();
        return Ok(parsed);
    }

    let payload = if tools.contains("searchAtlassian") {
        call_jira_mcp_tool(&mut mcp, "searchAtlassian", json!({ "query": query })).await?
    } else if tools.contains("search") {
        call_jira_mcp_tool(&mut mcp, "search", json!({ "query": query })).await?
    } else {
        return Err(
            "No Jira issue search tool is available on this Atlassian MCP connection".to_string(),
        );
    };

    Ok(parse_issue_summary_list(
        &payload,
        record.tenant_url.as_deref(),
    ))
}

pub async fn get_atlassian_issue_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    issue_key: &str,
    endpoints: &AtlassianEndpoints,
) -> Result<JiraIssueDetail, String> {
    let trimmed_key = issue_key.trim();
    if trimmed_key.is_empty() {
        return Err("Issue key is required".to_string());
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;

    let mut resolved_cloud_id: Option<String> = None;
    let payload = if tools.contains(TOOL_GET_JIRA_ISSUE) || tools.is_empty() {
        let cloud_id =
            resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;
        resolved_cloud_id = Some(cloud_id.clone());
        call_jira_mcp_tool(
            &mut mcp,
            TOOL_GET_JIRA_ISSUE,
            json!({
                "cloudId": cloud_id,
                "issueIdOrKey": trimmed_key,
                "view": "evidence"
            }),
        )
        .await?
    } else if tools.contains("fetchAtlassian") {
        call_jira_mcp_tool(&mut mcp, "fetchAtlassian", json!({ "id": trimmed_key })).await?
    } else if tools.contains("fetch") {
        call_jira_mcp_tool(&mut mcp, "fetch", json!({ "id": trimmed_key })).await?
    } else {
        return Err(
            "No Jira issue read tool is available on this Atlassian MCP connection".to_string(),
        );
    };

    let mut detail = parse_issue_detail(&payload, trimmed_key, record.tenant_url.as_deref());
    if detail.comments.is_empty()
        && tools.contains(TOOL_LIST_JIRA_ISSUE_COMMENTS)
        && let Some(cloud_id) = resolved_cloud_id
        && parse_issue_comment_total_v2(&payload) > 0
        && let Ok(comments_payload) = call_jira_mcp_tool(
            &mut mcp,
            TOOL_LIST_JIRA_ISSUE_COMMENTS,
            json!({
                "cloudId": cloud_id,
                "issueIdOrKey": trimmed_key,
                "maxResults": 50
            }),
        )
        .await
        && let Ok(comments) = parse_jira_issue_comments_v2(&comments_payload)
    {
        detail.comments = comments;
    }
    if detail.summary == "(No summary)" {
        crate::logging::warn(
            "connectors.atlassian.jira",
            "Jira issue detail returned without summary",
            json!({
                "request": {
                    "tool_name": TOOL_GET_JIRA_ISSUE,
                    "issue_key": trimmed_key,
                },
                "response": payload,
            }),
        );
    }
    Ok(detail)
}

pub async fn list_atlassian_projects_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    endpoints: &AtlassianEndpoints,
) -> Result<Vec<JiraProject>, String> {
    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;

    let tool_name = select_mcp_tool(
        &tools,
        TOOL_LIST_JIRA_PROJECTS,
        TOOL_GET_VISIBLE_JIRA_PROJECTS,
    )
    .ok_or_else(|| {
        format!(
            "The connected Atlassian MCP session does not expose {TOOL_LIST_JIRA_PROJECTS}. You can still type the Jira project key manually."
        )
    })?;

    let mut all_projects = Vec::new();
    let mut seen_keys = HashSet::new();
    let mut start_at: usize = 0;

    for _ in 0..MAX_JIRA_PROJECT_PAGES {
        let payload = call_jira_mcp_tool(
            &mut mcp,
            tool_name,
            json!({
                "cloudId": cloud_id,
                "action": "create",
                "startAt": start_at,
                "maxResults": JIRA_PROJECTS_PAGE_SIZE
            }),
        )
        .await?;

        let page = parse_jira_projects_page_v2(&payload)?;
        let mut added_new = false;
        for project in &page.projects {
            if seen_keys.insert(project.key.clone()) {
                added_new = true;
            }
        }
        let next_start_at = start_at + page.raw_count;
        let stop = should_stop_jira_projects_pagination(
            &page,
            next_start_at,
            added_new,
            JIRA_PROJECTS_PAGE_SIZE,
        );
        all_projects.extend(page.projects);

        if stop {
            break;
        }
        start_at = next_start_at;
    }

    Ok(finalize_jira_projects(all_projects))
}

pub async fn list_atlassian_issue_types_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_key: &str,
    endpoints: &AtlassianEndpoints,
) -> Result<Vec<JiraIssueType>, String> {
    let trimmed_key = project_key.trim();
    if trimmed_key.is_empty() {
        return Err("Jira project key is required".to_string());
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;

    let tool_name = select_mcp_tool(
        &tools,
        TOOL_LIST_JIRA_ISSUE_TYPES_METADATA,
        TOOL_GET_JIRA_ISSUE_TYPES_METADATA,
    )
    .ok_or_else(|| {
        format!(
            "The connected Atlassian MCP session does not expose {TOOL_LIST_JIRA_ISSUE_TYPES_METADATA}. You can still type the issue type manually."
        )
    })?;

    let payload = call_jira_mcp_tool(
        &mut mcp,
        tool_name,
        json!({
            "cloudId": cloud_id,
            "projectIdOrKey": trimmed_key
        }),
    )
    .await?;

    parse_jira_issue_types_v2(&payload)
}

async fn call_create_jira_issue_v2(
    mcp: &mut McpClient,
    cloud_id: &str,
    params: CreateAtlassianIssueParams<'_>,
    parent_key: Option<&str>,
    tenant_url: Option<&str>,
) -> Result<CreatedJiraIssue, String> {
    let mut args = json!({
        "cloudId": cloud_id,
        "projectKey": params.project_key.trim(),
        "issueType": params.issue_type_name.trim(),
        "summary": params.summary.trim(),
        "description": params.description,
        "contentFormat": "markdown",
    });
    if let Some(obj) = args.as_object_mut() {
        if !params.labels.is_empty() {
            obj.insert("labels".to_string(), json!(params.labels));
        }
        if let Some(parent) = parent_key
            && !parent.trim().is_empty()
        {
            obj.insert("parent".to_string(), json!(parent.trim()));
        }
    }

    let payload = call_jira_mcp_tool(mcp, TOOL_CREATE_JIRA_ISSUE, args)
        .await
        .map_err(map_jira_write_error)?;

    parse_created_jira_issue_v2(&payload, params.summary.trim(), tenant_url)
}

async fn resolve_jira_subtask_type_for_project(
    mcp: &mut McpClient,
    tools: &HashSet<String>,
    cloud_id: &str,
    project_key: &str,
) -> Result<String, String> {
    let tool_name = select_mcp_tool(
        tools,
        TOOL_LIST_JIRA_ISSUE_TYPES_METADATA,
        TOOL_GET_JIRA_ISSUE_TYPES_METADATA,
    );
    let Some(tool_name) = tool_name else {
        return Ok("Sub-task".to_string());
    };
    let payload = call_jira_mcp_tool(
        mcp,
        tool_name,
        json!({
            "cloudId": cloud_id,
            "projectIdOrKey": project_key
        }),
    )
    .await?;
    let types = parse_jira_issue_types_v2(&payload)?;
    select_jira_subtask_issue_type(&types)
        .map(str::to_string)
        .ok_or_else(|| {
            format!("Jira project {project_key} does not have a sub-task issue type configured.")
        })
}

pub async fn create_atlassian_issue_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: CreateAtlassianIssueParams<'_>,
    endpoints: &AtlassianEndpoints,
) -> Result<CreatedJiraIssue, String> {
    let project_key = params.project_key.trim();
    let issue_type_name = params.issue_type_name.trim();
    let summary = params.summary.trim();
    if project_key.is_empty() {
        return Err("Jira project key is required".to_string());
    }
    if issue_type_name.is_empty() {
        return Err("Jira issue type is required".to_string());
    }
    if summary.is_empty() {
        return Err("Issue title is required".to_string());
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    if !tools.is_empty() && !tools.contains(TOOL_CREATE_JIRA_ISSUE) {
        return Err(
            "Atlassian MCP does not have permission to create Jira issues. Please disconnect and reconnect Atlassian MCP v2 in Settings → Connectors to grant write access."
                .to_string(),
        );
    }

    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;
    call_create_jira_issue_v2(
        &mut mcp,
        &cloud_id,
        CreateAtlassianIssueParams {
            project_key,
            issue_type_name,
            summary,
            description: params.description,
            labels: params.labels,
        },
        None,
        record.tenant_url.as_deref(),
    )
    .await
}

pub async fn create_atlassian_issue_with_subtasks_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: CreateAtlassianIssueWithSubtasksParams<'_>,
    endpoints: &AtlassianEndpoints,
) -> Result<CreatedJiraIssueWithSubtasks, String> {
    let project_key = params.project_key.trim();
    let issue_type_name = params.issue_type_name.trim();
    let summary = params.summary.trim();
    if project_key.is_empty() {
        return Err("Jira project key is required".to_string());
    }
    if issue_type_name.is_empty() {
        return Err("Jira issue type is required".to_string());
    }
    if summary.is_empty() {
        return Err("Issue title is required".to_string());
    }
    for (idx, sub) in params.subtasks.iter().enumerate() {
        if sub.title.trim().is_empty() {
            return Err(format!("Sub-task {} title cannot be empty", idx + 1));
        }
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    if !tools.is_empty() && !tools.contains(TOOL_CREATE_JIRA_ISSUE) {
        return Err(
            "Atlassian MCP does not have permission to create Jira issues. Please disconnect and reconnect Atlassian MCP v2 in Settings → Connectors to grant write access."
                .to_string(),
        );
    }

    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;
    let subtask_type_name = if params.subtasks.is_empty() {
        String::new()
    } else {
        resolve_jira_subtask_type_for_project(&mut mcp, &tools, &cloud_id, project_key).await?
    };

    let main_issue = call_create_jira_issue_v2(
        &mut mcp,
        &cloud_id,
        CreateAtlassianIssueParams {
            project_key,
            issue_type_name,
            summary,
            description: params.description,
            labels: params.labels,
        },
        None,
        record.tenant_url.as_deref(),
    )
    .await?;

    let mut subtasks = Vec::with_capacity(params.subtasks.len());
    let mut failed_subtasks = Vec::new();
    for (index, sub) in params.subtasks.iter().enumerate() {
        let sub_title = sub.title.trim();
        match call_create_jira_issue_v2(
            &mut mcp,
            &cloud_id,
            CreateAtlassianIssueParams {
                project_key,
                issue_type_name: &subtask_type_name,
                summary: sub_title,
                description: &sub.description,
                labels: params.labels,
            },
            Some(&main_issue.key),
            record.tenant_url.as_deref(),
        )
        .await
        {
            Ok(created_sub) => subtasks.push(created_sub),
            Err(error) => failed_subtasks.push(crate::domains::issues::FailedSubtaskCreation {
                index,
                title: sub_title.to_string(),
                error,
            }),
        }
    }

    Ok(CreatedJiraIssueWithSubtasks {
        main_issue,
        subtasks,
        failed_subtasks,
    })
}

pub async fn list_atlassian_statuses_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    endpoints: &AtlassianEndpoints,
) -> Result<Vec<String>, String> {
    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;

    if let Some(status_tool) =
        select_mcp_tool(&tools, TOOL_LIST_JIRA_STATUSES, TOOL_GET_JIRA_STATUSES)
        && tools.contains(status_tool)
    {
        let payload =
            call_jira_mcp_tool(&mut mcp, status_tool, json!({ "cloudId": cloud_id })).await?;
        return parse_jira_statuses_v2(&payload);
    }

    if tools.is_empty() || tools.contains(TOOL_SEARCH_JIRA_ISSUES_USING_JQL) {
        let payload = call_jira_mcp_tool(
            &mut mcp,
            TOOL_SEARCH_JIRA_ISSUES_USING_JQL,
            json!({
                "cloudId": cloud_id,
                "jql": "ORDER BY updated DESC",
                "maxResults": 50,
                "fields": ["status"]
            }),
        )
        .await?;
        return parse_jira_statuses_from_search_v2(&payload);
    }

    Err("The connected Atlassian MCP session does not expose Jira status listing or JQL search tools.".to_string())
}

pub async fn update_atlassian_issue_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    issue_key: &str,
    target_status: &str,
    assign_to_me: bool,
    endpoints: &AtlassianEndpoints,
) -> Result<crate::domains::issues::IssueUpdateOutcome, String> {
    let trimmed_key = issue_key.trim();
    if trimmed_key.is_empty() {
        return Err("Jira issue key is required for issue update".to_string());
    }
    let trimmed_status = target_status.trim();
    if trimmed_status.is_empty() {
        return Err("Target Jira status cannot be empty".to_string());
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    if !tools.is_empty() && !tools.contains(TOOL_TRANSITION_JIRA_ISSUE) {
        return Err(
            "Atlassian MCP does not have permission to transition Jira issues. Please disconnect and reconnect Atlassian MCP v2 in Settings → Connectors to grant write access."
                .to_string(),
        );
    }

    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;

    let transitions_payload = call_jira_mcp_tool(
        &mut mcp,
        TOOL_GET_TRANSITIONS_FOR_JIRA_ISSUE,
        json!({
            "cloudId": cloud_id,
            "issueIdOrKey": trimmed_key,
        }),
    )
    .await?;
    let transitions = parse_jira_transitions_v2(&transitions_payload)?;
    let (transition_id, matched_status) = transitions
        .iter()
        .find(|(_, name)| name.eq_ignore_ascii_case(trimmed_status))
        .cloned()
        .ok_or_else(|| {
            let available: Vec<&str> = transitions.iter().map(|(_, n)| n.as_str()).collect();
            format!(
                "No Jira transition to status '{trimmed_status}' found for {trimmed_key}. Available transitions: [{}]",
                available.join(", ")
            )
        })?;

    call_jira_mcp_tool(
        &mut mcp,
        TOOL_TRANSITION_JIRA_ISSUE,
        json!({
            "cloudId": cloud_id,
            "issueIdOrKey": trimmed_key,
            "transition": { "id": transition_id }
        }),
    )
    .await
    .map_err(map_jira_write_error)?;

    let mut assigned_user: Option<String> = None;
    if assign_to_me {
        if !tools.is_empty() && !tools.contains(TOOL_EDIT_JIRA_ISSUE) {
            return Err(
                "Atlassian MCP does not expose editJiraIssue to assign the Jira issue.".to_string(),
            );
        }
        let account_id = if let Some(id) = record
            .account_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            id.to_string()
        } else {
            let profile = fetch_user_profile(&mut mcp, &tools, Some(&cloud_id)).await;
            profile
                .account_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .ok_or_else(|| {
                    "Could not determine current Atlassian user account ID for assignment."
                        .to_string()
                })?
        };
        call_jira_mcp_tool(
            &mut mcp,
            TOOL_EDIT_JIRA_ISSUE,
            json!({
                "cloudId": cloud_id,
                "issueIdOrKey": trimmed_key,
                "fields": {
                    "assignee": { "accountId": account_id }
                }
            }),
        )
        .await
        .map_err(map_jira_write_error)?;
        assigned_user = record
            .account_name
            .clone()
            .or_else(|| record.account_email.clone())
            .or(Some(account_id));
    }

    let details = match assigned_user.as_deref() {
        Some(user) => {
            format!("Updated Jira issue {trimmed_key} to '{matched_status}' and assigned to {user}")
        }
        None => format!("Updated Jira issue {trimmed_key} to '{matched_status}'"),
    };
    Ok(crate::domains::issues::IssueUpdateOutcome {
        provider: crate::domains::issues::ISSUE_SOURCE_JIRA.to_string(),
        issue_key: trimmed_key.to_string(),
        status: matched_status,
        assigned_user,
        details,
    })
}

const JIRA_EDIT_PERMISSION_ERROR: &str = "Atlassian MCP does not have permission to edit Jira issues. Please disconnect and reconnect Atlassian MCP v2 in Settings → Connectors to grant write access.";

pub async fn update_atlassian_issue_content_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: UpdateAtlassianIssueContentParams<'_>,
    endpoints: &AtlassianEndpoints,
) -> Result<UpdatedJiraIssue, String> {
    let trimmed_key = params.issue_key.trim();
    if trimmed_key.is_empty() {
        return Err("Jira issue key is required for issue update".to_string());
    }
    let summary = params.summary.trim();
    if summary.is_empty() {
        return Err("Issue title is required".to_string());
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    if record.scope.is_some() && !has_jira_write_scope(record.scope.as_deref()) {
        return Err(JIRA_EDIT_PERMISSION_ERROR.to_string());
    }
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    if !tools.is_empty() && !tools.contains(TOOL_EDIT_JIRA_ISSUE) {
        return Err(JIRA_EDIT_PERMISSION_ERROR.to_string());
    }

    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;

    call_jira_mcp_tool(
        &mut mcp,
        TOOL_EDIT_JIRA_ISSUE,
        json!({
            "cloudId": cloud_id,
            "issueIdOrKey": trimmed_key,
            "fields": {
                "summary": summary,
                "description": params.description,
            }
        }),
    )
    .await
    .map_err(map_jira_write_error)?;

    let url = crate::text::trim_non_empty(record.tenant_url.as_deref())
        .map(|base| format!("{}/browse/{trimmed_key}", base.trim_end_matches('/')));

    Ok(UpdatedJiraIssue {
        key: trimmed_key.to_string(),
        summary: summary.to_string(),
        url,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::connectors::atlassian::oauth::{
        CONNECTOR_ID, MCP_ENDPOINT, REQUESTED_SCOPES,
    };
    use crate::domains::connectors::mcp::{HttpFallbackTransport, HttpResponseData};
    use serde_json::Value;

    #[test]
    fn test_update_atlassian_issue_and_list_statuses_with_endpoints() {
        use crate::db::init_schema;
        use crate::domains::connectors::{ConnectorRecord, upsert_connector};
        use std::sync::{Arc, Mutex as StdMutex};

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let rec = ConnectorRecord {
            id: CONNECTOR_ID.to_string(),
            provider: "atlassian".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("acct-123".to_string()),
            scope: Some(REQUESTED_SCOPES.to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("tok-1".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let calls_ref = calls.clone();
        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let calls_ref = calls_ref.clone();
            Box::pin(async move {
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let resp_body = match rpc_method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/list" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "tools": [
                                { "name": TOOL_GET_TRANSITIONS_FOR_JIRA_ISSUE },
                                { "name": TOOL_TRANSITION_JIRA_ISSUE },
                                { "name": TOOL_EDIT_JIRA_ISSUE },
                                { "name": TOOL_SEARCH_JIRA_ISSUES_USING_JQL }
                            ]
                        }
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        calls_ref.lock().unwrap().push((tool.clone(), args));
                        let content_json = match tool.as_str() {
                            t if t == TOOL_GET_TRANSITIONS_FOR_JIRA_ISSUE => json!({
                                "transitions": [
                                    { "id": "31", "name": "In Progress", "to": { "name": "In Progress" } }
                                ]
                            }),
                            t if t == TOOL_SEARCH_JIRA_ISSUES_USING_JQL => json!({
                                "issues": [
                                    { "fields": { "status": { "name": "To Do" } } },
                                    { "fields": { "status": { "name": "In Progress" } } }
                                ]
                            }),
                            _ => json!({ "ok": true }),
                        };
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [{ "type": "text", "text": content_json.to_string() }]
                            }
                        })
                    }
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp_body.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = AtlassianEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let statuses = rt
            .block_on(list_atlassian_statuses_with_endpoints(
                &http,
                &conn_mutex,
                &endpoints,
            ))
            .unwrap();
        assert_eq!(statuses, vec!["In Progress", "To Do"]);

        let outcome = rt
            .block_on(update_atlassian_issue_with_endpoints(
                &http,
                &conn_mutex,
                "SF-43",
                "in progress",
                true,
                &endpoints,
            ))
            .unwrap();
        assert_eq!(outcome.provider, "jira");
        assert_eq!(outcome.status, "In Progress");
        assert_eq!(outcome.assigned_user.as_deref(), Some("Alice"));

        {
            let mut recorded = calls.lock().unwrap();
            assert!(
                recorded
                    .iter()
                    .any(|(t, _)| t == TOOL_TRANSITION_JIRA_ISSUE)
            );
            assert!(recorded.iter().any(|(t, a)| {
                t == TOOL_EDIT_JIRA_ISSUE && a["fields"]["assignee"]["accountId"] == "acct-123"
            }));
            recorded.clear();
        }

        // assign_to_me = false skips editJiraIssue
        rt.block_on(update_atlassian_issue_with_endpoints(
            &http,
            &conn_mutex,
            "SF-43",
            "In Progress",
            false,
            &endpoints,
        ))
        .unwrap();
        {
            let recorded = calls.lock().unwrap();
            assert!(!recorded.iter().any(|(t, _)| t == TOOL_EDIT_JIRA_ISSUE));
        }

        // Unknown transition returns clear error
        let err = rt
            .block_on(update_atlassian_issue_with_endpoints(
                &http,
                &conn_mutex,
                "SF-43",
                "NonExistent",
                false,
                &endpoints,
            ))
            .unwrap_err();
        assert!(err.contains("No Jira transition to status 'NonExistent'"));
    }

    #[test]
    fn test_update_atlassian_issue_content_and_permission_errors() {
        use std::sync::{Arc, Mutex as StdMutex};

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let make_rec = |scope: &str| ConnectorRecord {
            id: CONNECTOR_ID.to_string(),
            provider: "atlassian".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("acct-123".to_string()),
            scope: Some(scope.to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("tok-1".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &make_rec(REQUESTED_SCOPES)).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let advertised_tools: Arc<StdMutex<Vec<&'static str>>> =
            Arc::new(StdMutex::new(vec![TOOL_EDIT_JIRA_ISSUE]));
        let calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let tools_ref = advertised_tools.clone();
        let calls_ref = calls.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tools_ref = tools_ref.clone();
            let calls_ref = calls_ref.clone();
            Box::pin(async move {
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let resp_body = match method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/list" => {
                        let list: Vec<Value> = tools_ref
                            .lock()
                            .unwrap()
                            .iter()
                            .map(|name| json!({ "name": name }))
                            .collect();
                        json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": list } })
                    }
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params["name"].as_str().unwrap_or("").to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        calls_ref.lock().unwrap().push((tool, args));
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "content": [{ "type": "text", "text": "{\"ok\":true}" }] }
                        })
                    }
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp_body.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = AtlassianEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. Updates summary and description via editJiraIssue
        let updated = rt
            .block_on(update_atlassian_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                UpdateAtlassianIssueContentParams {
                    issue_key: "ENG-42",
                    summary: "Refined Jira summary",
                    description: "Refined Jira description",
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(updated.key, "ENG-42");
        assert_eq!(updated.summary, "Refined Jira summary");
        assert_eq!(
            updated.url.as_deref(),
            Some("https://acme.atlassian.net/browse/ENG-42")
        );
        {
            let recorded = calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_EDIT_JIRA_ISSUE);
            assert_eq!(recorded[0].1["issueIdOrKey"], "ENG-42");
            assert_eq!(recorded[0].1["fields"]["summary"], "Refined Jira summary");
            assert_eq!(
                recorded[0].1["fields"]["description"],
                "Refined Jira description"
            );
        }

        // 2. Rejects empty title or empty key
        let empty_title = rt
            .block_on(update_atlassian_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                UpdateAtlassianIssueContentParams {
                    issue_key: "ENG-42",
                    summary: "   ",
                    description: "Desc",
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(empty_title.contains("Issue title is required"));

        // 3. Missing editJiraIssue tool permission returns clear error
        *advertised_tools.lock().unwrap() = vec![TOOL_GET_JIRA_ISSUE];
        let missing_tool = rt
            .block_on(update_atlassian_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                UpdateAtlassianIssueContentParams {
                    issue_key: "ENG-42",
                    summary: "Summary",
                    description: "Desc",
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(missing_tool.contains("permission to edit Jira issues"));

        // 4. Missing write OAuth scope returns clear error before connecting MCP
        {
            let conn = conn_mutex.lock().unwrap();
            upsert_connector(&conn, &make_rec("read:jira:agent-interface")).unwrap();
        }
        let missing_scope = rt
            .block_on(update_atlassian_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                UpdateAtlassianIssueContentParams {
                    issue_key: "ENG-42",
                    summary: "Summary",
                    description: "Desc",
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(missing_scope.contains("grant write access"));
    }

    #[test]
    fn test_create_atlassian_issue_with_subtasks_creates_main_first_and_reports_partial_failures() {
        use std::sync::{
            Arc, Mutex as StdMutex,
            atomic::{AtomicUsize, Ordering},
        };

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let rec = ConnectorRecord {
            id: CONNECTOR_ID.to_string(),
            provider: "atlassian".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("acct-123".to_string()),
            scope: Some(REQUESTED_SCOPES.to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("tok-valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let create_calls: Arc<StdMutex<Vec<Value>>> = Arc::new(StdMutex::new(Vec::new()));
        let create_calls_ref = create_calls.clone();
        let seq = Arc::new(AtomicUsize::new(100));
        let seq_ref = seq;

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let create_calls_ref = create_calls_ref.clone();
            let seq_ref = seq_ref.clone();
            Box::pin(async move {
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let resp_body = match rpc_method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/list" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "tools": [
                                { "name": TOOL_LIST_JIRA_ISSUE_TYPES_METADATA },
                                { "name": TOOL_CREATE_JIRA_ISSUE }
                            ]
                        }
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        match tool {
                            t if t == TOOL_LIST_JIRA_ISSUE_TYPES_METADATA => json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{
                                        "type": "text",
                                        "text": json!({
                                            "issueTypes": [
                                                { "id": "1", "name": "Story", "subtask": false },
                                                { "id": "2", "name": "Sub-task", "subtask": true }
                                            ]
                                        }).to_string()
                                    }]
                                }
                            }),
                            t if t == TOOL_CREATE_JIRA_ISSUE => {
                                create_calls_ref.lock().unwrap().push(args.clone());
                                if args["summary"] == "Fail Subtask" {
                                    json!({
                                        "jsonrpc": "2.0",
                                        "id": id,
                                        "result": {
                                            "isError": true,
                                            "content": [{ "type": "text", "text": "Sub-task quota exceeded" }]
                                        }
                                    })
                                } else {
                                    let num = seq_ref.fetch_add(1, Ordering::SeqCst);
                                    let key = format!("ENG-{num}");
                                    json!({
                                        "jsonrpc": "2.0",
                                        "id": id,
                                        "result": {
                                            "content": [{
                                                "type": "text",
                                                "text": json!({ "id": num.to_string(), "key": key }).to_string()
                                            }]
                                        }
                                    })
                                }
                            }
                            other => panic!("unexpected tool {other}"),
                        }
                    }
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp_body.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = AtlassianEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let labels = vec!["backend".to_string(), "api".to_string()];
        let subtasks = vec![
            crate::domains::issues::SubtaskDraft {
                title: "Subtask 1".to_string(),
                description: "Body 1".to_string(),
            },
            crate::domains::issues::SubtaskDraft {
                title: "Fail Subtask".to_string(),
                description: "Body 2".to_string(),
            },
        ];

        let res = rt
            .block_on(create_atlassian_issue_with_subtasks_with_endpoints(
                &http,
                &conn_mutex,
                CreateAtlassianIssueWithSubtasksParams {
                    project_key: "ENG",
                    issue_type_name: "Story",
                    summary: "Main Story",
                    description: "Main body",
                    labels: &labels,
                    subtasks: &subtasks,
                },
                &endpoints,
            ))
            .unwrap();

        assert_eq!(res.main_issue.key, "ENG-100");
        assert_eq!(res.subtasks.len(), 1);
        assert_eq!(res.subtasks[0].key, "ENG-101");
        assert_eq!(res.failed_subtasks.len(), 1);
        assert_eq!(res.failed_subtasks[0].title, "Fail Subtask");
        assert!(
            res.failed_subtasks[0]
                .error
                .contains("Sub-task quota exceeded")
        );

        let recorded = create_calls.lock().unwrap();
        assert_eq!(recorded.len(), 3);
        assert_eq!(recorded[0]["issueType"], "Story");
        assert!(recorded[0].get("parent").is_none());
        assert_eq!(recorded[0]["labels"], json!(["backend", "api"]));

        assert_eq!(recorded[1]["projectKey"], "ENG");
        assert_eq!(recorded[1]["issueType"], "Sub-task");
        assert_eq!(recorded[1]["parent"], "ENG-100");
        assert_eq!(recorded[1]["labels"], json!(["backend", "api"]));

        assert_eq!(recorded[2]["parent"], "ENG-100");
    }

    #[test]
    fn test_search_atlassian_issues_requests_parent_subtasks_and_issuetype_fields() {
        use crate::db::init_schema;
        use crate::domains::connectors::{ConnectorRecord, upsert_connector};
        use std::sync::{Arc, Mutex as StdMutex};

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let rec = ConnectorRecord {
            id: CONNECTOR_ID.to_string(),
            provider: "atlassian".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("acct-123".to_string()),
            scope: Some(REQUESTED_SCOPES.to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("tok-valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let search_calls: Arc<StdMutex<Vec<Value>>> = Arc::new(StdMutex::new(Vec::new()));
        let search_calls_ref = search_calls.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let search_calls_ref = search_calls_ref.clone();
            Box::pin(async move {
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let resp_body = match rpc_method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/list" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "tools": [{ "name": TOOL_SEARCH_JIRA_ISSUES_USING_JQL }]
                        }
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        search_calls_ref.lock().unwrap().push(args);
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [{
                                    "type": "text",
                                    "text": json!({
                                        "issues": [{
                                            "key": "SF-356",
                                            "fields": {
                                                "summary": "Story with subtasks",
                                                "status": { "name": "In Progress" },
                                                "issuetype": { "name": "Story", "subtask": false },
                                                "subtasks": [
                                                    {
                                                        "key": "SF-357",
                                                        "fields": {
                                                            "summary": "Sub-task 1",
                                                            "status": { "name": "To Do" },
                                                            "issuetype": { "name": "Sub-task", "subtask": true }
                                                        }
                                                    }
                                                ]
                                            }
                                        }]
                                    }).to_string()
                                }]
                            }
                        })
                    }
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp_body.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = AtlassianEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let issues = rt
            .block_on(search_atlassian_issues_with_endpoints(
                &http,
                &conn_mutex,
                "project = SF",
                Some(50),
                &endpoints,
            ))
            .unwrap();

        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].key, "SF-356");
        assert_eq!(issues[0].subtask_count, 1);
        assert_eq!(issues[0].subtasks.len(), 1);
        assert_eq!(issues[0].subtasks[0].key, "SF-357");
        assert_eq!(issues[0].subtasks[0].parent_key.as_deref(), Some("SF-356"));
        assert!(issues[0].subtasks[0].is_subtask);

        let recorded = search_calls.lock().unwrap();
        assert_eq!(recorded.len(), 1);
        let fields = recorded[0]["fields"].as_array().unwrap();
        assert!(fields.iter().any(|f| f == "parent"));
        assert!(fields.iter().any(|f| f == "subtasks"));
        assert!(fields.iter().any(|f| f == "issuetype"));
        assert!(fields.iter().any(|f| f == "summary"));
        assert!(fields.iter().any(|f| f == "status"));
    }

    #[test]
    fn test_search_atlassian_issues_preserves_parent_issues_with_missing_or_unexpected_subtasks() {
        use crate::db::init_schema;
        use crate::domains::connectors::{ConnectorRecord, upsert_connector};
        use std::sync::{Arc, Mutex as StdMutex};

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let rec = ConnectorRecord {
            id: CONNECTOR_ID.to_string(),
            provider: "atlassian".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("acct-123".to_string()),
            scope: Some(REQUESTED_SCOPES.to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("tok-valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let search_calls: Arc<StdMutex<Vec<Value>>> = Arc::new(StdMutex::new(Vec::new()));
        let search_calls_ref = search_calls.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let search_calls_ref = search_calls_ref.clone();
            Box::pin(async move {
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let resp_body = match rpc_method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/list" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "tools": [{ "name": TOOL_SEARCH_JIRA_ISSUES_USING_JQL }]
                        }
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        search_calls_ref.lock().unwrap().push(args);
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [{
                                    "type": "text",
                                    "text": json!({
                                        "issues": [
                                            {
                                                "key": "SF-360",
                                                "fields": {
                                                    "summary": "Parent story with wrapped subtasks",
                                                    "status": { "name": "In Progress" },
                                                    "parent": { "key": "EPIC-1" },
                                                    "subtasks": {
                                                        "nodes": [
                                                            {
                                                                "key": "SF-361",
                                                                "fields": {
                                                                    "summary": "Sub-task 1",
                                                                    "status": { "name": "To Do" }
                                                                }
                                                            }
                                                        ]
                                                    }
                                                }
                                            },
                                            {
                                                "key": "SF-362",
                                                "fields": {
                                                    "summary": "Parent story with unexpected subtasks field",
                                                    "status": { "name": "To Do" },
                                                    "subtasks": "unexpected"
                                                }
                                            }
                                        ]
                                    }).to_string()
                                }]
                            }
                        })
                    }
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp_body.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = AtlassianEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let issues = rt
            .block_on(search_atlassian_issues_with_endpoints(
                &http,
                &conn_mutex,
                "ORDER BY updated DESC",
                Some(50),
                &endpoints,
            ))
            .unwrap();

        assert_eq!(issues.len(), 2);
        assert_eq!(issues[0].key, "SF-360");
        assert_eq!(issues[0].parent_key.as_deref(), Some("EPIC-1"));
        assert!(!issues[0].is_subtask);
        assert_eq!(issues[0].subtask_count, 1);
        assert_eq!(issues[0].subtasks[0].key, "SF-361");
        assert_eq!(issues[1].key, "SF-362");
        assert_eq!(issues[1].subtask_count, 0);
        assert!(issues[1].subtasks.is_empty());

        let recorded = search_calls.lock().unwrap();
        assert_eq!(recorded.len(), 1);
        assert_eq!(recorded[0]["jql"], "ORDER BY updated DESC");
        assert_eq!(recorded[0]["fields"], json!(JIRA_SEARCH_SUMMARY_FIELDS));
    }

    #[test]
    fn test_search_atlassian_issues_emits_jira_mcp_debug_logs_and_redacts_tokens() {
        use std::sync::{Arc, Mutex as StdMutex};

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let secret_token = "jira-secret-token-abc123";
        let rec = ConnectorRecord {
            id: CONNECTOR_ID.to_string(),
            provider: "atlassian".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("acct-123".to_string()),
            scope: Some(REQUESTED_SCOPES.to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some(secret_token.to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            Box::pin(async move {
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let resp_body = match method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/list" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "tools": [{ "name": TOOL_SEARCH_JIRA_ISSUES_USING_JQL }] }
                    }),
                    "tools/call" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [{
                                "type": "text",
                                "text": json!({
                                    "issues": [{
                                        "key": "SF-10",
                                        "fields": { "summary": "Test issue", "status": { "name": "To Do" } }
                                    }]
                                }).to_string()
                            }]
                        }
                    }),
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp_body.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = AtlassianEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let (issues_res, logs) = rt.block_on(crate::logging::with_scoped_debug_logs_async(
            true,
            crate::logging::capture_logs_async(search_atlassian_issues_with_endpoints(
                &http,
                &conn_mutex,
                "ORDER BY updated DESC",
                Some(10),
                &endpoints,
            )),
        ));
        assert_eq!(issues_res.unwrap().len(), 1);

        let jira_logs: Vec<_> = logs
            .iter()
            .filter(|e| e.target == "connectors.atlassian.jira")
            .collect();
        assert_eq!(jira_logs.len(), 1);
        assert_eq!(jira_logs[0].level, crate::logging::LogLevel::Debug);
        assert_eq!(
            jira_logs[0].context["tool_name"],
            TOOL_SEARCH_JIRA_ISSUES_USING_JQL
        );
        assert_eq!(jira_logs[0].context["response"]["status"], "ok");
        assert!(jira_logs[0].context["duration_ms"].is_u64());

        let mcp_logs: Vec<_> = logs
            .iter()
            .filter(|e| {
                e.target == "connectors.atlassian.mcp"
                    && e.message == "MCP JSON-RPC request completed"
                    && e.context["tool_name"] == TOOL_SEARCH_JIRA_ISSUES_USING_JQL
            })
            .collect();
        assert_eq!(mcp_logs.len(), 1);
        assert_eq!(mcp_logs[0].context["response"]["status"], 200);
        assert_eq!(
            mcp_logs[0].context["request"]["headers"]["authorization"],
            crate::logging::REDACTED_VALUE
        );

        let serialized = serde_json::to_string(&logs).unwrap();
        assert!(!serialized.contains(secret_token));
    }
}
