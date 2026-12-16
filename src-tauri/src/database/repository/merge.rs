use super::*;

struct PreparedDatabase(PathBuf);

impl Drop for PreparedDatabase {
    fn drop(&mut self) {
        remove_sqlite_temporary_files(&self.0);
    }
}

type ImportReport = (DatabaseImportPreview, Vec<Option<PathBuf>>);

impl Repository {
    pub fn preview_database_import(
        &self,
        source: &Path,
        working_directory: &Path,
        require_single_project: bool,
    ) -> AppResult<ImportReport> {
        let prepared = prepare_database(source, working_directory, require_single_project)?;
        merge_or_preview(&self.connection, &prepared.0, false, false)
    }

    pub fn apply_database_import(
        &mut self,
        source: &Path,
        safety_backup: &Path,
        require_single_project: bool,
        restore_links: bool,
    ) -> AppResult<ImportReport> {
        let directory = safety_backup
            .parent()
            .ok_or_else(|| AppError::Validation("无法确定数据库导入目录。".into()))?;
        let prepared = prepare_database(source, directory, require_single_project)?;
        if self.has_projects()? {
            self.export_database(safety_backup)?;
            self.record_backup(safety_backup, "auto", None, Some(directory))?;
        }
        merge_or_preview(&self.connection, &prepared.0, true, restore_links)
    }

    #[cfg(test)]
    pub fn import_database(&mut self, source: &Path, backup: &Path) -> AppResult<(i64, i64)> {
        let (report, _) = self.apply_database_import(source, backup, false, false)?;
        Ok((report.source_project_count, report.created_project_count))
    }

    #[cfg(test)]
    pub fn import_project_database(
        &mut self,
        source: &Path,
        backup: &Path,
    ) -> AppResult<(i64, i64)> {
        let (report, _) = self.apply_database_import(source, backup, true, false)?;
        Ok((report.source_project_count, report.created_project_count))
    }
}

fn prepare_database(source: &Path, directory: &Path, single: bool) -> AppResult<PreparedDatabase> {
    if !directory.is_dir() {
        return Err(AppError::Validation("数据库导入的临时目录不可用。".into()));
    }
    let prepared =
        PreparedDatabase(directory.join(format!(".inkstone-merge-{}.tmp", Uuid::new_v4())));
    // The source may have committed pages in a WAL. Migrate only a consistent copy.
    create_database_copy(&validate_database_file(source)?, &prepared.0)?;
    let mut db = Connection::open(&prepared.0)?;
    migrate_database(&mut db)?;
    ensure_foreign_keys_are_valid(&db)?;
    let count: i64 = db.query_row("SELECT COUNT(*) FROM projects", [], |r| r.get(0))?;
    if count == 0 {
        return Err(AppError::Validation("导入文件中没有研究项目。".into()));
    }
    if single && count != 1 {
        return Err(AppError::Validation(format!(
            "项目导入文件应只包含 1 个项目，但当前文件包含 {count} 个。请改用“合并数据库备份”。"
        )));
    }
    db.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;")?;
    Ok(prepared)
}

fn merge_or_preview(
    db: &Connection,
    source: &Path,
    apply: bool,
    restore_links: bool,
) -> AppResult<ImportReport> {
    db.execute("ATTACH DATABASE ?1 AS incoming", [source.to_string_lossy()])?;
    let result = (|| {
        let transaction = db.unchecked_transaction()?;
        transaction.execute_batch("PRAGMA defer_foreign_keys = ON;")?;
        // Preserve the original timestamps during a merge. This flag rolls
        // back with the transaction if preview or import fails.
        transaction.execute("INSERT INTO temp.importing_workspace VALUES (1)", [])?;
        build_mapping(&transaction)?;
        let report = plan_merge(&transaction, apply, restore_links)?;
        if apply {
            ensure_foreign_keys_are_valid(&transaction)?;
            transaction.execute_batch(
                "DELETE FROM temp.importing_workspace;
                 DROP TABLE temp.group_map; DROP TABLE temp.card_map;
                 DROP TABLE temp.role_map; DROP TABLE temp.tag_map; DROP TABLE temp.category_map;
                 DROP TABLE temp.existing_nodes; DROP TABLE temp.consumed_notes;",
            )?;
            transaction.commit()?;
        } else {
            transaction.rollback()?;
        }
        Ok::<_, AppError>(report)
    })();
    let detached = db.execute_batch("DETACH DATABASE incoming");
    let report = result?;
    detached?;
    Ok(report)
}

