English · [繁體中文](zh-TW/data.md) · [日本語](ja/data.md) · [简体中文](zh-CN/data.md)

<a id="資料和備份"></a>

# Data and backups

<a id="資料在哪裡"></a>

## Where your data is

`/data` is the only data volume, and everything is in it.

To see how much disk each of your projects takes, and what takes it, open Settings → Storage. An admin also sees the size of everyone else’s projects, without their content, and the free disk space. If the terminal of one of your own projects has packages that can be reinstalled, “Clean up” removes them right away.

| Path | Contents |
|---|---|
| `aina.db` | Accounts, avatars, sessions, tokens, the list of projects and who can use them, automations (including what webhooks received and how the other side responded, kept for at most 30 days) and the fields in the password manager, encrypted |
| `master.key` | The master key. See “The master key” below. Don’t delete it |
| `projects/<project id>/data.db` | The project’s pages and their contents |
| `projects/<project id>/log.db` | The project’s history |
| `projects/<project id>/snapshots/` | The project’s restore points |
| `projects/<project id>/blobs/` | The contents of files in Files, named by a hash of their contents. Restore points and old versions need them, so don’t delete them yourself. Deleting a file doesn’t free up space for now |
| `projects/<project id>/app.git/` | The code of all apps in the project, in one Git repo |
| `projects/<project id>/app-builds/` | Built apps, one folder per version. For each app, the 20 newest versions that were live are kept, plus the ones something still needs: the version that’s live now, the one before it, and those in restore points. Older ones are deleted automatically. Versions share identical files through hard links, so a backup made with a tool that doesn’t keep hard links takes more space, but is complete |
| `projects/<project id>/uploads/` | Unfinished uploads. Deleted automatically after 24 hours without activity |
| `packages/` | The npm packages that apps use, stored as the original archives. Shared by all projects, 2 GB at most, and the least recently used go first. If you delete them, they’re simply downloaded again the next time, so there’s no need to back them up |
| `users/<account id>/browser/<project id>/` | One person’s browser in one project: signed-in sites, tabs, site icons, the zoom of each site and downloads in progress. Whoever has this folder is signed in to those sites, so keep backups of it safe. It isn’t part of restore points. Deleting it only gives that person a brand-new browser |
| `workspaces/<project id>/` | The project’s working folder in the terminal. It belongs to the project’s own system user (20000 to 39999), so don’t change the owner. It isn’t part of restore points. `.<project id>.json` next to it says when it was last used. Both stay when the project is archived, and are deleted together with the project. If the terminal is off at that moment, they’re deleted once the terminal is back on |
| `pre-migration/` | Databases copied automatically before an upgrade. See [Upgrading](install.md#upgrading) |
| `*.db-wal`, `*.db-shm` | SQLite’s temporary files, there only while the server is running. On a clean shutdown, the server writes their contents back into the `.db` and deletes them. They belong together with the `.db`, so don’t delete them on their own |

The owner can delete an archived project with “Delete project…” under “General” in the project’s settings. Everything that belongs to it in the folders above is deleted, along with its automations, its password manager and restore points, and can’t be recovered. The copies of `aina.db` made before upgrades (the latest 3) and backups you made yourself aren’t touched.

<a id="主金鑰"></a>

### The master key

Aina encrypts the logins, keys and other secrets it keeps for you with the master key before storing them in `aina.db`. The master key is in `/data/master.key`. It’s created on the first start, and only the user that runs the server can read it.

- **If you lose it, nothing can be decrypted.** Accounts and project contents aren’t affected, but every password, key and secret has to be entered again. The server still starts, and lists in its log which settings you have to enter again.
- **If you deleted it by accident, stop the server first, put `master.key` back from your backup, then start it.** If the file isn’t there, the server creates a new key, and whatever you enter from then on is encrypted with the new one.
- **Whoever gets a backup of all of `/data` also gets the master key.** If you don’t want that, provide the key from elsewhere with `AINA_MASTER_KEY_FILE` or `AINA_MASTER_KEY`, and keep a copy yourself. Set this up before the first start. If you’re already using Aina, move the contents of `master.key` over exactly as they are.
- The master key protects against someone who has only `aina.db`. It doesn’t protect against someone who can read all of `/data`.

<a id="備份"></a>

## Backups

Aina has no backup feature, and there’s no `aina backup` command. Backups are up to you, or to something underneath such as RAID. There are three things to know:

- **Stop the container before you copy.** While the server is running, part of a database is still in its temporary `-wal` file. If another program copies the `.db` and the `-wal`, they may be from different moments, and the restored database would be corrupt. When you stop the container, the server waits for requests in progress to finish (up to 6 seconds), writes each `-wal` back into its `.db`, and closes the databases. So after a clean shutdown there’s no `-wal` or `-shm` in the folder, and copying the `.db` files is enough. If you still see a `-wal` after stopping, the server didn’t shut down cleanly (it was killed, or the power or the machine failed). The `-wal` may then hold data that hasn’t been written back, so copy it together with the `.db` of the same name, and don’t delete it.
- **Restore points are on the same disk as the data.** If the disk fails, both are gone. Restore points aren’t backups, so copy `/data` to another disk or another machine.
- **Back up the master key too.** If you copy all of `/data`, it’s included. If you provide it through an environment variable, keep a separate copy.

To back up when the data is in a named Docker volume:

```sh
docker compose stop aina
docker run --rm -v aina_aina-data:/data:ro -v "$(pwd)":/backup alpine \
  tar czf /backup/aina-backup.tar.gz -C /data .
docker compose start aina
```

Run `docker volume ls` to find the volume’s actual name. Compose uses `<folder name>_aina-data` by default. If `/data` is mounted from a path on the host, stop the container and just run `tar czf aina-backup.tar.gz -C /mnt/cache/appdata/aina .`.

To restore:

1. Stop and remove the old container with `docker compose down`. Don’t add `-v`.
2. Prepare an empty folder or a new volume. Rename the old folder and keep it for now.
3. Unpack the backup there:

   ```sh
   docker volume create aina-restored
   docker run --rm -v aina-restored:/data -v "$(pwd)":/backup:ro alpine \
     tar xzf /backup/aina-backup.tar.gz -C /data
   ```

4. In [`compose.override.yaml`](install.md#keep-your-changes-in-composeoverrideyaml), point `/data` of `aina` (and the two folders of `browser` and `terminal`) to this volume or folder, then run `docker compose up -d`. If the owner is wrong, the container fixes it from `PUID` and `PGID` when it starts, and the terminal fixes the projects’ working folders.
5. Sign in with `login-link` and check that all your projects are there.
