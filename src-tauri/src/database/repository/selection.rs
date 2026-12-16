use super::*;

#[derive(serde::Deserialize)]
struct Region {
    rects: Vec<Rect>,
}
#[derive(serde::Deserialize)]
struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

fn same_location(left: &str, right: &str) -> bool {
    if left == right {
        return true;
    }
    let parse = |value: &str| serde_json::from_str::<Region>(value);
    let (Ok(a), Ok(b)) = (parse(left), parse(right)) else {
        return false;
    };
    if a.rects.is_empty() || a.rects.len() != b.rects.len() {
        return false;
    }
    // Tolerance is relative to each line and capped in page coordinates.
    // Adjacent glyphs and identical words in different columns stay distinct.
    a.rects.iter().zip(&b.rects).all(|(a, b)| {
        let dx = (a.width.min(b.width) * 0.18).min(0.002);
        let dy = (a.height.min(b.height) * 0.18).min(0.002);
        (a.x - b.x).abs() <= dx
            && (a.y - b.y).abs() <= dy
            && (a.x + a.width - b.x - b.width).abs() <= dx
            && (a.y + a.height - b.y - b.height).abs() <= dy
    })
}

pub(super) fn excerpt(
    db: &Connection,
    input: &CreateCardFromSelectionInput,
    hash: Option<&str>,
) -> AppResult<Option<String>> {
    let mut statement = db.prepare(
        "SELECT e.id,e.locator_json FROM source_excerpts e
         LEFT JOIN project_cards c ON c.excerpt_id=e.id AND c.project_id=?5
         WHERE e.document_id=?1 AND e.pdf_page=?2 AND e.raw_text=?3 AND e.source_hash IS ?4
         ORDER BY c.id IS NULL, e.created_at",
    )?;
    let mut rows = statement.query(params![
        input.document_id,
        input.pdf_page,
        input.raw_text,
        hash,
        input.project_id
    ])?;
    while let Some(row) = rows.next()? {
        if same_location(&row.get::<_, String>(1)?, &input.locator_json) {
            return Ok(Some(row.get(0)?));
        }
    }
    Ok(None)
}

pub(super) fn annotation(
    db: &Connection,
    project: &str,
    document: &str,
    kind: &str,
    page: i64,
    text: &str,
    locator: &str,
) -> AppResult<Option<String>> {
    let mut statement = db.prepare(
        "SELECT id,locator_json FROM pdf_annotations
         WHERE project_id=?1 AND document_id=?2 AND kind=?3 AND page_number=?4 AND selected_text=?5
         AND source_hash IS (SELECT file_hash FROM documents WHERE id=?2)",
    )?;
    let mut rows = statement.query(params![project, document, kind, page, text])?;
    while let Some(row) = rows.next()? {
        if same_location(&row.get::<_, String>(1)?, locator) {
            return Ok(Some(row.get(0)?));
        }
    }
    Ok(None)
}

pub(super) fn ensure_highlight(
    db: &Connection,
    input: &CreateCardFromSelectionInput,
    now: &str,
) -> AppResult<()> {
    if annotation(
        db,
        &input.project_id,
        &input.document_id,
        "highlight",
        input.pdf_page,
        &input.raw_text,
        &input.locator_json,
    )?
    .is_some()
    {
        return Ok(());
    }
    let color = validated_color(input.highlight_color.as_deref().unwrap_or("#e8bd55"))?;
    db.execute(
        "INSERT INTO pdf_annotations(id,project_id,document_id,kind,page_number,color,selected_text,
         locator_json,comment,created_at,updated_at,source_hash)
         VALUES(?1,?2,?3,'highlight',?4,?5,?6,?7,'',?8,?8,(SELECT file_hash FROM documents WHERE id=?3))",
        params![Uuid::new_v4().to_string(),input.project_id,input.document_id,input.pdf_page,
            color,input.raw_text,input.locator_json,now])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_selection_at_two_zoom_levels_creates_one_card_and_one_highlight() -> AppResult<()> {
        let mut repo = Repository::memory()?;
        repo.connection.execute(
            "UPDATE documents SET file_hash='h',file_path='f' WHERE id='seed-document-space'",
            [],
        )?;
        let a = r#"{"page":1,"rects":[{"x":0.1475,"y":0.1637,"width":0.1828,"height":0.0246}]}"#;
        let b = r#"{"page":1,"rects":[{"x":0.1474,"y":0.1638,"width":0.1829,"height":0.0253}]}"#;
        let card = |locator: &str| CreateCardFromSelectionInput {
            project_id: "seed-project-tombs".into(),
            document_id: "seed-document-space".into(),
            raw_text: "同一段".into(),
            display_text: "同一段".into(),
            pdf_page: 1,
            print_page: None,
            locator_json: locator.into(),
            context_before: "上文".into(),
            context_after: "下文".into(),
            comment: String::new(),
            tags: vec![],
            source_reading_note_id: None,
            highlight_color: Some("#7fa88b".into()),
        };
        repo.create_card_from_selection(card(a))?;
        assert!(repo.create_card_from_selection(card(b)).is_err());
        let first = repo.get_workspace(Some("seed-project-tombs"))?;
        assert_eq!(first.pdf_annotations[0].color, "#7fa88b");
        let mark = |kind: &str| CreatePdfAnnotationInput {
            project_id: "seed-project-tombs".into(),
            document_id: "seed-document-space".into(),
            kind: kind.into(),
            page_number: 1,
            selected_text: "同一段".into(),
            locator_json: b.into(),
            color: "#a45f45".into(),
            comment: String::new(),
        };
        assert_eq!(
            repo.create_pdf_annotation(mark("highlight"))?,
            first.pdf_annotations[0].id
        );
        repo.create_pdf_annotation(mark("underline"))?;
        let other = b.replace("0.1638", "0.45");
        repo.create_card_from_selection(card(&other))?;
        let next = repo.get_workspace(Some("seed-project-tombs"))?;
        assert_eq!(next.cards.len(), first.cards.len() + 1);
        assert_eq!(next.pdf_annotations.len(), 3);
        repo.connection.execute(
            "UPDATE documents SET file_hash='different' WHERE id='seed-document-space'",
            [],
        )?;
        repo.create_card_from_selection(card(b))?;
        assert_eq!(
            repo.get_workspace(Some("seed-project-tombs"))?
                .pdf_annotations
                .len(),
            4
        );
        Ok(())
    }
}