// Resolve a sibling by (project, resolved parent, name), never by name alone.
// Work breadth-first so deeply nested folders cannot overflow the stack.
fn map_groups(db: &Connection) -> AppResult<()> {
    use std::collections::VecDeque;
    type Group = (String, String, Option<String>, String);
    let groups = |schema| -> AppResult<Vec<Group>> {
        let mut stmt = db.prepare(&format!(
            "SELECT id,project_id,parent_id,name FROM {schema}.document_groups"
        ))?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    };
    let mut local = BTreeMap::new();
    let mut by_path = BTreeMap::new();
    for (id, project, parent, name) in groups("main")? {
        local.insert(id.clone(), project.clone());
        by_path.insert((project, parent, name), id);
    }
    let mut pending = BTreeMap::<Option<String>, Vec<Group>>::new();
    for group in groups("incoming")? {
        pending.entry(group.2.clone()).or_default().push(group);
    }
    db.execute_batch("CREATE TEMP TABLE group_map (id TEXT PRIMARY KEY, resolved TEXT NOT NULL, parent TEXT, in_current INTEGER NOT NULL);")?;
    let mut stack = VecDeque::from([(None, None, None::<String>)]);
    let mut insert = db.prepare("INSERT INTO temp.group_map VALUES (?1, ?2, ?3, ?4)")?;
    while let Some((original_parent, parent, owner)) = stack.pop_front() {
        for (id, project, _, name) in pending.remove(&original_parent).unwrap_or_default() {
            if owner.as_ref().is_some_and(|p| *p != project)
                || local.get(&id).is_some_and(|p| *p != project)
            {
                return Err(AppError::Validation("文献分类关联到了其他项目。".into()));
            }
            let resolved = if local.contains_key(&id) {
                id.clone()
            } else {
                by_path
                    .get(&(project.clone(), parent.clone(), name.clone()))
                    .cloned()
                    .unwrap_or_else(|| id.clone())
            };
            insert.execute(params![id, resolved, parent, local.contains_key(&resolved)])?;
            by_path
                .entry((project.clone(), parent.clone(), name))
                .or_insert(resolved.clone());
            stack.push_back((Some(id), Some(resolved), Some(project)));
        }
    }
    if !pending.is_empty() {
        return Err(AppError::Validation(
            "文献分类的上级关系存在循环，未导入。".into(),
        ));
    }
    Ok(())
}

fn build_mapping(db: &Connection) -> AppResult<()> {
    map_groups(db)?;
    for (table, map, identity) in [
        ("project_cards", "card_map", "excerpt_id"),
        ("tags", "tag_map", "name"),
        ("research_roles", "role_map", "name"),
        ("synthesis_categories", "category_map", "name"),
    ] {
        db.execute_batch(&format!(
            "CREATE TEMP TABLE {map} (id TEXT PRIMARY KEY, resolved TEXT NOT NULL, in_current INTEGER NOT NULL);
             INSERT INTO temp.{map}
             SELECT s.id, COALESCE(exact.id, matched.id, s.id), (exact.id IS NOT NULL OR matched.id IS NOT NULL)
             FROM incoming.{table} s LEFT JOIN main.{table} exact ON exact.id=s.id
             LEFT JOIN main.{table} matched ON matched.project_id=s.project_id AND matched.{identity}=s.{identity};"
        ))?;
    }
    db.execute_batch(
        "CREATE TEMP TABLE existing_nodes (id TEXT PRIMARY KEY);
         INSERT INTO temp.existing_nodes SELECT id FROM main.outline_nodes;
         CREATE TEMP TABLE consumed_notes (id TEXT PRIMARY KEY);
         INSERT INTO temp.consumed_notes
         SELECT n.id FROM incoming.reading_notes n
         WHERE NOT EXISTS (SELECT 1 FROM main.reading_notes d WHERE d.id=n.id)
          AND (EXISTS (SELECT 1 FROM main.project_cards c WHERE c.source_note_id=n.id AND c.project_id=n.project_id)
           OR (n.page_number IS NOT NULL AND EXISTS (
              SELECT 1 FROM main.source_excerpts e JOIN main.project_cards c ON c.excerpt_id=e.id
              WHERE c.source_note_id IS NULL AND c.origin_kind=n.kind AND c.comment=n.content
                AND c.project_id=n.project_id AND e.document_id=n.document_id
                AND e.pdf_page=n.page_number AND e.raw_text=n.selected_text AND e.locator_json=n.locator_json
           )));"
    )?;
    Ok(())
}

