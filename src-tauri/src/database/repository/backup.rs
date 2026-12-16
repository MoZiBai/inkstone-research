use super::*;
use std::{cell::RefCell, time::SystemTime};

type Check = (u64, SystemTime, Option<String>);
pub(super) type BackupChecks = RefCell<BTreeMap<String, Check>>;

pub(super) fn snapshot_before_upgrade(db: &Connection, path: &Path) -> AppResult<Option<PathBuf>> {
    let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if !(1..SCHEMA_VERSION).contains(&version)
        || !db.query_row("SELECT EXISTS(SELECT 1 FROM projects)", [], |r| {
            r.get::<_, bool>(0)
        })?
    {
        return Ok(None);
    }
    let directory = path.with_file_name("backups");
    let id = Uuid::new_v4();
    let temporary = directory.join(format!(".inkstone-export-{id}.tmp"));
    let destination = directory.join(format!(
        "inkstone-before-upgrade-v{version}-{}-{id}.db",
        Utc::now().format("%Y%m%d-%H%M%S")
    ));
    let snapshot = || -> AppResult<()> {
        fs::create_dir_all(&directory)?;
        create_database_copy(db, &temporary)?;
        ensure_foreign_keys_are_valid(&validate_database_file(&temporary)?)?;
        fs::rename(&temporary, &destination)?;
        Ok(())
    };
    if let Err(error) = snapshot() {
        remove_sqlite_temporary_files(&temporary);
        return Err(AppError::Validation(format!(
            "无法创建升级前备份，资料库尚未升级。请检查磁盘空间和备份目录权限后重试。\n{}\n{error}",
            directory.display()
        )));
    }
    Ok(Some(destination))
}

// Only expect columns available before upgrading the snapshot. Use the same
// column list as the importer so an incomplete file cannot displace a good one.
pub(super) fn validate_columns(db: &Connection, version: i64) -> AppResult<()> {
    let mut columns = db.prepare(
        "SELECT p.name FROM sqlite_schema s JOIN pragma_table_info(s.name) p
          WHERE s.type='table' AND s.name=?1",
    )?;
    let mut check = |table: &str, expected: &[&str]| -> AppResult<()> {
        let since = match table {
            "pdf_annotations" => 2,
            "reading_notes" => 4,
            "app_metadata" => 6,
            "research_roles" | "project_card_roles" => 7,
            "backup_records" => 8,
            "document_groups" => 9,
            "document_versions" => 14,
            _ => 1,
        };
        if version < since {
            return Ok(());
        }
        let fields = columns
            .query_map([table], |row| row.get::<_, String>(0))?
            .collect::<Result<BTreeSet<_>, _>>()?;
        for &column in expected {
            let introduced = match (table, column) {
                (
                    "documents",
                    "journal" | "volume" | "issue" | "pages" | "doi" | "publisher" | "metadata_raw",
                ) => 3,
                ("project_documents", "removed_at") => 4,
                ("project_cards", "text_override") => 5,
                ("project_cards", "origin_kind") => 7,
                ("project_documents", "group_id") => 9,
                ("documents", "print_page_pdf_anchor" | "print_page_number_anchor")
                | ("project_cards", "print_page_override") => 10,
                ("project_cards", "source_note_id") => 13,
                ("pdf_annotations", "source_hash")
                | ("reading_notes", "source_hash" | "context_before" | "context_after") => 14,
                _ => since,
            };
            if version >= introduced && !fields.contains(column) {
                return Err(AppError::Validation(format!(
                    "所选文件不是完整的砚台数据库（缺少 {table}.{column}）。"
                )));
            }
        }
        Ok(())
    };
    for spec in IMPORT_TABLES {
        check(spec.table, spec.columns)?;
    }
    check("app_metadata", &["key", "value"])?;
    check(
        "backup_records",
        &[
            "id",
            "path",
            "kind",
            "project_id",
            "managed_directory",
            "size_bytes",
            "created_at",
        ],
    )
}

