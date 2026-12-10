use sqlx::SqlitePool;
use std::{io::ErrorKind, path::Path};

pub(crate) async fn prune_expired(pool: &SqlitePool) -> anyhow::Result<()> {
    let managed = crate::audio::recording_preferences::get_default_recordings_folder();
    let Ok(root) = managed.canonicalize() else {
        return Ok(());
    };
    let candidates = sqlx::query_as::<_, (String, String)>(
        "SELECT id, folder_path FROM recordings
         WHERE folder_path IS NOT NULL AND status = 'completed'
         AND julianday(COALESCE(last_opened_at, updated_at)) <= julianday('now', '-30 days')",
    )
    .fetch_all(pool)
    .await?;

    for (id, folder) in candidates {
        let folder = Path::new(&folder);
        if folder.parent() != Some(managed.as_path()) {
            continue;
        }
        let resolved = match folder.canonicalize() {
            Ok(path)
                if path.parent() == Some(root.as_path())
                    && path.file_name() == folder.file_name() =>
            {
                Some(path)
            }
            Err(err) if err.kind() == ErrorKind::NotFound => None,
            _ => continue,
        };

        let mut tx = pool.begin().await?;
        let removed = sqlx::query(
            "DELETE FROM recordings WHERE id = ? AND status = 'completed'
             AND julianday(COALESCE(last_opened_at, updated_at)) <= julianday('now', '-30 days')",
        )
        .bind(&id)
        .execute(&mut *tx)
        .await?;
        if removed.rows_affected() == 0 {
            continue;
        }
        if let Some(path) = resolved {
            if let Err(err) = remove_managed_files(&path) {
                log::warn!("Could not clean expired recording {id}: {err}");
                continue;
            }
        }
        tx.commit().await?;
    }
    Ok(())
}

fn remove_managed_files(folder: &Path) -> std::io::Result<()> {
    // Restrict cleanup to files produced by the recorder. User exports may be
    // placed alongside them, so never recursively remove a meeting directory.
    for name in [
        "audio.mp4",
        "audio.m4a",
        "audio.wav",
        "audio.mp3",
        "transcripts.json",
        "transcripts_offline.json",
        "metadata.json",
    ] {
        let file = folder.join(name);
        match std::fs::symlink_metadata(&file) {
            Ok(metadata) if metadata.is_file() => std::fs::remove_file(file)?,
            Err(err) if err.kind() != ErrorKind::NotFound => return Err(err),
            _ => {}
        }
    }
    let _ = std::fs::remove_dir(folder);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::remove_managed_files;

    #[test]
    fn cleanup_preserves_exported_copies() {
        let meeting = tempfile::tempdir().unwrap();
        for name in [
            "audio.mp4",
            "transcripts.json",
            "metadata.json",
            "meeting_recording.mp4",
            "meeting_realtime.txt",
        ] {
            std::fs::write(meeting.path().join(name), b"sample").unwrap();
        }
        remove_managed_files(meeting.path()).unwrap();
        assert!(!meeting.path().join("audio.mp4").exists());
        assert!(!meeting.path().join("transcripts.json").exists());
        assert!(meeting.path().join("meeting_recording.mp4").is_file());
        assert!(meeting.path().join("meeting_realtime.txt").is_file());
        remove_managed_files(meeting.path()).unwrap();
    }
}