fn projection(spec: &ImportTableSpec) -> String {
    spec.columns
        .iter()
        .map(|&column| {
            let expression = match (spec.table, column) {
                ("document_groups", "id") => "(SELECT resolved FROM temp.group_map WHERE id=s.id)",
                ("document_groups", "parent_id") => {
                    "(SELECT parent FROM temp.group_map WHERE id=s.id)"
                }
                ("project_documents", "group_id") => {
                    "(SELECT resolved FROM temp.group_map WHERE id=s.group_id)"
                }
                ("project_cards", "category_id") => {
                    "(SELECT resolved FROM temp.category_map WHERE id=s.category_id)"
                }
                (
                    "project_card_tags" | "project_card_roles" | "outline_card_links",
                    "project_card_id",
                ) => "(SELECT resolved FROM temp.card_map WHERE id=s.project_card_id)",
                ("project_card_tags", "tag_id") => {
                    "(SELECT resolved FROM temp.tag_map WHERE id=s.tag_id)"
                }
                ("project_card_roles", "research_role_id") => {
                    "(SELECT resolved FROM temp.role_map WHERE id=s.research_role_id)"
                }
                _ => return format!("s.{column}"),
            };
            format!("{expression} AS {column}")
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn plan_merge(db: &Connection, apply: bool, restore_links: bool) -> AppResult<ImportReport> {
    let mut report = DatabaseImportPreview::default();
    let mut statement = db.prepare(
        "SELECT CASE WHEN d.id IS NULL THEN s.file_path ELSE d.file_path END
         FROM incoming.documents s LEFT JOIN main.documents d ON d.id = s.id
         WHERE s.file_hash IS NOT NULL OR s.file_path IS NOT NULL
            OR d.file_hash IS NOT NULL OR d.file_path IS NOT NULL
         ORDER BY s.id",
    )?;
    let paths = statement
        .query_map([], |r| {
            Ok(r.get::<_, Option<String>>(0)?.map(PathBuf::from))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for spec in IMPORT_TABLES {
        let name = spec.table;
        let identity = spec.identity;
        let columns = spec.columns.join(", ");
        let projected = projection(spec);
        let exact = spec
            .columns
            .iter()
            .map(|c| format!("d.{c} IS s.{c}"))
            .collect::<Vec<_>>()
            .join(" AND ");
        let optional = match name {
            "project_card_tags" | "project_card_roles" =>
                "EXISTS (SELECT 1 FROM temp.card_map c WHERE c.id=s.project_card_id AND c.in_current)",
            "outline_card_links" =>
                "EXISTS (SELECT 1 FROM temp.card_map c WHERE c.id=s.project_card_id AND c.in_current)
                 AND EXISTS (SELECT 1 FROM temp.existing_nodes n WHERE n.id=s.outline_node_id)",
            "reading_notes" => "EXISTS (SELECT 1 FROM temp.consumed_notes n WHERE n.id=s.id)",
            _ => "0"
        };
        let incoming =
            format!("SELECT {projected}, ({optional}) AS protected FROM incoming.{name} s");
        let missing = format!("NOT EXISTS (SELECT 1 FROM main.{name} d WHERE {identity})");
        let counts = format!(
            "WITH candidates AS ({incoming})
             SELECT COUNT(*), COUNT(*) FILTER (WHERE {missing}),
               COUNT(*) FILTER (WHERE protected AND {missing}),
               COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM main.{name} d WHERE ({identity}) AND {exact}))
             FROM candidates s"
        );
        let (total, missing_count, protected, same): (i64, i64, i64, i64) =
            db.query_row(&counts, [], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })?;
        let restore = name == "outline_card_links" && restore_links;
        let added = missing_count - if restore { 0 } else { protected };
        match name {
            "projects" => {
                report.source_project_count = total;
                report.created_project_count = added;
                report.merged_project_count = total - added;
            }
            "documents" => report.source_document_count = total,
            "project_cards" => report.source_card_count = total,
            "pdf_annotations" => report.source_annotation_count = total,
            "outline_nodes" => report.source_outline_node_count = total,
            "outline_card_links" => report.optional_outline_links = protected,
            "project_card_tags" | "project_card_roles" => {
                report.preserved_card_relations += protected
            }
            "reading_notes" => report.converted_note_count = protected,
            _ => {}
        }
        report.source_item_count += total;
        report.added_item_count += added;
        report.skipped_item_count += same;
        report.conflict_item_count += total - added - same;
        if apply && added > 0 {
            let policy = if restore { "1" } else { "NOT protected" };
            let inserted = db.execute(&format!(
                "WITH candidates AS ({incoming})
                 INSERT INTO main.{name} ({columns}) SELECT {columns} FROM candidates s WHERE ({policy}) AND {missing}"
            ), [])?;
            if inserted as i64 != added {
                return Err(AppError::Validation(format!(
                    "合并 {name} 的数量与预览不一致，已撤销本次导入。"
                )));
            }
        }
    }
    Ok((report, paths))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v12_source_is_unchanged_and_its_positions_survive_import_and_reopen() -> AppResult<()> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-merge")
            .join(Uuid::new_v4().to_string());
        fs::create_dir_all(&root)?;
        let source = root.join("legacy.db");
        let local = root.join("local.db");
        let safety = root.join("before.db");
        Repository::memory()?.export_database(&source)?;
        Connection::open(&source)?.execute_batch(
            "DROP INDEX idx_card_source_note;
             ALTER TABLE project_cards DROP COLUMN source_note_id;
             ALTER TABLE reading_notes DROP COLUMN source_hash;
             ALTER TABLE reading_notes DROP COLUMN context_before;
             ALTER TABLE reading_notes DROP COLUMN context_after;
             ALTER TABLE pdf_annotations DROP COLUMN source_hash;
             DROP TABLE document_versions;
             DROP INDEX idx_pd_document;
             PRAGMA user_version=12;
             UPDATE documents SET file_hash='current-file',print_page_pdf_anchor=7,
               print_page_number_anchor=1 WHERE id='seed-document-space';
             UPDATE source_excerpts SET source_hash='previous-file' WHERE id='seed-excerpt-1';
             INSERT INTO pdf_annotations
               (id,project_id,document_id,kind,page_number,color,selected_text,locator_json,created_at,updated_at)
               SELECT 'mark','seed-project-tombs',document_id,'highlight',pdf_page,'#ffe600',
                 raw_text,locator_json,'a','b' FROM source_excerpts WHERE id='seed-excerpt-1';
             INSERT INTO reading_notes
               (id,project_id,document_id,kind,content,page_number,selected_text,locator_json,created_at,updated_at)
               SELECT 'selection','seed-project-tombs',document_id,'critique','核对',pdf_page,
                 raw_text,locator_json,'a','b' FROM source_excerpts WHERE id='seed-excerpt-1';
             INSERT INTO reading_notes(id,project_id,document_id,kind,content,page_number,created_at,updated_at)
               VALUES('page','seed-project-tombs','seed-document-space','insight','第 4 页',4,'a','b'),
                     ('whole','seed-project-tombs','seed-document-space','insight','全文',NULL,'a','b');
             UPDATE project_cards SET synthesis_state='excluded', text_override='校订'
               WHERE id='seed-card-1';
             UPDATE outline_card_links SET note='保留章节说明' WHERE id='seed-link-2';",
        )?;
        let original = fs::read(&source)?;
        assert_eq!(backup_problem(&source), None);
        {
            let mut repo = Repository::open(&local)?;
            let (plan, pdf_paths) = repo.preview_database_import(&source, &root, false)?;
            assert_eq!(plan.created_project_count, 2);
            assert_eq!(plan.source_annotation_count, 1);
            assert_eq!(plan.source_document_count, 3);
            assert_eq!(pdf_paths, vec![None]); // one missing file and two bibliographic entries
            assert!(!repo.has_projects()?);
            let (applied, _) = repo.apply_database_import(&source, &safety, false, false)?;
            assert!(!safety.exists());
            assert!(repo.backup_records()?.is_empty());
            assert_eq!(applied.added_item_count, plan.added_item_count);
        }
        let repo = Repository::open(&local)?;
        let db = &repo.connection;
        let text = |sql| db.query_row(sql, [], |r| r.get::<_, String>(0));
        assert_eq!(
            text("SELECT source_hash FROM pdf_annotations WHERE id='mark'")?,
            "previous-file"
        );
        assert_eq!(
            text("SELECT source_hash FROM reading_notes WHERE id='selection'")?,
            "previous-file"
        );
        assert_eq!(
            text("SELECT source_hash FROM reading_notes WHERE id='page'")?,
            "current-file"
        );
        assert_eq!(
            text("SELECT COALESCE(source_hash, 'none') FROM reading_notes WHERE id='whole'")?,
            "none"
        );
        assert_eq!(
            text("SELECT note FROM outline_card_links WHERE id='seed-link-2'")?,
            "保留章节说明"
        );
        assert_eq!(text("SELECT text_override FROM project_cards WHERE id='seed-card-1' AND synthesis_state='excluded'")?, "校订");
        assert_eq!(text("SELECT title FROM documents WHERE id='seed-document-space' AND print_page_pdf_anchor=7 AND print_page_number_anchor=1")?, "从墓葬空间看社会关系的形成");
        assert_eq!(
            repo.preview_database_import(&source, &root, false)?
                .0
                .added_item_count,
            0
        );
        assert_eq!(original, fs::read(&source)?);
        drop(repo);

        // Opening a local v12 library must first leave a usable old-format copy.
        // Simulate a non-writable backup target and retry after resolving it.
        let directory = root.join("backups");
        fs::write(&directory, b"blocked")?;
        assert!(
            matches!(Repository::open(&source), Err(AppError::Validation(message)) if message.contains("尚未升级"))
        );
        assert_eq!(original, fs::read(&source)?);
        fs::remove_file(&directory)?;
        let mut upgraded = Repository::open(&source)?;
        let records = upgraded.backup_records()?;
        assert_eq!(records.len(), 1);
        let copy = &records[0];
        assert!(!copy.managed && copy.is_available && copy.restore_problem.is_none());
        assert!(copy.path.contains("inkstone-before-upgrade-v12-"));
        assert!(upgraded.delete_automatic_backup(&copy.id).is_err());
        let version =
            |db: &Connection| db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0));
        assert_eq!(
            version(&validate_database_file(Path::new(&copy.path))?)?,
            12
        );
        assert_eq!(version(&upgraded.connection)?, SCHEMA_VERSION);
        drop(upgraded);
        assert_eq!(Repository::open(&source)?.backup_records()?.len(), 1);
        fs::remove_file(&copy.path)?;
        fs::remove_dir(directory)?;
        for file in [source, local] {
            fs::remove_file(file)?;
        }
        fs::remove_dir(root)?;
        Ok(())
    }

    #[test]
    fn merge_live_wal_resolves_nested_groups_and_keeps_editable_card_state() -> AppResult<()> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-merge")
            .join(Uuid::new_v4().to_string());
        fs::create_dir_all(&root)?;
        let source = root.join("incoming.db");
        let other = Repository::open_seeded(&source)?;
        other.connection.execute_batch(
            "PRAGMA wal_checkpoint(TRUNCATE);
             PRAGMA wal_autocheckpoint = 0;
             INSERT INTO document_groups VALUES
                ('remote','seed-project-tombs',NULL,'文献',10,'a','b'),
                ('child','seed-project-tombs','remote','书籍',10,'a','b'),
                ('third','seed-project-tombs','child','工具书',10,'a','b');
             INSERT INTO documents(id,title,created_at,updated_at) VALUES('wal-doc','只在日志里的书','a','b');
             INSERT INTO project_documents(project_id,document_id,sort_order,created_at,group_id)
               VALUES ('seed-project-tombs','wal-doc',10,'a','third');
             UPDATE outline_card_links SET note='原章节说明' WHERE id='seed-link-2';
             INSERT INTO reading_notes(id,project_id,document_id,kind,content,created_at,updated_at)
               VALUES('converted','seed-project-tombs','seed-document-space','insight','已转卡','a','b');"
        )?;
        let mut target = Repository::memory()?;
        target.connection.execute_batch(
            "INSERT INTO document_groups VALUES
                ('local','seed-project-tombs',NULL,'文献',10,'a','b'),
                ('local-child','seed-project-tombs','local','书籍',10,'a','b');
             UPDATE project_cards SET source_note_id='converted',comment='新笔记' WHERE id='seed-card-1';
             DELETE FROM project_card_tags WHERE project_card_id='seed-card-1';
             DELETE FROM project_card_roles WHERE project_card_id='seed-card-1';
             DELETE FROM outline_card_links WHERE id='seed-link-2';"
        )?;
        for index in 0..24 {
            let name = format!("新标签{index}");
            target.connection.execute(
                "INSERT INTO tags VALUES(?1,'seed-project-tombs',?1,'now')",
                [&name],
            )?;
            target.connection.execute(
                "INSERT INTO project_card_tags VALUES('seed-card-1',?1)",
                [&name],
            )?;
        }
        let (preview, _) = target.preview_database_import(&source, &root, false)?;
        assert_eq!(preview.added_item_count, 3);
        assert_eq!(preview.preserved_card_relations, 3);
        assert_eq!(preview.optional_outline_links, 1);
        assert_eq!(preview.converted_note_count, 1);
        let count = |db: &Connection, sql| db.query_row(sql, [], |r| r.get::<_, i64>(0));
        assert_eq!(
            count(
                &target.connection,
                "SELECT COUNT(*) FROM documents WHERE id='wal-doc'"
            )?,
            0
        );
        let (actual, _) =
            target.apply_database_import(&source, &root.join("safety.db"), false, false)?;
        assert_eq!(actual.added_item_count, preview.added_item_count);
        assert_eq!(count(&target.connection,"SELECT COUNT(*) FROM project_documents pd JOIN document_groups g ON g.id=pd.group_id WHERE pd.document_id='wal-doc' AND g.parent_id='local-child'")?,1);
        assert_eq!(
            count(
                &target.connection,
                "SELECT COUNT(*) FROM project_card_tags WHERE project_card_id='seed-card-1'"
            )?,
            24
        );
        assert_eq!(
            count(
                &target.connection,
                "SELECT COUNT(*) FROM project_card_roles WHERE project_card_id='seed-card-1'"
            )?,
            0
        );
        assert_eq!(
            count(
                &target.connection,
                "SELECT COUNT(*) FROM reading_notes WHERE id='converted'"
            )?,
            0
        );
        assert_eq!(
            count(
                &target.connection,
                "SELECT COUNT(*) FROM outline_card_links WHERE id='seed-link-2'"
            )?,
            0
        );
        let (repeat, _) = target.preview_database_import(&source, &root, false)?;
        assert_eq!(repeat.added_item_count, 0);
        let (recovered, _) =
            target.apply_database_import(&source, &root.join("safety-2.db"), false, true)?;
        assert_eq!(recovered.added_item_count, 1);
        assert_eq!(count(&target.connection,"SELECT COUNT(*) FROM outline_card_links WHERE id='seed-link-2' AND note='原章节说明'")?,1);
        let (repeat, _) = target.preview_database_import(&source, &root, false)?;
        assert_eq!(
            (repeat.added_item_count, repeat.optional_outline_links),
            (0, 0)
        );
        drop(other);
        for name in ["safety.db", "safety-2.db", "incoming.db"] {
            fs::remove_file(root.join(name))?;
        }
        fs::remove_dir(root)?;
        Ok(())
    }
}
