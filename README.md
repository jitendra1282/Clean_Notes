# Clean Notes

Clean Notes is an offline-first handwriting notebook for engineering lectures and exam revision. It uses HTML, CSS, vanilla JavaScript, IndexedDB, and a service worker. The repository includes editable sample notes so you can try the pen, erasers, and page controls as soon as it opens.

## Versions

**Current version in this checkout is v10.**

| Version | Changes | Source archive |
| --- | --- | --- |
| [v5](https://github.com/jitendra1282/Clean_Notes/tree/v5) | Select images by their corner tags, move and resize them, and remove them with the selection bar or keyboard. Restore a removal with Undo. | [Download v5 ZIP](https://github.com/jitendra1282/Clean_Notes/archive/refs/tags/v5.zip) |
| [v4](https://github.com/jitendra1282/Clean_Notes/tree/v4) | Drag and resize text boxes, edit inline, change font size from the selection bar, and delete pages from the footer. | [Download v4 ZIP](https://github.com/jitendra1282/Clean_Notes/archive/refs/tags/v4.zip) |
| [v3](https://github.com/jitendra1282/Clean_Notes/tree/v3) | Append a blank page when content is added to the last page, delete individual pages, zoom with buttons, and refit on rotation. | [Download v3 ZIP](https://github.com/jitendra1282/Clean_Notes/archive/refs/tags/v3.zip) |
| [v2](https://github.com/jitendra1282/Clean_Notes/tree/v2) | Scroll through a continuous page stack, attach images and text, and share an entire note as a PDF. | [Download v2 ZIP](https://github.com/jitendra1282/Clean_Notes/archive/refs/tags/v2.zip) |
| [v1](https://github.com/jitendra1282/Clean_Notes/tree/v1) | Offline handwriting, stroke eraser, circle-to-erase, subjects, paper templates, dark study mode, and local backups. | [Download v1 ZIP](https://github.com/jitendra1282/Clean_Notes/archive/refs/tags/v1.zip) |

v10 captures the start of each stroke as soon as the pen touches the page. It draws live ink on a separate high-resolution canvas and uses coalesced pen samples to smooth curves where the browser provides them. IndexedDB saves after one second of idle time, postpones saving when a new stroke begins, and flushes pending changes when the app goes into the background.

v8 carries strokes across page breaks and groups the segments into one undo or redo action.

v7 fixes last-page creation during a fullscreen resize and mounts new pages immediately in either view.

v6 adds edge-to-edge Full-Screen Paper Mode, a sliding toolbar, and Safari selection controls that leave text editing available.

GitHub access to this repository is required. Version archives contain the app source. Use **Export all notes (.json)** inside Clean Notes to back up your notes.

## Run locally

From the repository root, start a local web server.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/). Press **Ctrl+C** in the server terminal to stop it. Service workers require HTTPS or a local loopback address.

## GitHub Pages and iPad installation

1. In GitHub, open **Settings → Pages**, choose **Deploy from a branch**, and select the branch and **/(root)**.
2. In Safari on iPad, open the published GitHub Pages URL. Choose **Share → Add to Home Screen** and open Clean Notes from the icon.
3. Open the installed app while online so it can cache its files. Once the first load finishes, it can reopen and edit notes offline.

The app requests persistent storage at startup. The browser decides whether to grant it. Export JSON backups to keep a copy outside browser storage. [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

## Use the notebook

- Use the sidebar to create subjects, search note titles, and manage notes. Each row’s **⋯** button opens its actions. Deleting a subject moves its notes to **Unfiled**. Deleting a note removes its pages.
- Use the pen, stroke eraser, or circle-to-erase tool. The lasso erases each stroke with a sampled point inside the loop. Use **Undo** and **Redo** on each page to recover edits, including a clear.
- Turn on **Pencil only** to write with Apple Pencil and scroll with one finger. Pan and pinch with two fingers in either mode. Use the floating **−** and **+** buttons to zoom from 50% to 300%, or tap the percentage to return to fit width at 100%. The pages refit when the device rotates, and the sidebar collapses in narrow portrait layouts. On a desktop, scroll or hold **Space** while dragging to pan, and use **Ctrl/⌘ + wheel** to zoom.
- Tap **Full Screen** in the top bar or open **⋯ → Full-Screen Paper Mode** to use the whole screen for paper. The left arrow folds the drawing toolbar away, and the remaining tab opens it again. Use **Exit** on the toolbar or in the top-right corner to restore the regular controls. Pinch and scroll work in either orientation. Full-Screen Mode zooms out to fit the page width, and a thin divider marks each page break.
- Scroll through all pages in a note. Finishing a pen stroke or adding an image or text box on the last page creates one blank page with the same paper template. Use **Add Page** below the stack or **New page** in the footer to add one directly. To remove a page, tap the trash icon beside its page number or in the footer and confirm. Every note keeps at least one page. The footer lets you jump to a page or switch between light and dark paper.
- Use **Insert Image** to attach photos or files. Use **Text / Paste** to create a text box or paste from the system clipboard. You can also use the system Paste command directly on a page. The current ink color applies to new text boxes, and text boxes have three font sizes.
- Tap a text box to select it, then drag its top handle or border to move it. Resize with the right, bottom, or bottom-right handles. Double-tap the box or choose **Edit** to type on the page. The box grows as you add lines, and tapping outside saves the edit. Use **S**, **M**, or **L** to change the font size.
- Use **Select / Move Objects** or tap the image’s corner tag to select it. Drag the top handle to move it or a corner to resize it. The floating bar offers **Copy**, **Paste**, **Duplicate**, and **Remove**. A connected keyboard can remove the selected image with **Backspace** or **Delete**. The **Undo** toast stays visible for four seconds. Tap blank paper to return to the previous drawing tool.
- Use **Share** for a single PDF of the entire note, including the paper, attachments, and handwriting. The app opens the device share sheet when file sharing is supported and downloads the PDF otherwise. **Export** still offers the browser’s print dialog and PNG exports, including a ZIP for multiple pages. PDFs use light paper and PNG exports use the current paper theme.
- Select **Export all notes (.json)** to save folders, notes, pages, attachments, and per-page undo and redo history. **Import notes (.json)** adds copies to the current library.

The service worker downloads updates when Clean Notes opens online. If the old version is still on screen after the update downloads, reload the page or reopen Clean Notes from the Home Screen. Notes stay in IndexedDB on the same site.
