import type Database from 'better-sqlite3';

export function migrateGroups(db:Database.Database) {
 const validate=`
  SELECT CASE WHEN NOT EXISTS(
   SELECT 1 FROM cards f JOIN cards t ON t.id=NEW.to_id
   WHERE f.id=NEW.from_id AND f.type IN ('character','group') AND t.type='group'
     AND f.novel_id=NEW.novel_id AND t.novel_id=NEW.novel_id
  ) THEN RAISE(ABORT,'Only characters and groups can belong to a group') END;
  SELECT CASE WHEN EXISTS(
   WITH RECURSIVE ancestors(id) AS (
    SELECT NEW.to_id UNION
    SELECT l.to_id FROM links l JOIN ancestors a ON l.from_id=a.id
    WHERE l.label='member of' AND l.novel_id=NEW.novel_id AND l.id!=NEW.id
   ) SELECT 1 FROM ancestors WHERE id=NEW.from_id
  ) THEN RAISE(ABORT,'That would make the group a member of itself.') END;
 `;
 db.exec(`
  CREATE TRIGGER IF NOT EXISTS validate_membership_insert BEFORE INSERT ON links
  WHEN NEW.label='member of' BEGIN ${validate} END;
  CREATE TRIGGER IF NOT EXISTS validate_membership_update BEFORE UPDATE OF from_id,to_id,novel_id,label ON links
  WHEN NEW.label='member of' BEGIN ${validate} END;
 `);
}
