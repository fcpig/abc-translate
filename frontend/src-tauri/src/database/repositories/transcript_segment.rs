use sqlx::SqlitePool;

use super::super::models::TranscriptSegment;

/// A single transcript search hit (segment joined with its recording title).
#[derive(Debug, sqlx::FromRow)]
pub struct SearchResult {
    pub id: String,
    pub recording_id: String,
    pub title: String,
    pub text: String,
    pub start_ms: i64,
}

pub struct TranscriptSegmentsRepository;

impl TranscriptSegmentsRepository {
    pub async fn get_segments_by_recording(
        pool: &SqlitePool,
        recording_id: &str,
    ) -> Result<Vec<TranscriptSegment>, sqlx::Error> {
        sqlx::query_as::<_, TranscriptSegment>(
            "SELECT * FROM transcript_segments WHERE recording_id = ? ORDER BY start_ms ASC",
        )
        .bind(recording_id)
        .fetch_all(pool)
        .await
    }

    pub async fn insert_segments(
        pool: &SqlitePool,
        recording_id: &str,
        segments: &[TranscriptSegment],
    ) -> Result<(), sqlx::Error> {
        let mut tx = pool.begin().await?;
        for segment in segments {
            sqlx::query(
                "INSERT INTO transcript_segments
                 (id, recording_id, text, start_ms, end_ms, speaker, source, translation, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&segment.id)
            .bind(recording_id)
            .bind(&segment.text)
            .bind(segment.start_ms)
            .bind(segment.end_ms)
            .bind(segment.speaker.as_deref())
            .bind(segment.source.as_deref())
            .bind(&segment.translation)
            .bind(segment.created_at.0)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn fill_empty_history(
        db: &mut sqlx::SqliteConnection,
        recording_id: &str,
        segments: &[TranscriptSegment],
    ) -> Result<(), sqlx::Error> {
        let populated: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM transcript_segments WHERE recording_id = ?)"
        ).bind(recording_id).fetch_one(&mut *db).await?;
        if populated { return Ok(()); }
        Self::write_segments(db, recording_id, segments).await
    }

    async fn write_segments(
        tx: &mut sqlx::SqliteConnection,
        recording_id: &str,
        segments: &[TranscriptSegment],
    ) -> Result<(), sqlx::Error> {
        for segment in segments {
            // ⚠️⚠️ 存储 id 必须带 recording_id 命名空间（2026-10-02 真机 bug）
            //
            // 背景：`transcript_segments.id` 是**全局主键**，而段落 id 生成自
            // `format!("seg_{}", sequence_id)`，sequence_id 来自**进程级**计数器
            // `FLOW_SEQUENCE = AtomicU64::new(0)`。
            // → **App 每次重启计数器归零**，下一场录音又从 `seg_0` 开始；
            //   而上面这条 DELETE 只删**本场录音**的行，上一场的 `seg_0` 还在库里
            //   → `UNIQUE constraint failed: transcript_segments.id`，
            //     整场录音的段落全部写不进历史记录（用户实测：3 次失败）。
            //
            // 判据：`WHERE recording_id = ?` 只保证"本场"幂等，防不住跨场撞主键。
            // 修法：存入时加 `{recording_id}::` 前缀。读路径（`SELECT *`）会原样取回这个
            // id，前端拿它调 `update_segment_text`，所以读写是一致的 ✓
            let stored_id = format!("{}::{}", recording_id, segment.id);
            sqlx::query(
                "INSERT INTO transcript_segments
                 (id, recording_id, text, start_ms, end_ms, speaker, source, translation, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&stored_id)
            .bind(recording_id)
            .bind(&segment.text)
            .bind(segment.start_ms)
            .bind(segment.end_ms)
            .bind(segment.speaker.as_deref())
            .bind(segment.source.as_deref())
            .bind(&segment.translation)
            .bind(segment.created_at.0)
            .execute(&mut *tx)
            .await?;
        }
        Ok(())
    }

    pub async fn search_segments(
        pool: &SqlitePool,
        query: &str,
    ) -> Result<Vec<SearchResult>, sqlx::Error> {
        let pattern = format!("%{}%", query);
        sqlx::query_as::<_, SearchResult>(
            "SELECT ts.id, ts.recording_id, r.title, ts.text, ts.start_ms
             FROM transcript_segments ts
             JOIN recordings r ON r.id = ts.recording_id
             WHERE ts.text LIKE ?
             ORDER BY r.created_at DESC, ts.start_ms ASC",
        )
        .bind(pattern)
        .fetch_all(pool)
        .await
    }

    pub async fn update_segment_text(
        pool: &SqlitePool,
        segment_id: &str,
        text: &str,
    ) -> Result<bool, sqlx::Error> {
        let result = sqlx::query("UPDATE transcript_segments SET text = ? WHERE id = ?")
            .bind(text)
            .bind(segment_id)
            .execute(pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }
}

#[cfg(test)]
mod history_persist_tests {
    use super::*;
    use crate::database::models::DateTimeUtc;
    use crate::database::repositories::recording::RecordingsRepository;

    /// 最小可用的内存库（只建这两个表；与 migrations 的定义保持一致）。
    async fn memory_pool() -> SqlitePool {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query(
            "CREATE TABLE recordings (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                duration_ms INTEGER,
                audio_path TEXT,
                folder_path TEXT,
                source TEXT NOT NULL DEFAULT 'realtime',
                asr_engine TEXT,
                language TEXT,
                status TEXT NOT NULL DEFAULT 'completed'
            )",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "CREATE TABLE transcript_segments (
                id TEXT PRIMARY KEY,
                recording_id TEXT NOT NULL,
                text TEXT NOT NULL,
                start_ms INTEGER NOT NULL,
                end_ms INTEGER,
                speaker TEXT,
                source TEXT NOT NULL DEFAULT 'realtime',
                translation TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            )",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    fn seg(id: &str, text: &str, start_ms: i64) -> TranscriptSegment {
        TranscriptSegment {
            id: id.to_string(),
            recording_id: String::new(),
            text: text.to_string(),
            start_ms,
            end_ms: Some(start_ms + 500),
            speaker: None,
            source: Some("realtime".to_string()),
            translation: String::new(),
            created_at: DateTimeUtc(chrono::Utc::now()),
        }
    }

    #[tokio::test]
    async fn recovery_preserves_edits_and_respects_history_removal() {
        let pool = memory_pool().await;
        sqlx::raw_sql(include_str!("../../../migrations/20261212000000_removed_recordings.sql"))
            .execute(&pool).await.unwrap();
        for text in ["edited", "stale"] {
            let mut tx = pool.begin().await.unwrap();
            let id = RecordingsRepository::prepare_history(
                &mut tx, "folder", text, None, None, "completed"
            ).await.unwrap();
            TranscriptSegmentsRepository::fill_empty_history(&mut tx, &id, &[seg("1", text, 0)])
                .await.unwrap();
            tx.commit().await.unwrap();
        }
        let rows = RecordingsRepository::get_recordings(&pool).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].title, "edited");
        let id = &rows[0].id;
        let segments = TranscriptSegmentsRepository::get_segments_by_recording(&pool, id).await.unwrap();
        assert_eq!(segments[0].text, "edited");
        RecordingsRepository::delete_recording(&pool, id).await.unwrap();
        assert!(RecordingsRepository::removed_from_history(&pool, "folder").await.unwrap());
        let mut tx = pool.begin().await.unwrap();
        assert!(RecordingsRepository::prepare_history(&mut tx, "folder", "stale", None, None, "completed").await.is_err());
    }

    #[tokio::test]
    async fn folder_lookup_reuses_row_and_tracks_save_state() {
        let pool = memory_pool().await;

        let id = RecordingsRepository::create_recording(
            &pool,
            "会议",
            Some(60_000),
            None,
            Some("realtime"),
            None,
            Some("/tmp/vox-rec-1"),
            None,
        )
        .await
        .unwrap();

        // Rust 停止时写过之后，前端按 folder_path 必须能找到同一行（而不是新建第二条）
        let found = RecordingsRepository::get_by_folder_path(&pool, "/tmp/vox-rec-1")
            .await
            .unwrap()
            .expect("按 folder 应能查到刚建的行");
        assert_eq!(found.id, id);
        RecordingsRepository::update_recording_save_state(
            &pool,
            &id,
            None,
            None,
            "recoverable",
        )
        .await
        .unwrap();
        let recoverable = RecordingsRepository::get_by_folder_path(&pool, "/tmp/vox-rec-1")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(recoverable.status, Some("recoverable".to_string()));
        assert_eq!(recoverable.audio_path, None);
        assert!(RecordingsRepository::get_by_folder_path(&pool, "/tmp/不存在")
            .await
            .unwrap()
            .is_none());
    }
}
