# Reefnote backups and test isolation

## Automatic copies on this Mac

The user LaunchAgent `com.reefnote.backup` checks the default project data folder at login and every 900 seconds while the Mac is awake and the user is logged in. Reefnote can be closed. Sleep, logout or an error can extend the interval. Start a manual snapshot after an important writing session with `npm run backup`.

Open `~/Library/Application Support/Reefnote/Backups` in Finder. The job archives the SQLite database through SQLite's online backup API, including committed WAL changes. It also copies the style library and other ordinary data files. It skips logs, previous backups and SQLite sidecars. The source database is opened read-only. The job checks database integrity, foreign keys, nonempty novel count and archived file hashes before publishing. An unchanged snapshot reuses the latest valid archive. Only new ZIPs registered in retention.json can expire. Keep all changes for 24 hours, then the newest per UTC day for 30 days, ISO week for 12 weeks and month for 12 calendar months including this month. These windows overlap. An isolated restore must succeed before any retirement. The latest copy, keys, unregistered files and milestones never rotate. Counts and storage can grow with activity, milestones and archive size.

The locked Protected-Recovery folder contains verified copies of the original recovery material, three prior archives and their key. Never remove it. Weekly checks restore the latest archive into private temporary storage and verify protected checksums. Run `npm run backup:check` to do this now or `npm run backup:milestone` to permanently retain the current state. The Mac checks the database before startup migrations and pins a snapshot when database source files change. Failed checks block migration.

A separate watch agent checks every 15 minutes. It requests Mac notifications on failures, more than 35 minutes without a check, backup usage above 5 GiB or free space below 15 GiB. Repeated warnings are limited to daily while unchanged. Allow notifications on the Mac. These are warnings, not hard storage limits.

The archive contains private writing. ZIP compression does not encrypt it. The folder is owner-only. Provider credentials remain protected by the app's key. The matching key is saved separately in `keys/`. Preserve the **entire backup folder**, including keys, on an independent encrypted drive for protection from loss of this Mac. A local snapshot alone cannot cover disk failure. No data is sent off the Mac by this job.

## Check operation

Run `npm run backup:status` to see the last check, last published archive and counts. Times use UTC. A failed or stale check exits with an error. The job requests a local notification on failure. Inspect `errors.log` or run the following command if needed.

```sh
launchctl print gui/$(id -u)/com.reefnote.backup
```

An idle job normally reports “not running” with last exit code 0. The installed plist lives in `~/Library/LaunchAgents/com.reefnote.backup.plist`. The job uses the absolute path to this project and the system Python 3. If setting up a new Mac with the same default data layout, install once from the project directory.

```sh
/usr/bin/python3 -I scripts/backup.py install
/usr/bin/python3 -I scripts/backup.py protect
/usr/bin/python3 -I scripts/backup.py install-watch
launchctl bootstrap gui/$(id -u) "$HOME/Library/LaunchAgents/com.reefnote.backup.watch.plist"
launchctl bootstrap gui/$(id -u) "$HOME/Library/LaunchAgents/com.reefnote.backup.plist"
```

## Recover into a separate directory

Pick the last known good archive, especially if an unwanted change has already been backed up. Confirm the matching keys folder is next to the archive. Substitute the chosen archive name below and use a new destination.

```sh
/usr/bin/python3 -I scripts/backup.py restore \
  "$HOME/Library/Application Support/Reefnote/Backups/ARCHIVE.zip" \
  "$HOME/Reefnote-recovered"
```

This verifies the hashes, key reference, integrity and counts before exposing the recovered folder. It refuses an existing destination and never installs over the running app. Do not copy an older database over a live SQLite file. Keep the current files, key and WAL together. Switching to a verified restore is a separate, explicitly authorized operation.

## Isolated test environments

Run `npm test` or `npm run test:watch`. The launcher sets the in-memory SQLite path before importing Vitest. The setup file supplies a new temporary directory per test file. Database and key access reject missing or persistent test configuration. On macOS the launcher requires the OS sandbox. It blocks direct access to the project data and local recovery folders, including from native SQLite. A dummy file checks that the sandbox is active. Unit tests cannot make outbound TCP connections.

Run `npm run dev` to open an empty in-memory workspace on port 4318. Development data is temporary. Browser checks such as `node scripts/smoke-theatre.mjs` require a current Node build and Chrome. Each starts its own in-process app on a dynamically assigned loopback port. They ignore existing app URLs and use only fictional records. The macOS sandbox allows local TCP for development and browser checks, excluding production port 4317. Do not point manual or automated tests at the writing server.

The backup regression command `/usr/bin/python3 -B scripts/test-backup.py` exercises a fictional temporary database including its WAL, unchanged snapshots, key rotation, empty library protection, corrupt archives and restore to a fresh path.
