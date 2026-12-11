# Clean Notes software requirements specification

| Specification item | Baseline |
| --- | --- |
| Product | Clean Notes, standalone offline handwriting PWA |
| Implementation reviewed | Workspace shell v11, IndexedDB schema v1, backup format v3 |
| Verification references | [Test report](../testing/TEST_REPORT.md) and [core regression suite](../testing/verify_core_logic.js) |

## 1. Introduction

### 1.1 Purpose

This specification defines the behavior a learner should observe when organizing, creating, editing, and exporting notes in Clean Notes. It establishes acceptance conditions for the editor, local persistence, and offline browser shell. Functional requirements describe the product contract. Performance and device-compatibility targets have separate verification conditions so that a passing logic test cannot be mistaken for a measured hardware result.

### 1.2 Scope and users

The primary user is a university student, particularly an engineering student keeping handwritten derivations, diagrams, and worked examples on an iPad during lectures or revision. The student should be able to start a notebook, continue across pages, annotate a reference image, and revisit the material without network access after installation. A desktop user may open the same application with a mouse and keyboard to inspect notes, test layouts, or restore an exported library.

The application owns the editing surface, browser-local notebook records, and the generation of portable files. iPadOS and the browser own site storage permissions, the share sheet, and the destination of saved files. Cloud synchronization, collaboration, handwriting recognition, and a managed file-system mirror are outside this specification.

## 2. Overall description

### 2.1 Product perspective

Clean Notes consists of static HTML, CSS, and JavaScript modules. Its web manifest requests standalone presentation. A service worker stores the shell for offline startup, and the document reads and writes editable notebook records in IndexedDB on the current origin. The file export path consumes these local records and produces artifacts the user can store or share independently.

### 2.2 Operating environment

