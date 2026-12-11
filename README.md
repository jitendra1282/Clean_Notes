# Clean Notes

Clean Notes is an offline-first iPad notebook for low-latency handwriting in lectures and exam revision. Its browser-based ink pipeline preserves the Apple Pencil samples it receives, carries continuous strokes across page boundaries, and packages editable notes and printable PDFs into subject folders. It runs as an installable PWA with zero runtime dependencies.

**Current workspace:** v11 application shell · IndexedDB schema v1 · editable backup format v3

[Live demo placeholder](https://username.github.io/repo-name/) · [Software requirements](docs/SRS.md) · [Architecture](docs/ARCHITECTURE.md) · [SVG diagrams](docs/diagrams/) · [Test report](testing/TEST_REPORT.md)

Replace the demo template `https://<username>.github.io/<repo-name>/` with the published GitHub Pages URL. The application uses relative asset paths and scopes its service worker to the repository directory, so it can be hosted under a GitHub Pages project path.

## Quick start

### Run locally on a desktop

1. Clone the repository and start a static HTTP server from its root. GitHub access is required for a private checkout. The server needs no package installation or build step.

   ```sh
   git clone https://github.com/jitendra1282/Clean_Notes.git
   cd Clean_Notes
   python3 -m http.server 8000 --bind 127.0.0.1
   ```

2. Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) and wait for the sample library. Loopback HTTP qualifies as a secure context for local service-worker development. Use the same host and port each time to open the same browser library. [Service Worker API](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)
3. In Chromium DevTools, open **Application → Service Workers** and wait for the worker to activate and control the page. Under **Cache Storage**, look for the cache whose name ends in `:v11` and confirm that it contains `index.html`, the local JavaScript modules, the stylesheet, the manifest, and the icons. Reload once if the first page opened before the worker claimed it.
4. Draw a stroke and wait for **Saved locally**. Set DevTools to **Offline**, reload with the service worker active, and verify that the stroke survives. Make a second edit before returning online to exercise local writes as well as cached loading. Press **Ctrl+C** in the server terminal when finished.

### Install and verify offline use on iPad

