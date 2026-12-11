# Clean Notes architecture

Clean Notes uses a document-centric browser architecture. The application shell supplies the interface and rendering code. The notebook model holds identifiers, ink samples, editable attachments, and command history. IndexedDB persists that model, while a separate exporter turns a snapshot into portable files. These boundaries allow a page to be redrawn, a cache to be upgraded, and a note to be exported without changing the representation used for editing.

## 1. System architecture

```mermaid
flowchart LR
    Pen["Pencil, touch, mouse"] --> Canvas
    subgraph Client["Browser document"]
        UI["Client UI and note state<br/>index.html, styles.css, app.js"]
        Canvas["PaperCanvas<br/>committed ink + active preview"]
        History["Page Undo/Redo<br/>linked stroke groups"]
        Library["Library pending queue<br/>beginInk, endInk, flush"]
        Export["Export orchestration<br/>createNotePDF + zipFiles"]
        UI -->|"pages, tools, layout"| Canvas
        Canvas -->|"finished gesture or item edit"| History
        History -->|"put and remove changes"| Library
        UI -->|"export command"| Export
        Library -->|"snapshot including pending changes"| Export
    end
    Library --> IDB[("IndexedDB<br/>folders, notes, pages, meta")]
    Export --> Files["OS share sheet or browser download"]
    Host["Same-origin static host"] --> SW["Service worker"]
    SW --> Cache[("Cache Storage<br/>scope-specific v11 shell")]
    Cache --> UI
```

![System architecture showing input, editing, storage, export, and shell cache](diagrams/system-architecture.svg)

The client is a single document driven by native DOM events. `app.js` owns the selected note, ordered pages, user controls, application settings, history changes, and export orchestration. It passes callbacks to `PaperCanvas` for operations such as focusing a page, appending overflow, and applying a finished stroke. The renderer owns viewport mechanics and pointer interactions. It leaves persistence and history mutation to the application callbacks.

| Source file | Responsibility |
| --- | --- |
| [index.html](../index.html) and [styles.css](../styles.css) | The HTML defines the shell, editor viewport, tools, sidebar, export actions, and dialogs. The stylesheet controls stacking, paper transforms, the full-screen rail, responsive breakpoints, and print presentation. |
| [app.js](../app.js) | Application composition, navigation, library and attachment commands, per-page history, cross-page groups, and export or import actions. `start()` installs the worker, opens storage, loads workspace settings, and activates a note. |
| [canvas.js](../canvas.js) | `PaperCanvas` performs hit testing, pointer capture, coalesced input intake, gesture and boundary mapping, zoom and refit, and mounted-page rendering. `renderPageImage()` composes a flattened paper image for export. |
| [attachments.js](../attachments.js) | Paper constants, theme ink color mapping, text measurement and wrapping, image decode and compression, and shared attachment rendering for exports. |
| [db.js](../db.js) and [starter.js](../starter.js) | `Library` manages the asynchronous storage queue, snapshots, and transactions. Backup helpers serialize and validate versioned records. The starter module seeds subjects and hand-drawn sample notes on initial database creation. |
| [pdf.js](../pdf.js) and [zip.js](../zip.js) | `createNotePDF()` assembles PDF 1.4 pages from rendered JPEG images. `zipFiles()` emits store-only ZIP records around blobs, computing CRC-32 in chunks and preserving UTF-8 entry names. |
| [manifest.json](../manifest.json) and [service-worker.js](../service-worker.js) | The manifest defines standalone display and relative scope, identity, and start URL. The worker precaches the local shell and serves matching same-origin resources. |

## 2. Domain records and module contracts

The names **SubjectFolder**, **NoteDocument**, **PageModel**, **StrokeObject**, **TextBoxObject**, and **ImageAttachment** identify conceptual data shapes used in this document. They are plain JavaScript records in the implementation. The exported renderer and storage classes are `PaperCanvas` and `Library`.

```mermaid
classDiagram
    class SubjectFolder {
        <<record>>
        +string id
        +string name
    }
    class NoteDocument {
        <<record>>
        +string id
        +string title
        +string folderId
        +Array pageIds
        +number modified
        +Object strokeGroups
    }
    class PageModel {
        <<record>>
        +string id
        +string template
        +Array strokes
        +Array items
        +Array undo
        +Array redo
        +number strokeOrder
        +Object splitStrokes
    }
    class StrokeObject {
        <<record>>
        +string color
        +number width
        +Array points
        +number order
        +string group
    }
    class TextBoxObject {
        <<record>>
        +string id
        +string text
        +string size
        +string color
        +number x
        +number y
        +number width
        +number height
    }
    class ImageAttachment {
        <<record>>
        +string id
        +string src
        +number x
        +number y
        +number width
        +number height
    }
    class PaperCanvas {
        +showPages(pages, index)
        +addPenPoint(active, event, ending)
        +paintPen(active)
        +removePage(page, activeIndex)
    }
    class Library {
        +read(store, id)
        +snapshot(stores, keys)
        +save(changes)
        +beginInk()
        +endInk()
        +flushNow()
    }
    SubjectFolder "0..1" <-- "0..*" NoteDocument : folderId
    NoteDocument "1" *-- "1..*" PageModel : ordered pageIds
    PageModel "1" *-- "0..*" StrokeObject : strokes
    PageModel "1" *-- "0..*" TextBoxObject : items
    PageModel "1" *-- "0..*" ImageAttachment : items
    PaperCanvas ..> PageModel : mounts and renders
    Library ..> SubjectFolder : folders store
    Library ..> NoteDocument : notes store
    Library ..> PageModel : pages store
```

