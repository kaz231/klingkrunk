use crate::text::trim_non_empty;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

/// Validated, trimmed non-empty persona display name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PersonaName(String);

impl PersonaName {
    /// Trims and validates that the persona name is non-empty.
    pub fn parse(raw: &str) -> Result<Self, String> {
        trim_non_empty(Some(raw))
            .map(Self)
            .ok_or_else(|| "Persona name cannot be empty".to_string())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Validated, trimmed non-empty persona prompt.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PersonaPrompt(String);

impl PersonaPrompt {
    /// Trims and validates that the persona prompt is non-empty.
    pub fn parse(raw: &str) -> Result<Self, String> {
        trim_non_empty(Some(raw))
            .map(Self)
            .ok_or_else(|| "Persona prompt cannot be empty".to_string())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Persona {
    pub id: i64,
    pub name: String,
    pub prompt: String,
    pub updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PersonaInput {
    pub name: String,
    pub prompt: String,
}

struct ValidatedPersonaInput {
    name: PersonaName,
    prompt: PersonaPrompt,
}

fn validate_persona_input(input: &PersonaInput) -> Result<ValidatedPersonaInput, String> {
    let name = PersonaName::parse(&input.name)?;
    let prompt = PersonaPrompt::parse(&input.prompt)?;
    Ok(ValidatedPersonaInput { name, prompt })
}

const SELECT_PERSONA_COLUMNS: &str = "SELECT
    id, name, prompt, updated_at, created_at
 FROM personas";

fn row_to_persona(row: &rusqlite::Row<'_>) -> Result<Persona, rusqlite::Error> {
    Ok(Persona {
        id: row.get(0)?,
        name: row.get(1)?,
        prompt: row.get(2)?,
        updated_at: row.get(3)?,
        created_at: row.get(4)?,
    })
}

/// Lists all defined personas ordered by most recently updated first.
pub fn list_personas(conn: &Connection) -> Result<Vec<Persona>, rusqlite::Error> {
    let sql = format!("{SELECT_PERSONA_COLUMNS} ORDER BY updated_at DESC, id DESC");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], row_to_persona)?;
    rows.collect()
}

/// Fetches a single persona by ID.
pub fn get_persona(conn: &Connection, id: i64) -> Result<Option<Persona>, rusqlite::Error> {
    let sql = format!("{SELECT_PERSONA_COLUMNS} WHERE id = ?1");
    conn.query_row(&sql, params![id], row_to_persona).optional()
}

/// Creates a new persona after validating name and prompt.
pub fn create_persona(conn: &Connection, input: &PersonaInput) -> Result<Persona, String> {
    let validated = validate_persona_input(input)?;
    conn.execute(
        "INSERT INTO personas (name, prompt) VALUES (?1, ?2)",
        params![validated.name.as_str(), validated.prompt.as_str()],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    get_persona(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Persona {id} not found after insert"))
}

/// Updates an existing persona's name and prompt after validation.
pub fn update_persona(conn: &Connection, id: i64, input: &PersonaInput) -> Result<Persona, String> {
    let validated = validate_persona_input(input)?;
    let changed = conn
        .execute(
            "UPDATE personas
             SET name = ?2,
                 prompt = ?3,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![id, validated.name.as_str(), validated.prompt.as_str()],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("Persona {id} not found"));
    }
    get_persona(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Persona {id} not found"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;

    fn setup_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn
    }

    #[test]
    fn personas_create_list_update_and_persist() {
        let dir = crate::test_support::tempdir().unwrap();
        let db_path = dir.path().join("personas.db");

        let created_id = {
            let conn = Connection::open(&db_path).unwrap();
            init_schema(&conn).unwrap();
            assert!(list_personas(&conn).unwrap().is_empty());

            let first = create_persona(
                &conn,
                &PersonaInput {
                    name: "  Security Reviewer  ".to_string(),
                    prompt: "  Check auth boundaries and input validation.  ".to_string(),
                },
            )
            .unwrap();
            assert_eq!(first.name, "Security Reviewer");
            assert_eq!(first.prompt, "Check auth boundaries and input validation.");

            let second = create_persona(
                &conn,
                &PersonaInput {
                    name: "QA Engineer".to_string(),
                    prompt: "Focus on edge cases and regression tests.".to_string(),
                },
            )
            .unwrap();

            let listed = list_personas(&conn).unwrap();
            assert_eq!(listed.len(), 2);
            assert_eq!(listed[0].id, second.id);
            assert_eq!(listed[1].id, first.id);

            let updated = update_persona(
                &conn,
                first.id,
                &PersonaInput {
                    name: "  AppSec Reviewer ".to_string(),
                    prompt: " Audit authorization, SQL queries, and secrets handling. ".to_string(),
                },
            )
            .unwrap();
            assert_eq!(updated.id, first.id);
            assert_eq!(updated.name, "AppSec Reviewer");
            assert_eq!(
                updated.prompt,
                "Audit authorization, SQL queries, and secrets handling."
            );

            first.id
        };

        // Reopen DB to verify persistence across restarts
        let reopened = Connection::open(&db_path).unwrap();
        init_schema(&reopened).unwrap();
        let loaded = get_persona(&reopened, created_id).unwrap().unwrap();
        assert_eq!(loaded.name, "AppSec Reviewer");
        assert_eq!(
            loaded.prompt,
            "Audit authorization, SQL queries, and secrets handling."
        );
        assert_eq!(list_personas(&reopened).unwrap().len(), 2);
    }

    #[test]
    fn personas_validation_rejects_empty_and_whitespace_fields_and_missing_id() {
        let conn = setup_db();

        for bad_name in ["", "   ", "\n\t "] {
            let err = create_persona(
                &conn,
                &PersonaInput {
                    name: bad_name.to_string(),
                    prompt: "Valid prompt".to_string(),
                },
            )
            .unwrap_err();
            assert!(err.contains("name"), "unexpected error: {err}");
        }

        for bad_prompt in ["", "   ", "\n\t "] {
            let err = create_persona(
                &conn,
                &PersonaInput {
                    name: "Valid Name".to_string(),
                    prompt: bad_prompt.to_string(),
                },
            )
            .unwrap_err();
            assert!(err.contains("prompt"), "unexpected error: {err}");
        }

        assert!(list_personas(&conn).unwrap().is_empty());

        let created = create_persona(
            &conn,
            &PersonaInput {
                name: "Architect".to_string(),
                prompt: "Design modular systems.".to_string(),
            },
        )
        .unwrap();

        // Invalid update must fail and preserve existing row
        let bad_update = update_persona(
            &conn,
            created.id,
            &PersonaInput {
                name: "   ".to_string(),
                prompt: "Updated prompt".to_string(),
            },
        );
        assert!(bad_update.is_err());
        let unchanged = get_persona(&conn, created.id).unwrap().unwrap();
        assert_eq!(unchanged.name, "Architect");
        assert_eq!(unchanged.prompt, "Design modular systems.");

        let bad_prompt_update = update_persona(
            &conn,
            created.id,
            &PersonaInput {
                name: "Architect v2".to_string(),
                prompt: "\t\n ".to_string(),
            },
        );
        assert!(bad_prompt_update.is_err());
        let still_unchanged = get_persona(&conn, created.id).unwrap().unwrap();
        assert_eq!(still_unchanged.name, "Architect");

        let missing_err = update_persona(
            &conn,
            99999,
            &PersonaInput {
                name: "Ghost".to_string(),
                prompt: "Should not exist.".to_string(),
            },
        )
        .unwrap_err();
        assert!(missing_err.contains("99999"));
    }
}