1. Publish the repository root through GitHub Pages and open the resulting HTTPS URL in iPadOS Safari. Tap **Share → Add to Home Screen**, enable **Open as Web App** if shown, and tap **Add**. [Apple's iPad web app installation guide](https://support.apple.com/en-ca/guide/ipad/ipad8f1f7a29/ipados)
2. Launch Clean Notes from the Home Screen while online. Let the library open and the service worker populate its cache. After deploying a release, reopen the installed app if an existing window still displays the older shell.
3. Open a sample note, write a short line, and let it save. Switch on **Airplane Mode** and confirm Wi-Fi is off. Relaunch from the Home Screen, read the existing line, add another, and reopen the note to verify offline loading and persistence.
4. Use **Pencil only** for Pencil handwriting and single-finger scrolling. Use **Export all notes (.json)** periodically and save the file outside the app's site storage. WebKit can refuse writes or evict site data under its storage policies. [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

#### Sync subject folders to Files with Shortcuts

Safari keeps Clean Notes in a web sandbox. The app can hand a ZIP to the iPadOS Share Sheet, and Shortcuts can write the extracted files to a folder you authorize. Opening a ZIP directly in Files creates an extraction folder, which can produce a numbered duplicate such as `Jitendra's Clean Notes 2` on a later export. A reusable **Sync Clean Notes** shortcut uses the subject paths inside the ZIP to update the same files under **On My iPad → Jitendra's Clean Notes**. After you choose the shortcut in the Share Sheet and grant any requested access, it can extract and replace files in the background without a separate trip to Files. [Apple's guide to opening ZIPs in Files](https://support.apple.com/en-gb/102532) · [Apple's guide to Shortcuts permissions](https://support.apple.com/en-gb/guide/shortcuts/apd961a4fc65/ios)

##### One-time setup

1. **Create the destination and the shortcut.** In **Files → Browse → On My iPad**, create **Jitendra's Clean Notes** if you haven't already. Open Apple's built-in **Shortcuts** app, tap **+**, and name the new shortcut **Sync Clean Notes**.
2. **Make it available in the Share Sheet.** Open the shortcut's details using the **ⓘ** button, enable **Show in Share Sheet**, and set the accepted input type to **Files**. The ZIP arrives as **Shortcut Input**. [Apple's guide to launching a shortcut from another app](https://support.apple.com/en-lamr/guide/shortcuts/apd163eb9f95/10.0/ios/27)
3. **Extract the ZIP.** Add **Extract Archive** and set its input to **Shortcut Input**. Use this shortcut with ZIPs from **Install All** or **Install Folder**.
4. **Loop over the extracted files.** Add **Repeat with Each** and pass it the **Files** output from **Extract Archive**. The actions inside the loop will run once per file. If your iPad returns an extraction folder, use **Get Contents of Folder** with **Recursive** enabled before the loop. Pass individual files to **Save File** so that overwrites happen at the file level. [Apple's guide to Repeat actions](https://support.apple.com/en-ie/guide/shortcuts/apdc11deb2c1/ios)
5. **Keep the subject subfolder.** Inside the loop, add **Split Text**. Select **Repeat Item** as the input, tap its variable, and choose **File Path**. Set the separator to **Custom** and enter `/Archive/`. Add **Get Item from List** after it, use the split text as its input, and choose **Last Item**. When the temporary extraction path ends in `/Archive/DBMS/Lecture1.pdf`, the result is `DBMS/Lecture1.pdf`. The subpath should start at the subject name and include the filename and extension.
6. **Save and overwrite each file.** Below **Get Item from List**, still inside the loop, add **Save File**. Set the file being saved to **Repeat Item**. Turn **Ask Where to Save** off, choose **On My iPad → Jitendra's Clean Notes**, and expand the action with **>**. Set **Subpath** to **Item from List**, then turn **Overwrite If File Exists** on. Keep **End Repeat** below **Save File** and tap **Done**. A matching file is replaced in place, and files outside the export stay as they are.

On the first run, test with a small subject export and confirm that the PDF and `.cleannotes` backup land in the expected subject folder. If **File Path** uses a different temporary root or contains `/Archive/` within a subject path, inspect the value with **Quick Look** and use the full temporary extraction prefix, including its trailing slash, as the separator. Check that the resulting **Subpath** is relative, such as `DBMS/Lecture1.pdf`, before enabling overwrite for a full-library run.

##### Daily use

- **Sync all subjects.** In the Clean Notes sidebar, tap **Install All**, then choose **Sync Clean Notes** in the iPadOS Share Sheet. The shortcut updates the exported subject folders, including `Unfiled/` when present, under **On My iPad → Jitendra's Clean Notes**.
- **Sync one subject.** Open that subject's **⋯** menu, tap **Install Folder**, and choose **Sync Clean Notes**. The ZIP contains only that subject, so its files update in place and the other subjects stay as they are.
- **Save or update one note.** Tap **Save File** in the top bar and choose **Save to Files**. Open `On My iPad → Jitendra's Clean Notes → <Subject>` and tap **Save** to store the PDF and editable backup. Tap **Replace** if Files asks how to handle an existing file.

## Project overview and technology choices

The writing surface is a continuous vertical stack of pages. Every page uses **800 × 1132 logical coordinates** regardless of viewport width, backing-store pixel density, or document zoom. The standard view supports 50%–300% zoom relative to fit width. Full-Screen Paper Mode sets its minimum at 100%, removes the page gutters, and moves the existing controls into a collapsible sliding rail. The same scroll viewport remains in use when switching modes, so paper geometry and selection logic stay with the same page objects.

The ink engine captures the pointer on contact, collects the initial point immediately, and consumes coalesced movement samples when the browser exposes them. The high-frequency design can consume a 240 Hz sample stream if the browser delivers one. The application sets neither the hardware sampling rate nor the display refresh rate, and this repository carries no on-device 240 Hz measurement. Midpoint quadratic curves with round joins smooth the sampled trajectory, while pressure influences nib width. The stroke eraser sweeps along the gesture and removes whole intersecting strokes. Circle to erase closes the drawn polygon and removes strokes with a traced point inside that region. In **Pencil only** mode, finger input can still navigate or select items, and secondary touch contacts are blocked while a non-touch drawing interaction is active. [PointerEvent sample coalescing](https://developer.mozilla.org/en-US/docs/Web/API/PointerEvent/getCoalescedEvents)

Text and images have editable page-space rectangles. Drag and resize offsets are derived by converting screen coordinates back to paper coordinates before taking their difference, which keeps interaction consistent across zoom levels. Text wraps within its box and has three supported font sizes. Images render below the ink so a learner can mark up a diagram while retaining the original attachment. Ink strokes and attachments remain independent editable records, and exporting a flattened PDF or PNG leaves those records intact.

| Decision | Compared with | Engineering rationale |
| --- | --- | --- |
| Vanilla JavaScript modules and browser APIs | A frontend framework and compiled bundle | The editor manages pointer capture, canvas transforms, and stateful browser APIs directly. The small module graph is served as written, and a static host can deploy the same resources used during local development. |
| Committed ink and active ink canvases per mounted page | Repainting the entire sheet for every movement or representing each stroke as an individual DOM element | Pointer handling collects samples, and animation frames rasterize new curves into the preview. Finished ink stays drawable while a new stroke is active. Nearby page mounting limits how many page-sized backing stores the viewport holds. |
| IndexedDB for notebook records and a service worker for the shell | Server-backed storage or periodic refresh of a native development-signed IPA | IndexedDB keeps editable records in the current browser origin and supports local multi-store transactions. The service worker controls static resource availability separately. Safari Home Screen installation follows the site deployment lifecycle. Apple Personal Team test provisioning, by comparison, expires after seven days. [Apple developer account overview](https://developer.apple.com/help/account/basics/about-your-developer-account) |
| A store-only JavaScript ZIP writer | A compression dependency or multiple unrelated browser downloads | A standard archive preserves folder paths and pairs the rendered and editable exports. PDFs and PNGs already contain encoded imagery. The writer processes CRC-32 incrementally, emits ZIP headers locally, and leaves compression out of the export path. |

### Files workflows

**Install All** creates `Jitendra's Clean Notes.zip` with subject directories and an `Unfiled/` directory when applicable. Each note yields a `.pdf` and a `.cleannotes` file. **Install Folder** in a subject's options exports only that subject under its own directory. **Save File** prepares the active note's two files for the share sheet. Browser file-share support determines whether the app uses native sharing or a ZIP download. The receiving app and the user choose where to save or extract the bundle. The dedicated **Export** menu also offers PDF sharing, print, PNG output, and full-library JSON backup.

## System architecture

```mermaid
flowchart LR
    Input["Apple Pencil, touch and mouse"] --> UI["Client UI and note state<br/>index.html + app.js"]
    Input --> Canvas["PaperCanvas<br/>committed and active ink"]
    UI --> Canvas
    Canvas --> History["Page history and split-stroke groups<br/>app.js"]
    History --> Library["Debounced Library queue<br/>db.js"]
    Library --> IDB[("IndexedDB<br/>folders, notes, pages, meta")]
    UI --> Export["PDF and ZIP export<br/>app.js + pdf.js + zip.js"]
    Library --> Export
    Export --> Files["Native share or browser download"]
    Worker["Service worker"] --> Cache[("Versioned shell cache")]
    Cache --> UI
```

[Open the SVG diagram directory](docs/diagrams/). The [architecture guide](docs/ARCHITECTURE.md) explains each boundary and includes the source-level module and sequence diagrams.

![System architecture showing editing, persistence, offline shell, and export paths](docs/diagrams/system-architecture.svg)

### Input pipeline

`PaperCanvas.down()` records the first sample and starts an interaction. `samples()` reads coalesced events or falls back to the event itself. Timestamps help avoid replaying points that were already observed through `pointerrawupdate`. The pen path converts client positions into a continuous paper-space coordinate before splitting them into page-local parts. At a boundary, the two parts share an interpolated x coordinate and pressure, with local y positions at the bottom of one page and the top of the next.

### Dual-layer rendering pipeline

`schedule()` requests an animation frame. `paintPen()` draws newly stable curve segments on the active canvas. A committed layer holds existing strokes, and editable attachment elements sit beneath it. Finishing a gesture transfers its page-local parts into model and history records, updates committed ink, and clears the previews. At page edges, one stroke group coordinates Undo and Redo across the affected pages.

![Module and record relationships used by the editor](docs/diagrams/class-diagram.svg)

### Debounced storage pipeline

`Library.beginInk()` cancels the idle timer, and changes are staged by store and record ID. A pending ink batch becomes eligible for writing after 1,000 ms without a new ink interaction. The queue retains newer edits that arrive during an older transaction. When the document becomes hidden, the app finishes its active edits and calls `flushNow()`. The service worker manages cached code independently from notebook data.

![Stroke capture, frame rendering, boundary splitting, Undo, and saving sequence](docs/diagrams/sequence-stroke-pipeline.svg)

### Folder packaging pipeline

`installArchive()` resolves the selected scope and uses current local records, including queued edits. `createNotePDF()` renders each page with its template, attachments, and ink. A versioned JSON document carries editable records and history. `zipFiles()` adds the files under normalized subject and note paths, then writes the central directory and end record. The final handoff uses the Web Share API when the file payload is supported. Preparing a large archive can outlast the original tap, in which case **Share files** supplies a fresh user action. [Web Share activation requirements](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share)

## Iterative engineering log · v1 to v11

The tagged releases and retained source establish which architectural changes reached the repository. The device symptoms below describe the project’s reported development issues. The [test report](testing/TEST_REPORT.md) separates current regression evidence from physical iPad retests.

| Version | Issue and engineering response |
| --- | --- |
| [v1](https://github.com/jitendra1282/Clean_Notes/tree/v1) | The initial notebook centered on a single-page editing surface. It established local storage, stroke-based editing, templates, and backup as the baseline for the later continuous notebook. |
| [v2](https://github.com/jitendra1282/Clean_Notes/tree/v2) | Lecture notes required more space than a single editable sheet. The app introduced continuous pages, image underlays, editable text, and PDF sharing. Pages became distinct storage records while the note supplied their order. |
| [v3](https://github.com/jitendra1282/Clean_Notes/tree/v3) | Page lifecycle needed a clear distinction between browsing and adding material. The app added page deletion, zoom controls, and rotation handling. Current page creation follows explicit commands, new content on the final page, or an active pen stroke that overflows it. Passive scroll changes the active page. |
| [v4](https://github.com/jitendra1282/Clean_Notes/tree/v4) | A fixed text placement became limiting once users annotated busy pages. Inline editing and move and resize handles gave text boxes their own layouts in paper coordinates, so zoom and visual scale could change without rewriting content positions. |
| [v5](https://github.com/jitendra1282/Clean_Notes/tree/v5) | Images needed independent selection without intercepting ordinary ink. Corner tags exposed image controls, and movement, resizing, and undoable removal became explicit object operations. Text and image editing could now share page history with ink. |
| v6–v7 | Full-Screen Paper Mode introduced the edge-to-edge view and sliding rail. Project notes report Safari selection callouts during palm rest and layout problems on fullscreen resize. Capture-phase selection handling preserves native selection in editable fields, while full-screen and regular views share the scrollable page stack. |
| v8 | Ink near the last-page edge could clip when the layout changed. The boundary-splitting implementation maps movement to continuous paper coordinates, interpolates the crossing, and stores linked parts on the adjacent pages. A compound history entry keeps the gesture atomic for Undo and Redo. |
| v9 | This is the cache suffix in the retained pre-performance source. The project reported missing letter starts, uneven cursive, and save-status stutter. That source already included preview drawing and sample handling, while its storage queue attempted a flush whenever edits were saved. These observations motivated further separation of sample capture, frame rendering, and persistence. |
| v10 | Commit `58e2171` records the handwriting performance work in this checkout's history. It isolates the active pen render path, tightens capture and coalesced/raw sample handling, batches ink saves after a 1,000 ms idle window, and flushes pending edits when the document becomes hidden. |
| v11 | Structured backups address the problem of a browser download workflow that treats each file independently. The current workspace adds store-only subject archives, paired PDF and editable backups, and a native Files handoff with a download fallback. A user can import the editable file back into Clean Notes or pass the archive to a compatible Files or Shortcuts workflow. |

The main engineering progression was from adding document features to defining sharper boundaries between them. Page splitting needed a stable coordinate space, responsive handwriting needed a frame-based rendering path independent of save scheduling, and portable backups needed an archive format independent of Safari's choice of destination.

## Verification

Run the dependency-free core suite from the repository root with Node.js 22 or newer.

```sh
node testing/verify_core_logic.js
```

The suite exercises production functions for cross-page interpolation, page-view reindexing, save scheduling, and ZIP structure using controlled fixtures. The [test report](testing/TEST_REPORT.md) records browser observations, archive checks, and the device-specific acceptance work that remains.
