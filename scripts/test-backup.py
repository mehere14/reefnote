import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from backup import snapshot, restore


class Backups(unittest.TestCase):
    def test_rotation(self):
        import backup as b
        from unittest.mock import patch
        d = b.datetime
        now = d.datetime(2026,12,22,12,tzinfo=b.UTC)
        names = [(now-d.timedelta(minutes=15*i)).strftime(b.STAMP) for i in range(400*96)]
        kept = set(names)-set(b.expired(names, now))
        self.assertTrue(set(names[:96]) <= kept)
        self.assertTrue(130 < len(kept) < 155)
        self.assertNotIn(names[-1], kept)
        with tempfile.TemporaryDirectory(prefix='reefnote-fixture-') as tmp:
            root = Path(tmp).resolve()/'copies'
            root.mkdir()
            latest, old, other = names[0],names[-1],names[-2]
            for name in (latest,old,other):
                (root/name).write_bytes(b'sample')
            state = {'managed':{old:b.digest(root/old)}}
            b.save(root/'retention.json',state)
            info = dict(changed=False,archive=latest)
            with patch('backup.restore', side_effect=ValueError):
                with self.assertRaises(ValueError):
                    b.maintain(root,info,'run',root)
            self.assertTrue((root/old).exists())
            with patch('backup.restore'):
                b.maintain(root,info,'run',root)
            self.assertFalse((root/old).exists())
            self.assertTrue((root/other).exists())
            with self.assertRaises(ValueError):
                b.expired(['../'+old],now)
            with patch('backup.shutil.disk_usage') as disk:
                disk.return_value.free=1
                self.assertTrue(b.storage(root)['warnings'])
            self.assertFalse(b.health(root)['ok'])

    def test_round_trip(self):
        with tempfile.TemporaryDirectory(prefix='reefnote-fixture-') as temp:
            base = Path(temp).resolve()
            data, root = base / 'fiction', base / 'copies'
            data.mkdir()
            (data / 'secret.key').write_bytes(b'a' * 32)
            (data / 'style-library').mkdir()
            (data / 'style-library/example').write_text('a sample')
            db = sqlite3.connect(data / 'novel.db')
            self.addCleanup(db.close)
            db.execute('PRAGMA journal_mode=WAL')
            for table in ['novels', 'cards', 'messages', 'scene_prose']:
                db.execute('CREATE TABLE '+table+' (title TEXT)')
            db.execute("INSERT INTO novels VALUES ('Fiction')")
            db.commit()
            first = snapshot(data, root, 'migration')
            self.assertEqual(first['protected'],1)
            self.assertFalse(snapshot(data, root)['changed'])
            db.execute("INSERT INTO messages VALUES ('Committed WAL entry')")
            db.commit()
            second = snapshot(data, root)
            self.assertTrue(second['changed'])
            self.assertEqual(second['counts']['messages'], 1)
            archive = root / second['archive']
            with zipfile.ZipFile(archive) as z:
                self.assertNotIn('secret.key',z.namelist())
            restore(archive,base / 'copy')
            self.assertEqual((base / 'copy/secret.key').read_bytes(),b'a' * 32)
            self.assertEqual((base / 'copy/style-library/example').read_text(),'a sample')
            with self.assertRaises(FileExistsError):
                restore(archive,base / 'copy')
            (data / 'secret.key').write_bytes(b'b' * 32)
            third = snapshot(data, root)
            self.assertTrue(third['changed'])
            restore(root / first['archive'], base / 'old')
            self.assertEqual((base / 'old/secret.key').read_bytes(), b'a' * 32)
            with zipfile.ZipFile(root / 'bad.zip', 'w') as broken:
                broken.writestr('manifest.json','{}')
            with self.assertRaises(KeyError):
                restore(root / 'bad.zip',base / 'partial')
            self.assertFalse((base / 'partial').exists())
            db.execute('DELETE FROM novels')
            db.commit()
            with self.assertRaises(ValueError):
                snapshot(data, root)
            self.assertTrue((root / first['archive']).exists())
            self.assertTrue(archive.exists())
            db.close()


if __name__ == '__main__':
    unittest.main()

