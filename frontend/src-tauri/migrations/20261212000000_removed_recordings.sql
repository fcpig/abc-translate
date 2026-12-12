-- Keep files on disk while preventing startup recovery from undoing a removal.
CREATE TABLE removed_recordings (folder_path TEXT PRIMARY KEY);
CREATE TRIGGER remember_removed_recording AFTER DELETE ON recordings
WHEN OLD.folder_path IS NOT NULL
BEGIN
    INSERT OR IGNORE INTO removed_recordings VALUES (OLD.folder_path);
END;
