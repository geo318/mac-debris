# debris

Find what fills your Mac's disk, and erase it with a click. A full-screen terminal app for developers.

```
npx mac-debris --dry-run     # look around, erase nothing
npm install -g mac-debris    # then run: debris
```

Needs macOS and Node 20 or newer (or Bun). No other dependencies. It sends nothing anywhere.

## Two cleanups

You do not have to look inside anything. Press **Clean up**, or run `debris clean`.

| | Clean up (default) | Aggressive (your choice) |
|---|---|---|
| Caches and downloads that come back by themselves | Erases | Erases |
| Installed packages of projects idle for 14 days (git worktrees: 3) | Erases | Erases |
| Logs and crash reports older than 30 days, replaced editor extensions | Erases | Erases |
| In `_to_delete` and similar: caches debris recognises by their content | Erases | Erases |
| In `_to_delete` and similar: anything else | **Moves to the Trash** | **Moves to the Trash** |
| Things you must install or download again: packages of recent projects, test browsers | Leaves | Erases |
| Git worktrees idle for 14 days, with no unsaved work. The branch stays | Leaves | Erases |
| Installers in Downloads | Leaves | Moves to the Trash |
| In use, unknown, Docker images and volumes, simulators, emulators, release archives, test results, iPhone backups | Leaves | Leaves |

What is left alone can still be erased row by row.

Packages from a private registry or repository download again only while you have access. So a package cache or a project is in a cleanup only when debris can read where every package came from and knows each place as public. Otherwise it is left alone, and the row says why. The pip cache, pnpm stores and projects installed with pnpm 11 do not record this, so they are always left alone. It cannot tell apart public and private packages on npmjs.com when you are signed in on this Mac, or Swift packages with an https address on github.com.

Moving to the Trash frees space only when you empty it. The old place of everything is in `~/Library/Logs/debris.log`. If iCloud syncs Desktop and Documents, its Trash empties itself after 30 days.

```
debris clean --dry-run
debris clean
debris clean --aggressive
```

## What the marks mean

| Mark | Meaning | What a click does |
|---|---|---|
| ★ green | **Recommended.** Can be rebuilt or is no longer needed. | Erases |
| ● green | **Can be rebuilt**, but you may notice it is gone (slower next install or build). | Erases |
| ● yellow | **Check first.** In use, personal, unknown, or hard to replace. | Asks first |
| ● blue | **Worth checking.** Big things with advice on how to shrink them. | Opens Finder, never erases |

Click `▸` (or press `e`) on any row to see how safe it is, what was checked, and the exact folders or command. "Expand all" does it for a whole area. `debris list --explain` prints the same.

## What it looks at

- **Projects:** `node_modules`, `.next`, `.turbo`, Python environments, Pods and native builds that git ignores. Recommended only after 14 days without changes (worktrees: 3), with a lockfile or package list to rebuild from, and only if nothing debris knows about points to the project.
- **Git worktrees:** only without uncommitted work. The branch stays. Files git ignores, such as `.env` or a local database, are copied to `~/_worktree-leftovers` first. The row lists what is copied and what is not.
- **Developer caches:** npm, Bun, pnpm, Yarn, uv, pip, Go, Cargo, Gradle, Homebrew, old editor extensions and more.
- **Xcode, simulators and Android, Docker images and build cache, app caches, old logs.**
- **Pileups:** `_to_delete` folders (often left by AI agents that may not delete files), the Trash, installers, iPhone backups.

## What it will not do

- Erase committed files, git history, passwords, keys, chat history, Docker volumes or containers.
- Use `sudo`, force git or Docker, or touch a Docker on another computer.
- Erase something it can see is in use without telling you first. It checks open files and running programs again right before erasing. If macOS cannot list them, nothing is a one-click erase.

No tool can know everything about your Mac. A project may be used in a way debris cannot see, so read the row before you erase.

Erasing is permanent, except where you choose "Move to Trash". Have a backup, and try `--dry-run` first.

## Automatic cleanup

Off until you turn it on. It erases only what is marked ★, without asking, and writes every item to the log.

```
debris auto run --dry-run    # see what it would erase now
debris auto on               # every day at 12:30
debris auto on --weekly --at 9 --below 50   # Mondays, only when under 50 GB is free
debris auto status
debris auto off
```

If the Mac is asleep at that time, it runs after waking up.

Run `debris auto off` **before** you uninstall the package. The schedule uses its own copy in `~/Library/Application Support/debris`, so removing the package alone does not stop it.

## Settings

Press `p` on a row to protect it, so it is not listed again. Settings are in `~/.config/debris/config.json`:

```json
{ "roots": ["~/my-projects"], "keep": ["~/apps/important"], "idleDays": 14, "worktreeIdleDays": 3 }
```

Everything erased is written to `~/Library/Logs/debris.log`.

## Good to know

- Sizes are upper limits. macOS can share files between copies, and Time Machine snapshots can hold on to space for a day.
- macOS may ask to let the terminal read Downloads, Documents or other apps' data. Saying no only hides those rows.
- The Trash and iPhone backups appear only if the terminal has Full Disk Access.

## License

MIT. Provided as is, without warranty. See `LICENSE`.
