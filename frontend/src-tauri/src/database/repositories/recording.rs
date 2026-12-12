use sqlx::SqlitePool;

use super::super::models::{Recording, TranscriptSegment};
use super::transcript_segment::TranscriptSegmentsRepository;

/// A recording together with its transcription segments.
pub struct RecordingWithSegments {
    pub recording: Recording,
    pub segments: Vec<TranscriptSegment>,
}

pub struct RecordingsRepository;

impl RecordingsRepository {
    pub async fn get_recordings(pool: &SqlitePool) -> Result<Vec<Recording>, sqlx::Error> {
        sqlx::query_as::<_, Recording>("SELECT * FROM recordings ORDER BY created_at DESC")
            .fetch_all(pool)
            .await
    }

    // Called inside the same transaction as the transcript insert. Recovery
    // may complete audio, but must preserve edited titles and existing text.
    pub async fn prepare_history(
        tx: &mut sqlx::SqliteConnection,
        folder: &str,
        title: &str,
        duration: Option<i64>,
        audio: Option<&str>,
        status: &str,
    ) -> Result<String, sqlx::Error> {
        if let Some(id) = sqlx::query_scalar::<_, String>(
            "SELECT id FROM recordings WHERE folder_path = ? ORDER BY created_at DESC LIMIT 1"
        ).bind(folder).fetch_optional(&mut *tx).await? {
            if status == "completed" {
                Self::update_recording_save_state(tx, &id, duration, audio, status).await?;
            }
            return Ok(id);
        }
        if Self::removed_from_history(&mut *tx, folder).await? {
            return Err(sqlx::Error::RowNotFound);
        }
        Self::create_recording(tx, title, duration, audio, Some("realtime"), None, Some(folder), Some(status)).await
    }

    pub async fn removed_from_history<'a>(
        db: impl sqlx::Executor<'a, Database = sqlx::Sqlite>,
        folder: &str,
    ) -> Result<bool, sqlx::Error> {
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM removed_recordings WHERE folder_path = ?)")
            .bind(folder).fetch_one(db).await
    }

    pub async fn get_by_folder_path(
        pool: &SqlitePool,
        folder_path: &str,
    ) -> Result<Option<Recording>, sqlx::Error> {
        sqlx::query_as::<_, Recording>(
            "SELECT * FROM recordings WHERE folder_path = ? ORDER BY created_at DESC LIMIT 1",
        )
        .bind(folder_path)
        .fetch_optional(pool)
        .await
    }

    pub async fn get_recording(
        pool: &SqlitePool,
        id: &str,
    ) -> Result<Option<RecordingWithSegments>, sqlx::Error> {        let recording = sqlx::query_as::<_, Recording>("SELECT * FROM recordings WHERE id = ?")
            .bind(id)
            .fetch_optional(pool)
            .await?;

        match recording {
            Some(recording) => {
                let segments =
                    TranscriptSegmentsRepository::get_segments_by_recording(pool, id).await?;
                Ok(Some(RecordingWithSegments {
                    recording,
                    segments,
                }))
            }
            None => Ok(None),
        }
    }

    pub async fn delete_recording(pool: &SqlitePool, id: &str) -> Result<bool, sqlx::Error> {
        let result = sqlx::query("DELETE FROM recordings WHERE id = ?")
            .bind(id)
            .execute(pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn update_recording_title(
        pool: &SqlitePool,
        id: &str,
        title: &str,
    ) -> Result<bool, sqlx::Error> {
        let result = sqlx::query("UPDATE recordings SET title = ?, updated_at = ? WHERE id = ?")
            .bind(title)
            .bind(chrono::Utc::now())
            .bind(id)
            .execute(pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn update_recording_duration(
        pool: &SqlitePool,
        id: &str,
        duration_ms: i64,
    ) -> Result<bool, sqlx::Error> {
        let result =
            sqlx::query("UPDATE recordings SET duration_ms = ?, updated_at = ? WHERE id = ?")
                .bind(duration_ms)
                .bind(chrono::Utc::now())
                .bind(id)
                .execute(pool)
                .await?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn update_recording_save_state<'a>(
        pool: impl sqlx::Executor<'a, Database = sqlx::Sqlite>,
        id: &str,
        duration_ms: Option<i64>,
        audio_path: Option<&str>,
        status: &str,
    ) -> Result<(), sqlx::Error> {
        sqlx::query(
            "UPDATE recordings
             SET duration_ms = COALESCE(?, duration_ms), audio_path = ?, status = ?, updated_at = ?
             WHERE id = ?",
        )
        .bind(duration_ms)
        .bind(audio_path)
        .bind(status)
        .bind(chrono::Utc::now())
        .bind(id)
        .execute(pool)
        .await?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn create_recording<'a>(
        pool: impl sqlx::Executor<'a, Database = sqlx::Sqlite>,
        title: &str,
        duration_ms: Option<i64>,
        audio_path: Option<&str>,
        source: Option<&str>,
        asr_engine: Option<&str>,
        folder_path: Option<&str>,
        status: Option<&str>,
    ) -> Result<String, sqlx::Error> {
        let id = format!("recording-{}", uuid::Uuid::new_v4());
        let now = chrono::Utc::now();

        sqlx::query(
            "INSERT INTO recordings
             (id, title, created_at, updated_at, duration_ms, audio_path, folder_path, source, asr_engine, language, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(title)
        .bind(now)
        .bind(now)
        .bind(duration_ms)
        .bind(audio_path)
        .bind(folder_path)
        .bind(source.unwrap_or("realtime"))
        .bind(asr_engine)
        .bind(Option::<String>::None) // language
        .bind(status.unwrap_or("completed"))
        .execute(pool)
        .await?;

        Ok(id)
    }
}
