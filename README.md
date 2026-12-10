# Clean Notes

Clean Notes is an offline-first handwriting notebook for engineering lectures and exam revision. It uses HTML, CSS, vanilla JavaScript, IndexedDB, and a service worker. The repository includes editable sample notes so you can try the pen, erasers, and page controls as soon as it opens.

## Download the source

[Download Clean Notes as a ZIP](https://github.com/jitendra1282/Clean_Notes/archive/refs/heads/main.zip). Sign in to GitHub with an account that has access to this repository.

## Run locally

From the repository root, serve the files with any static HTTP server. For example, run `python3 -m http.server 8000`, then open `http://localhost:8000/`. Service workers require HTTPS or localhost.

## GitHub Pages and iPad installation

1. Push the root files to your repository. In GitHub, open **Settings → Pages**, choose **Deploy from a branch**, and select the branch and **/(root)**.
2. In Safari on iPad, open the published GitHub Pages URL. Choose **Share → Add to Home Screen** and open Clean Notes from the icon.
3. Open the installed app while online so it can cache its files. Once the first load finishes, it can reopen and edit notes offline.

The app requests persistent storage at startup. The browser decides whether to grant it. Export JSON backups to keep a copy outside browser storage. [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

## Use the notebook

- Use the sidebar to create subjects, search note titles, and manage notes. Each row’s **⋯** button opens its actions. Deleting a subject moves its notes to **Unfiled**. Deleting a note removes its pages.
- Use the pen, stroke eraser, or circle-to-erase tool. The lasso erases each stroke with a sampled point inside the loop. Use **Undo** and **Redo** on each page to recover edits, including a clear.
- Turn on **Pencil only** to suppress finger inking. Pan and pinch with two fingers. Tap the zoom badge to restore the fit-width starting view at 100%. On a desktop, scroll to pan, hold **Space** while dragging to pan with a mouse, or use **Ctrl/⌘ + wheel** to zoom.
- Use the bottom controls to change the current paper template, set the default for new pages, switch between light and dark paper, and select or add pages.
- Use the sidebar’s download icon to print the current note or save it as a multi-page PDF through the browser’s print dialog. PDF uses light paper. PNG exports use the current paper theme. Export multiple PNG pages as a ZIP.
- Select **Export all notes (.json)** to save folders, notes, pages, and per-page undo and redo history. **Import notes (.json)** adds copies to the current library.

All app assets resolve relative to the deployment directory. When updating cached assets in a deployment, increment the cache version in `service-worker.js`. The new version takes over after the old app windows close.
