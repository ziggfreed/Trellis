# Browsing and editing files

The **Files** tab shows every file in the repository as a folder tree, with the selected file open beside it.

![The Files view, with index.html open](images/files.png)

## Finding a file

- **Go to file** (`Ctrl+P`, or search the command palette for `go to file`): type part of a file's name or path and press `Enter`. The letters only need to appear in order, so `flvw` finds `files-view.tsx`.
- **Filter** with the box above the tree: it shows only the files whose path contains every word you type, and opens the folders they're in.
- Browse the tree with the mouse or the arrow keys (`→` opens a folder, `←` closes it).

Files you've changed show the same letter as in the Changes view (**M** modified, **?** new, and so on), and folders with changes inside get a dot. Folders and files ignored by `.gitignore` (like `node_modules`) are listed greyed out, without their contents.

## Looking at a file

The file opens with syntax highlighting. The buttons above it:

- **Blame**: who last changed each line, and in which commit.
- **History**: every commit that changed the file.
- **Changes**: if you've changed the file, its diff in the Changes view.
- **Open in editor** (the arrow): the file in your own editor.

Right-click a file in the tree for the same actions, and **Copy path**. From the Changes view or a commit's file list, right-click a file and choose **Show in Files** to jump here.

## Editing

Files in the working tree can be edited right here, for quick fixes. Press `Ctrl+S` or click **Save** to write the file; it then shows up in the Changes view like any other change.

Edits you haven't saved are kept as you move around: open another file, switch to the History tab or another repository, and they're still there when you come back. Files with unsaved edits have a dot in the tree, and the **Files** tab gets one too. **Discard** throws the edit away. If you try to close Trellis with unsaved edits, it asks first.

If the file changes on disk while you're editing it (say, in another editor), the bar above it says so; saving replaces it with your version.

For anything bigger than a quick fix, **Open in editor** hands the file to your usual editor.

## Files at another branch, tag or commit

The button at the top of the tree (**Working tree**) switches to the files of any branch or tag, as they were in that commit. You can also right-click a branch or tag in the sidebar, or a commit in the history, and choose **Browse files**.

Files there are read-only. **Blame** shows the blame as of that commit. Choose **Working tree** to go back to the files on disk.
