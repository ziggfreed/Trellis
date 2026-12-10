# Troubleshooting

## "Git doesn't know your name and email"

Set them from the card on the home screen, or run **Set your git name and email…** in the [command palette](Command-Palette).

## A git command failed

The message shows git's own error. Open the **Git log** (`` Ctrl+` ``, or **Git log** in the status bar) to see exactly which command ran; failed commands show git's error underneath, in red. Click a command to copy it and run it yourself in a terminal. See [the git log](The-Repository-Window#the-git-log-see-exactly-what-trellis-runs).

## A commit failed because of a hook

Repositories can have hooks (such as a pre-commit check) that run before a commit and can stop it. Their output is shown in the error message. Fix what they complain about and commit again.

## Pushing or pulling asks for a password every time

Set up a [credential manager](https://git-scm.com/doc/credential-helpers) or SSH keys. Trellis uses whatever git is configured with.

## My push was rejected

Someone else pushed first. **Pull** (or **Pull with rebase**) to get their commits, then push again. See [Fetch, pull and push](Branches-and-Remotes#fetch-pull-and-push).

## I did something by mistake

Press `Ctrl+Z`. If that's not enough, see [Undo and recovering work](Undo-and-Recovering-Work), including how to find commits that seem lost.

## I'm stuck in a merge or rebase

The banner at the top has **Abort**, which puts everything back to how it was before it started. See [Conflicts](Merges-Rebases-and-Conflicts#conflicts).

## Windows or macOS won't open Trellis

Until the builds are signed, Windows shows "Windows protected your PC" (click **More info → Run anyway**) and macOS blocks the app (open **System Settings → Privacy & Security** and click **Open Anyway**).

## Trellis makes my computer slow

Trellis refreshes a repository when its files change, and each refresh runs git. It limits this to about once a second per repository, skips gitignored files, and stops entirely while its window is minimised. If it still seems busy:

- Open the **Git log** (`` Ctrl+` ``). If commands keep scrolling past while you do nothing, something keeps changing the repository's files.
- Look at the **diagnostics** (below): a line like "changed 30 times in a minute" names the repository, and "waited 4.2 s for earlier operations to finish" means an operation was queued behind another one.
- In the **Git log**, tick **Show read-only commands** and look at the times: a large "waiting" figure means too much was running at once; a large time on its own means git itself was slow (a big repository, or antivirus scanning git).
- Folders that change all the time (build output, caches, logs) should be in `.gitignore`; then Trellis ignores them.
- Close tabs you're not using: Trellis only watches open repositories.

Trellis pauses its background work while the computer sleeps and resumes 30 seconds after it wakes. If a Trellis window ever stops responding, it still closes a few seconds after you close it.

## A plugin misbehaves

Turn it off in **Settings → Plugins**. Errors are shown under the plugin. See [Using plugins](Using-Plugins#when-a-plugin-misbehaves).

## Something else

Please [open an issue](https://github.com/ziggfreed/Trellis/issues) with the steps to reproduce it, and paste in the **diagnostics**: in **Settings → General → Diagnostics** (or the command palette), click **Copy diagnostics**. That copies the versions of Trellis, git and your system, plus the recent entries from Trellis's log: failed git commands with git's error, and any errors inside Trellis. Have a look before sending: it includes your repositories' folder paths.

**Open log folder** (next to it) shows the log file itself, `trellis.log`, in Trellis's settings folder:

- Windows: `%APPDATA%\Trellis\logs`
- macOS: `~/Library/Application Support/Trellis/logs`
- Linux: `~/.config/Trellis/logs`

It's plain text and never grows past about 2 MB (older entries move to `trellis.old.log`, which is replaced each time).