pub(super) fn backup_key(path: &Path) -> String {
    let resolved = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let value = resolved.to_string_lossy();
    #[cfg(windows)]
    {
        value
            .trim_start_matches(r"\\?\")
            .replace('/', r"\")
            .to_lowercase()
    }
    #[cfg(not(windows))]
    value.into_owned()
}

pub(super) fn registered_paths(
    connection: &Connection,
) -> AppResult<Vec<(String, PathBuf, String)>> {
    let mut statement = connection.prepare("SELECT id, path, kind FROM backup_records")?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get(0)?,
            PathBuf::from(row.get::<_, String>(1)?),
            row.get(2)?,
        ))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub(super) fn backup_problem(path: &Path) -> Option<String> {
    let check = || -> AppResult<bool> {
        let connection = validate_database_file(path)?;
        ensure_foreign_keys_are_valid(&connection)?;
        Ok(connection.query_row("SELECT EXISTS(SELECT 1 FROM projects)", [], |r| r.get(0))?)
    };
    match check() {
        Ok(true) => None,
        Ok(false) => Some("空备份，没有可导入的项目".into()),
        Err(error) => Some(format!("备份检查未通过（{error}）")),
    }
}

impl Repository {
    pub fn has_projects(&self) -> AppResult<bool> {
        Ok(self
            .connection
            .query_row("SELECT EXISTS(SELECT 1 FROM projects)", [], |r| r.get(0))?)
    }

    pub(super) fn protected_backup_paths(&self) -> AppResult<BTreeSet<String>> {
        let mut statement = self.connection.prepare(
            "SELECT path FROM backup_records WHERE kind != 'auto' OR managed_directory IS NULL",
        )?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut paths = BTreeSet::new();
        for path in rows {
            paths.insert(backup_key(Path::new(&path?)));
        }
        Ok(paths)
    }

    pub(super) fn cached_backup_problem(&self, path: &Path) -> Option<String> {
        let mut wal = path.as_os_str().to_owned();
        wal.push("-wal");
        if Path::new(&wal).exists() {
            return backup_problem(path);
        }
        let Ok(metadata) = path.metadata() else {
            return backup_problem(path);
        };
        let Ok(modified) = metadata.modified() else {
            return backup_problem(path);
        };
        let key = backup_key(path);
        let mut cache = self.backup_checks.borrow_mut();
        if let Some((size, time, result)) = cache.get(&key) {
            if *size == metadata.len() && *time == modified {
                return result.clone();
            }
        }
        let problem = backup_problem(path);
        cache.insert(key, (metadata.len(), modified, problem.clone()));
        problem
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incomplete_tables_cannot_displace_a_working_backup() -> AppResult<()> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-backups")
            .join(Uuid::new_v4().to_string());
        fs::create_dir_all(&root)?;
        let mut repository = Repository::memory()?;
        let snapshot = |n| root.join(format!("inkstone-before-scheduled-{n}.db"));
        for n in 0..4 {
            let path = snapshot(n);
            repository.export_database(&path)?;
            repository.record_backup(&path, "auto", None, Some(&root))?;
        }
        // A SQLite file can pass quick_check and still be unusable for importing.
        Connection::open(snapshot(3))?
            .execute_batch("ALTER TABLE reading_notes DROP COLUMN context_after;")?;
        assert!(backup_problem(&snapshot(3)).is_some());
        assert!(repository
            .preview_database_import(&snapshot(3), &root, false)
            .is_err());
        let cleanup = repository.cleanup_automatic_backups(&root, None, Some(3))?;
        assert_eq!(cleanup.deleted_count, 0);
        assert!(snapshot(0).is_file());
        for n in 0..4 {
            fs::remove_file(snapshot(n))?;
        }
        fs::remove_dir(root)?;
        Ok(())
    }

    #[test]
    fn rotation_ignores_empty_broken_unowned_and_manually_exported_files() -> AppResult<()> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-backups")
            .join(Uuid::new_v4().to_string());
        fs::create_dir_all(&root)?;
        let mut repository = Repository::memory()?;
        let empty = Repository::open(Path::new(":memory:"))?;
        assert!(!empty.has_projects()?);
        let snapshot = |n| root.join(format!("inkstone-before-scheduled-{n}.db"));
        for n in 0..8 {
            let path = snapshot(n);
            if n == 2 {
                empty.export_database(&path)?;
            } else {
                repository.export_database(&path)?;
            }
            match n {
                3 => continue,
                4 => repository.record_backup(&path, "project", Some("project"), None)?,
                _ => repository.record_backup(&path, "auto", None, Some(&root))?,
            }
        }
        assert_eq!(
            repository.register_automatic_backups_in_directory(&root)?,
            1
        );
        assert_eq!(
            repository.register_automatic_backups_in_directory(&root)?,
            0
        );
        let records = repository.backup_records()?;
        assert_eq!(records.len(), 8);
        let unowned = records
            .iter()
            .find(|r| r.kind == "auto" && !r.managed)
            .unwrap();
        assert!(repository.delete_automatic_backup(&unowned.id).is_err());
        repository.connection.execute(
            "INSERT INTO backup_records(id,path,kind,managed_directory,created_at)
             VALUES ('alias',?1,'auto',?2,?3)",
            params![
                format!("{}/./inkstone-before-scheduled-4.db", root.display()),
                root.to_string_lossy(),
                timestamp()
            ],
        )?;
        assert!(repository.delete_automatic_backup("alias").is_err());
        fs::write(snapshot(6), b"corrupt")?;
        let records = repository.backup_records()?;
        assert_eq!(records.len(), 8);
        assert_eq!(
            records
                .iter()
                .filter(|r| r.restore_problem.is_some())
                .count(),
            2
        );
        assert_eq!(
            repository
                .cleanup_automatic_backups(&root, None, Some(3))?
                .deleted_count,
            1
        );
        assert!(!snapshot(0).exists());
        for n in 1..8 {
            fs::remove_file(snapshot(n))?;
        }
        fs::remove_dir(root)?;
        Ok(())
    }
}
