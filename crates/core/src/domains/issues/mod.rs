mod draft;
mod fetch;
mod specs_repository;
mod text;
mod update;

pub use draft::{
    DraftMentionedFile, FailedSubtaskCreation, GeneratedIssueDraft, ISSUE_DRAFT_PROGRESS_EVENT,
    IssueDraftRequest, IssueRefinementRequest, RefinedIssueDraft, SubtaskDraft,
    build_issue_draft_prompt, generate_issue_draft, parse_issue_draft_json,
    parse_issue_draft_json_for_spec, refine_issue_draft,
};
pub use fetch::{
    FetchIssueDetailsParams, FetchedIssueDetails, fetch_issue_details_with_endpoints,
    parse_github_issue_number, parse_github_repo_slug,
};
pub use specs_repository::{
    AGENT_ID_ANTIGRAVITY, AGENT_ID_CLAUDE, ISSUE_HOSTING_GITHUB, ISSUE_HOSTING_JIRA, IssueHosting,
    IssueSpec, IssueSpecInput, create_issue_spec, delete_issue_spec, get_issue_spec,
    list_issue_specs, update_issue_spec,
};
pub use update::{
    GITHUB_ISSUE_STATUS_BACKLOG, GITHUB_ISSUE_STATUS_DONE, GITHUB_ISSUE_STATUS_IN_PROGRESS,
    GITHUB_ISSUE_STATUS_IN_REVIEW, GITHUB_ISSUE_STATUS_TODO, GITHUB_NATIVE_ISSUE_STATUSES,
    ISSUE_SOURCE_GITHUB, ISSUE_SOURCE_JIRA, IssueProvider, IssueUpdateOutcome, IssueUpdateRequest,
    IssueUpdater, native_github_statuses, normalize_github_issue_status,
    resolve_github_issue_status,
};