![Record shapes and their relationships to PaperCanvas and Library](diagrams/class-diagram.svg)

IndexedDB database `clean-notes:<module-directory-path>` opens at schema version **1** and creates `folders`, `notes`, `pages`, and `meta` stores with key path `id`. IDs generated by `newId()` are 32 hexadecimal characters. In the note record, `folderId` can be `null`, `pageIds` supplies order, and `modified` is a timestamp in milliseconds. A note can also carry a template preference and a `strokeGroups` map. The workspace settings record in `meta` uses `id: "workspace"` and stores `template`, `dark`, `pencil`, `folderId`, `noteId`, and `pageIndex`.

A page holds its template, `strokes`, `items`, `undo`, and `redo`. `strokeOrder` and `splitStrokes` are added as needed. Ink points are `[x, y, pressure]` with x in 0–800, y in 0–1132, and pressure in 0–1. Stroke widths are in millimeters and converted to logical pixels at render time. A stroke's `order` guides re-insertion after an edit, and `group` identifies a linked cross-page gesture. Older strokes may lack these optional fields.

Attachments are discriminated by `type`. A `text` item has text, a size key, color, a rectangle, and an optional derived `fontSize`. An `image` item has a `src` data URL and a complete rectangle. The image import path starts at a maximum edge of 1,800 pixels and targets an encoded payload of at most 1 MiB per image. This makes export and reload independent of any original image URL. Undo and Redo are page-local lists of stroke deltas, item deltas, image-layout changes, or `{ target: "stroke-group", id }` references. New page actions clear redo as appropriate, and `pushPageHistory()` caps the undo list at 100 entries.

## 3. Ink, rendering, and boundary splitting

```mermaid
sequenceDiagram
    actor User as Pencil or pointer
    participant Canvas as PaperCanvas
    participant Preview as Active canvas
    participant App as Page model and history
    participant Queue as Library
    participant DB as IndexedDB

    User->>Canvas: pointerdown
    Canvas->>Canvas: Capture pointer and resolve starting point
    Canvas->>Queue: beginInk clears pending timer
    loop Samples and animation frames
        User->>Canvas: pointermove or pointerrawupdate
        Canvas->>Canvas: samples reads coalesced points when available
        alt Sample crosses a page boundary
            Canvas->>Canvas: addPenPoint interpolates x and pressure
            opt Next page is missing
                Canvas->>App: appendOverflowPage
            end
            Canvas->>Canvas: Add paired page-local endpoints
        end
        Canvas->>Preview: requestAnimationFrame paints stable curves
    end
    User->>Canvas: pointerup
    Canvas->>Canvas: Process final sample and finish
    Canvas->>App: editPenStroke receives the parts
    App->>App: Store strokes and link group history
    App->>Queue: save stages page and note updates
    App->>Canvas: Update committed ink
    Canvas->>Preview: Clear rendered preview
    Canvas->>Queue: endInk arms 1000 ms idle timer
    alt Idle timer expires
        Queue->>DB: Write a batch in one transaction
    else Document becomes hidden
        App->>Queue: flushNow after finishing edits
        Queue->>DB: Write pending batch
    else Another stroke begins
        Canvas->>Queue: beginInk cancels the timer
    end
```

![Stroke sequence from pointer capture through frame rendering and deferred persistence](diagrams/sequence-stroke-pipeline.svg)

`down()` captures eligible pointer input and records the first point before any subsequent movement. `samples()` attempts to read coalesced samples and uses the event itself when a coalesced list is unavailable or empty. When raw and move events overlap, the last raw timestamp bounds replay. The design can use high-frequency input such as a 240 Hz stream when delivered. Rendering cadence remains under browser control, and device-specific sampling and end-to-end display latency require measurement.

The view scale is `baseScale × zoom`. `point()` and `penPoint()` use the relevant paper rectangle and scale to map events to logical coordinates. In consecutive pages, the continuous coordinate is `pageIndex × 1132 + localY`. Between two samples at y₀ and y₁, the crossing at boundary `B` occurs at `t = (B − y₀) / (y₁ − y₀)`. `addPenPoint()` uses that fraction for x and pressure, records the same crossing twice in page-local coordinates, and continues on the destination page. Upward crossings perform the same mapping in reverse. A single sparse sample can cross more than one boundary. The final sample processed at `pointerup` follows this same rule before history is written.