The target environment is current iPadOS Safari or the installed WebKit Home Screen web app with Apple Pencil and touch input. Current desktop Chromium provides an additional test environment for mouse input, keyboard controls, and simulated offline operation. Production hosting needs HTTPS. The localhost development workflow also supports service workers over loopback HTTP. Actual coalesced sample delivery, availability of file sharing, and storage policy depend on the browser and device. [Service worker availability](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API) · [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

### 2.3 Constraints

The runtime requires no CDNs, external application services, or build-time dependency installation for use. Page records, attachment data, history, and the installed shell consume browser quota on the current origin. Users choose any Files destination through the browser or system share interface. An editable export is a recovery and transfer mechanism for browser-local data. An application-shell cache update is independent of the IndexedDB schema and must preserve stored notes.

## 3. Functional requirements

### FR-01 · Organize subjects and notes

A user shall be able to create, rename, and delete subjects; create, rename, duplicate, move, and delete notes; and search note titles in the active scope. Each note shall retain an ordered list of page identifiers. A note without a subject shall appear as **Unfiled**, and deleting a subject shall move its notes to that state while preserving their page data.

**Acceptance.** Create a subject and a note, search for the note, and delete the subject. The same note shall remain accessible under **All notes** and display **Unfiled**. A renamed note shall be discoverable by its new title. See [TC-01](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix).

### FR-02 · Capture and edit handwriting

The editor shall accept a valid pen interaction at contact, collect the initial sample, and process coalesced points when available. In Pencil only mode, finger input shall support navigation with finger-only inking suppressed. Strokes shall preserve color, nib width, and pressure samples. The editor shall smooth visible curves and retain single-point marks. The stroke eraser shall remove a whole stroke when the swept gesture intersects it, and Circle to erase shall remove a whole stroke when a traced stroke point lies inside the drawn polygon. Undo and Redo shall cover supported ink edits.

**Acceptance.** Draw a fast multi-sample curve and a tap, verify both persist as editable strokes, remove a stroke with each eraser, and restore it with Undo. Verify finger navigation and pen inking on the target device. See [TC-02](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix).

### FR-03 · Manage continuous pages

The editor shall display pages vertically in note order, update the active page during navigation, and provide explicit add and delete actions. A completed pen stroke or an inserted attachment on the final page shall append a blank page where the implemented completion rules allow it. An active pen stroke may also append a page when it crosses the current end. Confirmed deletion shall remove the targeted page, update visible numbering and history references, and leave at least one page.

**Acceptance.** Scroll to the end without adding a page, append one explicitly, then delete an interior page. Confirm that the remaining pages keep their order and the page picker shows contiguous numbers. See [TC-04](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix).

### FR-04 · Preserve continuity across page boundaries

During a continuous pen gesture, the editor shall normalize the sample trajectory into a document-wide paper coordinate space. On crossing a page boundary, it shall interpolate the crossing x coordinate and pressure and write corresponding endpoints into the page-local point arrays. All pieces produced by the gesture shall be associated with one stroke group. Undo and Redo from an affected page shall step the group across its surviving pages.

**Acceptance.** Draw through a page break and check that the saved pieces share the same interpolated x and pressure. Their paired local y values shall be 1132 and 0 for a downward crossing. A single Undo shall remove both parts and Redo shall restore them. See [TC-03](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix).

### FR-05 · Edit text boxes in paper coordinates

A user shall be able to insert text, select a box, edit its contents inline, choose a font size, and move or resize the box. Position and dimensions shall be stored in logical page coordinates. The editor shall reflow text when width changes, constrain resizing to the available page dimensions, and offer Undo for supported item edits. Native text selection shall remain available inside the input used for editing.

**Acceptance.** Insert a box, move and resize it at a non-default zoom, and check that its geometry scales when zoom changes. Edit the text inline and confirm that it remains editable after reopening. See [TC-05](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix) and [TC-12](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix).

### FR-06 · Place and annotate images

A user shall be able to attach a browser-decodable image from a file or supported clipboard input. The editor shall store the resulting image payload locally with its page-space location and dimensions, render it underneath ink, and expose a selection tag for movement, resizing, and removal. The resize interaction shall preserve the image aspect ratio, and removal shall be recoverable through the available undo path.

**Acceptance.** Attach an image, draw over it, and confirm that the ink and image remain separate records. Remove the image, undo the removal, and verify that its payload and layout appear in an editable backup. See [TC-05](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix) and [TC-09](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix).

### FR-07 · Switch presentation modes

The editor shall provide a regular workspace and an edge-to-edge Full-Screen Paper Mode. Entering full-screen shall hide the main workspace controls and move the drawing toolbar into a collapsible sliding rail. Navigation, ink capture, and page-boundary logic shall remain available within the same viewport. Exiting the mode shall restore the workspace controls and preserve the current page content.

**Acceptance.** Enter the mode, fold and reopen the toolbar, draw across a seam, and exit. The page contents shall remain usable in the regular view. See [TC-06](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix).

### FR-08 · Stage, debounce, and commit edits

The editor shall stage notebook mutations locally and coalesce pending updates by store and record ID. Ink shall postpone a pending timed flush when a new interaction starts. The queue shall become eligible to flush 1,000 ms after ink ends, and the hidden-document event shall finish pending editor interactions and request an immediate flush. A failed write shall surface an error state and leave pending changes available for a retry or backup.

**Acceptance.** Write successive strokes within the idle interval and observe the pending state. Verify that the write starts after inactivity and that a hidden-document transition requests an earlier commit. Open the same library again and confirm that committed edits survive. See [TC-07](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix) and [TC-08](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix).

### FR-09 · Export hierarchical bundles and individual notes

**Install All** shall produce `Jitendra's Clean Notes.zip` with one entry directory per subject and an `Unfiled/` directory when needed. **Install Folder** shall limit its archive to the chosen subject. Both ZIP scopes shall pair a rendered PDF with a versioned `.cleannotes` file for each note. **Save File** shall offer those two files for the current note. Archive paths shall be safe for extraction and have distinct names within each directory. Unsupported file-sharing environments shall receive a direct download. A prepared export shall remain available through the share dialog when another tap is required.

**Acceptance.** Inspect the archive paths using a ZIP reader, confirm that each PDF has its editable counterpart, and verify that a subject-scoped bundle contains no unrelated notes. Check both the supported share payload and the download fallback. See [TC-09](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix) through [TC-11](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix).

### FR-10 · Restore editable backups

The library shall accept supported Clean Notes JSON backup documents in `.json` and `.cleannotes` files. It shall validate the envelope, record types, page identities, and required references before presenting an import confirmation. A confirmed import shall add copies with remapped subject, note, and page identifiers. Imported ink, text, images, and stored history shall remain editable.

**Acceptance.** Export an annotated note, import the editable file, and verify that both the original and the copied note are available. Submit malformed JSON and a backup referring to a missing page and confirm the library rejects them. See [TC-11](../testing/TEST_REPORT.md#3-functional-and-edge-case-matrix).

## 4. Non-functional requirements

| ID | Requirement and rationale | Verification |
| --- | --- | --- |
| NFR-01 | The active ink frame-work target is **under 16 ms** for a representative lecture note on supported iPad hardware. The editor shall separate sample intake, frame rendering, and deferred persistence. Sampling rate, frame budget, and end-to-end Pencil latency are distinct measurements. | Record a device performance trace with short taps and rapid curves over populated pages. Measure active-frame work separately from hardware-to-display delay and report the device, browser, workload, and distribution of frame times. The desktop suite verifies frame isolation and sample handling. The device budget is awaiting measurement. |
| NFR-02 | **100% of the defined core offline acceptance workflow** shall complete after one successful cache installation. The workflow includes opening the app, reading and editing a saved note, reopening it, and generating a portable export. The prerequisite is intact local storage and an active worker. | Verify cache population online, then execute the full workflow with networking disabled. The desktop test uses offline emulation. Home Screen launch in Airplane Mode is the iPad acceptance procedure. |
| NFR-03 | Committed notebook edits shall survive browser restarts within the same origin and profile while browser data remains available. Shell updates shall preserve the notebook. The user shall be able to capture a portable backup independently of the site's retention policy. | Commit a sample, close and reopen the same browser profile, then compare its page order, items, and history with the exported snapshot. Exercise the hidden-document flush and the worker upgrade separately. |
| NFR-04 | The workspace shall refit on portrait and landscape changes while preserving logical coordinates and page proportions. Standard zoom shall range from 50% to 300%, with a fit-width minimum of 100% in Full-Screen Paper Mode. | Compare an unchanged page and item before and after orientation and zoom changes. Confirm that the paper retains its aspect ratio and the stored position is independent of screen size. |
| NFR-05 | The application shall run from a static local or HTTPS host with zero third-party runtime dependencies. The shell, study fixtures, PDF writer, and ZIP implementation shall be available within the deployment directory. | Serve the checkout as static files, verify the worker caches its declared shell, and exercise an offline export. The Node verification suite shall run without package installation. |

## 5. Acceptance and evidence

The [test report](../testing/TEST_REPORT.md) maps the requirements to executable checks, browser regression observations, and physical-device acceptance procedures. A passing desktop browser check establishes the behavior exercised in that environment. The target hardware latency, native WebKit menu behavior, and actual iPadOS Files handoff require their own recorded runs.
