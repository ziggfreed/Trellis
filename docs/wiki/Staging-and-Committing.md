# Staging and committing

A commit is a snapshot of the changes you choose. Git doesn't automatically include everything you've changed: you **stage** what should go in the next commit first. That lets you split your work into tidy commits, even down to single lines.

Open the **Changes** view (`Ctrl+Shift+G`, or **Changes** at the top):

![The Changes view](images/changes.png)

- **Staged** (top): what the next commit will contain.
- **Unstaged** (below): everything else you've changed, including new files (marked `?`).
- The **diff** of the selected file is on the right.
- The **commit box** is at the bottom left.

Both lists are ordered by folder, then by file name, so all the changes in one folder are listed together. In Unstaged, new files come after changes to existing files, sorted the same way. Drag the divider between the two lists to resize them.

## Staging files

- Click **+** on a file to stage it, or **+** on the Unstaged header to stage everything (**Stage all**).
- **Double-click** a file to move it between the lists.
- **Swap** the two lists with the arrows on the Staged header (or **Swap staged and unstaged files** in the command palette): staged files become unstaged and unstaged ones (new files too) become staged. Files that are partly staged (with both staged and unstaged changes) stay as they are. **Undo** reverses the whole swap.
- **Drag** files from one list to the other.
- **Select several files** with `Ctrl`+click (or `Cmd`+click) and `Shift`+click for a range. The header buttons then say **Stage selected**, **Stash selected** and so on, and act on just those files. The panel on the right shows the changes to all of them, one file after another, with the same buttons for staging hunks and lines.
- **Use the keyboard**: with a file focused, `↑`/`↓` move through the files and show each diff (from the last staged file, `↓` carries on into Unstaged), `Shift`+`↑`/`↓` extends the selection, and `Home`/`End` jump to the first or last file.

Staged files move back with **−** (or **Unstage all** on the Staged header).

## Staging part of a file

You don't have to commit a whole file. In the diff on the right:

- Each block of changes (a **hunk**) has its own **Stage** and **Discard** buttons.
- **Click a changed line** to select it, and `Shift`+click to select a range. The toolbar then shows how many lines are selected, with buttons that act on just those lines:

![One line selected, ready to stage on its own](images/stage-lines.png)

The rest stays unstaged, ready for another commit. In the Staged list, the same buttons **Unstage** lines instead. This works in both unified and side-by-side layouts.

## Who you're committing as

Above the message box, **Committing as** shows the name and email git will record on the commit. Sites like GitHub show your commits under whichever account owns that email, so check it before you push. If it says **Set for this repository only**, this repository has its own name and email that override your usual ones (easy to forget about).

Click **Change** to correct them, and choose whether the new name and email are for **Every repository** or **Only this repository** (for example, a work email for a work project). Choosing **Every repository** also removes the repository's own setting, so it uses your usual name and email again.

This is the commit author. The account you sign in to the remote with (for example, in a password or sign-in prompt when you push) is a separate thing that git doesn't record on commits.

## Writing the message

1. **Summary**: one line saying what the commit does, ideally under about 72 characters (the box warns when it's long).
2. **Description** (optional): why, and anything a reviewer should know.
3. Click **Commit** or press `Ctrl+Enter`.

**Reusing a message.** The clock button next to the summary lists your recent commit messages, which is handy when several commits belong to one ticket. Click one to fill in both parts, or use its **Summary** or **Description** button to take just one.

**Options under the message:**

- **Amend** replaces the last commit instead of making a new one, for example to fix a typo in its message or add a forgotten file.
- **Push** pushes straight after committing. It stays ticked until you untick it. After amending a commit you'd already pushed, Trellis offers a safe force push.

With [AI](AI-Features) turned on, **Suggest** writes a message from your staged changes. The built-in [Conventional Commits plugin](Using-Plugins) can help you write messages like `feat(ui): add dark mode`.

## Throwing changes away

- **Discard** on a file, a hunk or selected lines throws away those unstaged changes.
- **Discard all** on the Unstaged header throws away every unstaged change.
- In the Staged list, **Discard staged changes** puts files back to the last commit, losing their staged and unstaged changes (files added since are deleted).

Trellis asks first, and [undo](Undo-and-Recovering-Work) (`Ctrl+Z`) brings discarded changes back.

## Stashing: putting work aside

A **stash** saves changes and removes them from your working files, so you can switch to something else and come back later.

- **Stash** in the toolbar stashes everything (with an optional message, and optionally new files too).
- **Stash selected** (or the stash button on a list header) stashes only some files, so you can commit the rest now.
- Your stashes are in the sidebar under **Stashes**. Click one to see its changes; right-click it to **apply**, **pop** (apply and delete) or **delete** it.

## Editing a file in the diff

Choose **Edit** above a file's diff to change it right there. What git has is shown inline, so you can see your changes as you type. Press `Ctrl+S` (or **Save**) to save it.

## Ignoring files

Right-click a file and choose **Ignore** to add the file, every file with its extension, or one of its folders to `.gitignore`. Every folder level is listed, from the file's own folder up to the top, so for `assets/raw/2024/photo.jpg` you can ignore `assets/raw/2024/`, `assets/raw/` or all of `assets/`. If matching files are already committed, Trellis offers to stop tracking them (they stay on your computer).