`schedule()` keeps at most one requested animation frame outstanding. In `paintPen()`, the current stroke can emit stable quadratic segments up to the most recent known midpoint. The current endpoint is finalized as more information arrives or the stroke ends. The active ink canvas overlays committed ink, which overlays editable attachments and the paper background. Raster dimensions are derived from `window.devicePixelRatio`, and the context transform keeps drawing commands in logical coordinates. The eraser and lasso can use a separate transient tool overlay. The ordinary rendering pass mounts the visible page range with neighboring pages and releases canvases outside that range. Item selection and image tags use the DOM because they need interaction affordances beyond raster ink.

`editPenStroke()` puts a single-page stroke in ordinary history. For a split gesture it issues one group ID, appends page-local strokes with that group, records their page IDs in `strokeGroups`, and stores pieces in each page's `splitStrokes` map. `stepStrokeGroup()` uses those records to apply a single Undo or Redo across the linked pages. `deleteNotePage()` removes the page ID and updates affected group membership. `PaperCanvas.removePage()` updates views, page badges, and scroll anchoring. The split is performed during sample processing so that preview and committed geometry agree as soon as the crossing is visible.

## 4. Local transaction and cache lifecycles

`Library.save()` stages records under a store-and-ID key. `beginInk()` marks the ink interaction active and clears the existing idle timer. `endInk()` schedules a 1,000 ms flush if changes remain. A write batch uses a readwrite transaction over the affected stores and requests strict durability when supported. A completed batch removes only the pending entries it originally captured, so a more recent change to the same key remains queued. `flushNow()` clears the delay and is called when the document becomes hidden after finishing the pending editor interaction.

`Library.read()` consults pending edits, and `snapshot()` merges pending puts and deletes into the retrieved records. Snapshot values for pending puts are cloned so export can consume a stable value during asynchronous page rendering. Status messages distinguish pending, saving, saved, and failure states. The queue leaves failed changes available for a later attempt. Site-data eviction, exhausted quota, or process termination before commit are handled as durability limits in the [requirements](SRS.md). [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

The worker cache is named `clean-notes:<registration.scope>:v11`. At install it fetches the enumerated shell using reload requests. Activation removes old caches with that same scope prefix and claims existing clients. Its fetch handler serves known same-origin shell resources and root or index navigation from cache, with network fallback for cache misses. The shell cache version, database schema version, and backup format version are three independent values.

## 5. Hierarchical export and offline handoff

```mermaid
sequenceDiagram
    actor User
    participant App as app.js export actions
    participant Store as Library or active note records
    participant PDF as pdf.js
    participant ZIP as zip.js
    participant Share as Browser and iPadOS Files

    User->>App: Install All, Install Folder, or Save File
    App->>App: Finish text and ink edits
    App->>Store: Resolve scoped records with pending changes
    loop Each selected note
        App->>PDF: createNotePDF with ordered pages
        PDF-->>App: PDF with template, attachments and ink
        App->>App: Serialize version 3 editable JSON
    end
    opt Install All or Install Folder
        App->>ZIP: Directory and file entries
        ZIP->>ZIP: CRC-32, local headers, central directory, EOCD
        ZIP-->>App: application/zip Blob
    end
    alt Supported file share and active tap
        App->>Share: navigator.share with files and title
    else Share requires a fresh tap
        App-->>User: Files ready to share
        User->>Share: Share files
    else File sharing unavailable
        App-->>User: Download ZIP for the structured export
    end
    Share-->>User: User chooses the Files destination or receiving app
```

`runExport()` finishes pending text and ink before resolving data. The full-library action calls `makeBackup()`, a subject export requests only that subject's pages, and **Save File** clones the in-memory page list. `exportGroups()` creates subject directories and an Unfiled group when there are unassigned notes. Its filename normalization removes problematic path characters, bounds UTF-8 filename length, and suffixes colliding names within a directory. Empty subjects can still be represented as explicit directory entries.

`noteExportFiles()` creates the two artifacts for one note. The PDF writer uses `renderPageImage()` to draw the template on print paper, then text and images, then ink. The result is a PDF 1.4 document with JPEG page images at 1600 × 2264 pixels, A4-sized media boxes, and a cross-reference table. The editable artifact is JSON with `format: "clean-notes"`, `version: 3`, `exportedAt`, `folders`, `notes`, and `pages`. The import parser accepts versions 1, 2, and 3. Importing adds copies and remaps subject, note, and page references, including the page IDs referenced by stroke groups.

`zipFiles()` calculates per-entry CRC-32, writes store-method local headers and a central directory with offsets, then emits an end-of-central-directory record. The implementation uses classic ZIP fields and reports an error when an export would exceed its limits. The browser delivers the finished file to the share sheet or downloads it directly. The same archive can be accepted by a compatible Shortcuts workflow if the user configures one. Export and manual import provide the offline transfer mechanism. [ZIP format reference](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT) · [Web Share API](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share)
