use super::*;

// Only the live repository tracks activity. Connection-local triggers never
// travel with an exported file or run during migrations of an incoming copy.
pub(super) fn track_project_activity(db: &Connection) -> AppResult<()> {
    db.execute_batch("CREATE TEMP TABLE importing_workspace (paused INTEGER);")?;
    for table in [
        "project_documents",
        "document_groups",
        "project_cards",
        "synthesis_categories",
        "research_roles",
        "pdf_annotations",
        "reading_notes",
        "outline_nodes",
        "outline_card_links",
        "documents",
    ] {
        for event in ["INSERT", "UPDATE", "DELETE"] {
            if table == "documents" && event != "UPDATE" {
                continue;
            }
            let row = if event == "DELETE" { "OLD" } else { "NEW" };
            let owner = match table {
                "outline_card_links" => format!(
                    "id = (SELECT project_id FROM outline_nodes WHERE id={row}.outline_node_id)"
                ),
                "documents" => {
                    "id IN (SELECT project_id FROM project_documents WHERE document_id=NEW.id)"
                        .to_owned()
                }
                _ => format!("id={row}.project_id"),
            };
            db.execute_batch(&format!(
                "CREATE TEMP TRIGGER activity_{table}_{event}
                 AFTER {event} ON main.{table}
                 WHEN NOT EXISTS(SELECT 1 FROM importing_workspace)
                 BEGIN
                   UPDATE projects SET updated_at=strftime('%Y-%m-%dT%H:%M:%f+00:00','now')
                   WHERE {owner} AND updated_at<>strftime('%Y-%m-%dT%H:%M:%f+00:00','now');
                 END;"
            ))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn import_keeps_recorded_time_and_resumes_tracking_changes() -> AppResult<()> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-activity")
            .join(Uuid::new_v4().to_string());
        fs::create_dir_all(&dir)?;
        let backup = dir.join("sample.db");
        let src = Repository::memory()?;
        src.connection
            .execute("UPDATE projects SET updated_at='2020'", [])?;
        src.export_database(&backup)?;
        let mut repo = Repository::open(&dir.join("new.db"))?;
        repo.apply_database_import(&backup, &dir.join("before.db"), false, false)?;
        assert!(repo
            .get_workspace(None)?
            .projects
            .iter()
            .all(|p| p.updated_at == "2020"));
        repo.preview_database_import(&backup, &dir, false)?;
        repo.set_card_excluded("seed-card-1", true)?;
        assert_ne!(
            repo.get_workspace(None)?
                .projects
                .iter()
                .find(|p| p.id == "seed-project-tombs")
                .unwrap()
                .updated_at,
            "2020"
        );
        Ok(())
    }

    #[test]
    fn project_activity_includes_outline_only_and_removed_sources() -> AppResult<()> {
        let mut repo = Repository::memory()?;
        let id = repo.create_project(CreateProjectInput {
            name: "阅读".into(),
            description: String::new(),
            color: None,
        })?;
        let summary = |repo: &Repository| -> AppResult<ProjectSummary> {
            Ok(repo
                .get_workspace(Some(&id))?
                .projects
                .into_iter()
                .find(|p| p.id == id)
                .unwrap())
        };
        assert!(!summary(&repo)?.has_content);
        repo.connection
            .execute("UPDATE projects SET updated_at='2020' WHERE id=?1", [&id])?;
        let node = repo.create_outline_node(
            serde_json::from_value(serde_json::json!({
                "projectId":id, "title":"独立章节"
            }))
            .unwrap(),
        )?;
        assert!(summary(&repo)?.has_content);
        assert_ne!(summary(&repo)?.updated_at, "2020");
        repo.delete_outline_node(&node)?;
        assert!(!summary(&repo)?.has_content);
        repo.connection
            .execute("UPDATE projects SET updated_at='2020'", [])?;
        repo.connection.execute(
            "INSERT INTO project_documents(project_id,document_id,sort_order,created_at)
                                 VALUES (?1,'seed-document-space',1000,'2021')",
            [&id],
        )?;
        assert_ne!(summary(&repo)?.updated_at, "2020");
        repo.remove_document(RemoveDocumentInput {
            project_id: id.clone(),
            document_id: "seed-document-space".into(),
            keep_cards: true,
        })?;
        assert_eq!(summary(&repo)?.document_count, 0);
        assert!(summary(&repo)?.has_content);
        repo.set_card_excluded("seed-card-1", true)?;
        let other = repo.get_workspace(None)?.projects;
        assert_ne!(
            other
                .iter()
                .find(|p| p.id == "seed-project-tombs")
                .unwrap()
                .updated_at,
            "2020"
        );
        assert_eq!(
            other
                .iter()
                .find(|p| p.id == "seed-project-regions")
                .unwrap()
                .updated_at,
            "2020"
        );
        Ok(())
    }
}
