# Manual Device QA

This document defines the required physical-device smoke gate and the evidence that a release pull
request must retain for Conspectus-Mobile. It does not define how a release branch, tag, deployment,
or rollback is performed.

## Release Gate

Run this checklist against the exact deployed HTTPS release candidate referenced by the release
pull request. Every required scenario must pass on both required physical devices before release.
Emulators and additional browsers are useful supplemental coverage, but they do not satisfy either
required matrix row.

Use these result values consistently:

- `PASS`: every step and expected result was observed on the recorded candidate.
- `FAIL`: at least one expected result was not observed.
- `BLOCKED`: the scenario could not be completed because a prerequisite or external dependency was
  unavailable.
- `NOT RUN`: the scenario was not attempted on that device.

Only `PASS` satisfies the gate. A `FAIL`, `BLOCKED`, or `NOT RUN` result blocks release. Link every
failure to a bug, retain supporting evidence, fix the defect, and rerun the affected scenario on the
affected device. Record both the original result and the rerun in the release pull request.

## Candidate Record

Record these values before testing:

| Field                | Required value                                     |
| -------------------- | -------------------------------------------------- |
| Release pull request | PR URL or number                                   |
| Candidate URL        | Exact deployed HTTPS URL                           |
| Candidate commit     | Full Git commit SHA                                |
| App identity         | Version and UTC build time shown in the app footer |
| Deployment identity  | Workflow run or deployment URL, when available     |
| Test window          | Start and end timestamps with time zone            |
| Tester               | Name or GitHub handle                              |

If the footer identity does not match the intended candidate, stop and mark all scenarios `BLOCKED`
until the correct artifact is deployed.

## Required Device Matrix

Use the latest generally available iOS patch and latest stable Safari available on the execution
date. Use a currently supported Android release and the latest stable Chrome available on the
execution date. Record exact versions so the result remains reproducible after browsers and
operating systems update.

| Platform ID | Required physical device                                 | Modes that must be tested           | Record before execution                                    |
| ----------- | -------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------- |
| `IOS`       | iPhone with current generally available iOS              | Safari and installed standalone PWA | Make/model, iOS version, Safari version, update status     |
| `ANDROID`   | Android phone with a currently supported Android release | Chrome and installed standalone PWA | Make/model, Android version, Chrome version, update status |

Recommended supplemental coverage: iPad Safari and a recent Samsung Internet release. Record this
separately; supplemental results do not replace `IOS` or `ANDROID`.

## Preconditions and Safety

- Use a dedicated QA Microsoft personal account and a disposable copy of a representative
  Conspectus `.db` file in that account's OneDrive. Never use a personal financial database.
- Close Conspectus Desktop and do not open it during the test window.
- Record the fixture's known starting accounts, balances, current-month transfers, and eTag or
  OneDrive version. Restore the fixture to that baseline before changing platforms.
- Confirm the candidate URL is an exact redirect URI registered for the test app. Preview sign-in
  requires the optional preview redirect described in
  [`docs/auth/Entra-App-Registration.md`](auth/Entra-App-Registration.md).
- Start with both devices online and capable of switching network connectivity independently.
- Prepare a recoverable expired-session state for scenario `QA-07` while leaving the app's local
  binding intact. Record how the Microsoft session was invalidated; do not change this procedure
  between platforms.
- Capture screenshots or a short screen recording for failures and for the key success states named
  below. Do not expose tokens, credentials, or real financial data.

## Required Scenarios

Run `QA-01` through `QA-11` in order on each required platform, in both browser and installed PWA
modes. Record mode-specific results; a platform result is PASS only when both modes pass.
Restore the fixture baseline and clear the app's site data before each platform/mode pass.

### QA-01 Install and standalone relaunch

1. Open the candidate URL in the platform browser.
2. Add the app to the home screen using the platform's standard install flow.
3. Launch the installed app from its home-screen icon, close it, and launch it again.

Expected results:

- The install name is Conspectus and the moneybag icon is centered without clipping or a placeholder.
  iOS keeps the icon of an existing installation, so remove and add the app again after an icon change.
  Android Chrome applies manifest changes (icon, shortcuts, share target) in the background, see
  [Updating an installed app](../README.md#updating-an-installed-app).
- The installed app opens the candidate route in standalone mode without browser chrome, a blank
  screen, or an out-of-scope redirect.
- The second launch completes and shows the same app version/build identity as the tested candidate.

Evidence: home-screen icon plus the standalone app footer.

### QA-02 Sign in, bind, and initial read

1. In the standalone app, sign in with the QA Microsoft personal account.
2. Select the prepared `.db` file in the OneDrive browser.
3. Wait for the initial sync to finish, then open Accounts and Transfers.

Expected results:

- Sign-in returns to the app without a redirect loop and shows the expected QA account.
- The file browser allows the prepared database to be selected once and reports clear loading and
  completion states without duplicate actions.
- Accounts shows the known visible non-primary accounts and balances.
- Transfers defaults to the device's current month and shows the known current-month transfers.
- No stale financial data appears before the online freshness check succeeds.

Evidence: signed-in Settings identity, bound-file identity, Accounts, and Transfers.

### QA-03 Month navigation and mobile layout

1. On Transfers, use the visible previous and next buttons and confirm the original month is
   restored.
2. Swipe to the previous and next month and confirm the original month is restored again.
3. Open Add Transfer, focus every input, scroll the sheet, and close it without saving.
4. Rotate once between portrait and landscape, then return to portrait.

Expected results:

- Buttons and swipes each move exactly one month in the expected direction.
- Month labels and transfer rows update without unintended horizontal page scrolling.
- Primary controls remain reachable, are not clipped by a notch/home indicator/keyboard, and do not
  overlap the deployment footer or bottom navigation.
- Focusing inputs does not trigger iOS page zoom, and rotation does not lose the selected month.

Evidence: one screenshot of Transfers and one of the keyboard-open Add Transfer sheet.

For the AP2 smartphone-dialog acceptance, also record these checks separately in Safari and the
installed iOS PWA, in portrait and landscape:

- Compare the footer's version/build time with the candidate, then open Add immediately after a
  cold load and again after options have loaded. The sheet touches the viewport bottom; its header
  receives initial focus and the form starts at the top without opening the keyboard automatically.
- Dismiss through the header, bottom action, backdrop, and a deliberate downward grip drag of at
  least 80 CSS pixels. Small or predominantly horizontal grip movements and form scrolling must
  leave it open. Reopen after entering a draft and confirm the values remain.
- During a disposable QA upload, try the header, backdrop, and grip. None may dismiss the sheet
  while the commit is busy. Confirm recovery actions remain reachable after a failed upload.
- Focus date, amount, text fields and native selects with the keyboard open. Repeat with larger
  iOS text and long account/category/model names; record the visible viewport, dialog bounds and
  any horizontal overflow. Include Settings/OpenRouter fields and notch/home-indicator clearance.
- Open and cancel the camera/picker without a selection; confirm the unchanged form remains usable.
  Expand the receipt disclosure and confirm its processing/risk information remains reachable.
- Scroll long Settings/Transfers pages to the footer and back. Navigation and content viewport
  height must remain stable. Block external font endpoints and confirm the system font remains
  readable without a font-driven layout change.

Retain measurements and screenshots/recordings with exact device, OS, browser, mode, text-size and
candidate identity. Desktop WebKit emulation is supplemental evidence only. Missing physical iOS
evidence leaves audit finding U4 open even when the implementation's automated checks pass.

### QA-04 Successful transfer write and persistence

1. Record the source and destination balances and current transfer count.
2. Create one valid, uniquely named transfer between the prepared accounts.
3. Tap Save once and wait until upload completes.
4. Refresh or fully close and relaunch the app, then return to Accounts and Transfers.

Expected results:

- Save cannot be submitted twice while pending, and visible upload progress precedes success.
- Success is shown only after the OneDrive upload completes.
- Exactly one transfer appears with the entered date, name, amount, accounts, and categories.
- The source and destination balances change by exactly the transfer amount in opposite directions.
- The transfer and updated balances remain after a fresh online sync on relaunch.

Evidence: pending/progress state when practical, saved transfer, and updated balances.

### QA-05 Network loss during upload and retry

1. Restore the fixture baseline, run Force refresh to load its current OneDrive version, and open a
   new valid transfer with a unique name.
2. Tap Save and disable network connectivity as soon as upload progress becomes visible. If the
   upload finishes before connectivity is disabled, restore the fixture and repeat until the
   interruption occurs during the upload.
3. Observe the failed state, then close and reopen the Add Transfer sheet.
4. Restore connectivity and use the offered retry action once.
5. Relaunch online and inspect the transfer and balances.

Expected results:

- Interrupted upload never reports success and presents an actionable, retryable error.
- The entered draft remains available without retyping after the sheet is reopened.
- Retry progress is visible and the retry action cannot be submitted twice while pending.
- After retry, exactly one transfer and one pair of balance updates exist; the local write is not
  applied a second time.

Evidence: failed state with retained draft plus the successful single-write result.

### QA-06 Offline startup and write protection

1. After a successful online sync, fully close the installed app.
2. Disable network connectivity and relaunch it.
3. Visit Accounts, Transfers, Add Transfer, and Settings.
4. Restore connectivity and trigger the available recovery or force-refresh action.

Expected results:

- Startup fails closed with a persistent, actionable offline/sync error.
- Cached Accounts and Transfers financial rows are not rendered while freshness is unverified.
- Transfer saving is unavailable and the UI clearly explains the online requirement.
- Settings remains reachable for recovery.
- Reconnection and refresh restore current data without requiring site-data deletion.

Evidence: offline error, unavailable financial data/write action, and recovered online state.

### QA-07 Expired-session recovery and route preservation

1. While online, navigate to Transfers.
2. Fully close the app and invalidate the prepared QA Microsoft session using the recorded method,
   without clearing the app's site data or file binding.
3. Relaunch the standalone app and follow the re-authentication action once.
4. Complete Microsoft sign-in and wait for sync.

Expected results:

- The app reports that sign-in is required without exposing cached financial data as current.
- A single user action starts one re-authentication flow; repeated redirects or stacked prompts do
  not occur.
- Successful sign-in returns to the Transfers route. The month follows the normal startup behavior.
- A fresh sync completes and current transfer data becomes available.

Evidence: sign-in-required state and restored Transfers route after re-authentication.

### QA-08 Settings force refresh, reset, and rebind

1. In Settings, record the bound file and last-sync time, then run Force refresh once.
2. Confirm local reset, relaunch if prompted, and inspect Accounts, Transfers, and Settings while
   the existing Microsoft session remains signed in.
3. Bind the prepared fixture database again and wait for the first sync.

Expected results:

- Force refresh has visible progress, prevents duplicate submission, preserves the binding, and
  advances the last-sync time only after success.
- Confirmed reset removes the binding and cached snapshot while preserving the Microsoft session;
  old financial data is not displayed afterward.
- The app remains usable for rebind, and the rebound database performs a fresh online sync with the
  expected accounts and transfers.

Evidence: force-refresh completion, post-reset signed-in but unbound state, and rebound file/current
data.

### QA-09 Receipt capture, cancellation and lifecycle

1. Configure a user-owned QA OpenRouter key and two currently eligible models. Record model IDs
   and the shipped prompt/rule versions, never the key. Use the independently reviewed synthetic
   corpus from [`tests/fixtures/receipts`](../tests/fixtures/receipts/README.md) and anonymized camera
   photographs with separately checked expected dates, merchant names, groups and cent totals.
2. On Android, open the single photo button's source menu; dismiss it by tapping outside, reopen it
   and choose Take photo. Verify that Android opens the native camera, preferring the rear camera,
   in both the browser and installed PWA. Cancel without taking a photo, then take a portrait and
   an EXIF-rotated photo. Separately use Select image or PDF, cancel, reopen and select an image.
   On iOS, verify that the photo button still opens the native Safari camera/photo choices directly,
   without an app source menu, and repeat capture, selection and cancellation there.
   Try actual HEIC input, a long narrow receipt, unreadable print and a
   large 12/48 MP photo.
3. During extraction and again during derivation, switch to another app, lock/unlock the phone,
   and return. Repeat with a photo returned while the unchanged foreground freshness check runs.
4. Repeat while changing the account/bound file or resetting; never reuse the old analysis on a
   new target. Open the keyboard and rotate during source selection and receipt review.
5. After analysis, verify the shared date/purchase location and all grouped rows. Edit a name,
   category and partial amount, add/remove a row and inspect the entered versus detected total.
   Confirm that no booking occurs before Save, including after source-account selection.

Expected results:

- Camera cancellation leaves the original view usable. Supported images preserve orientation;
  unsupported formats, size limits and decode failures produce understandable errors before saving.
- An unchanged online check preserves the capture/analysis. A real session replacement cancels it
  and clears transient image/results. No receipt image is persisted by the application.
- The keyboard, safe areas and rotation leave source selection and progress reachable. Record
  normalization dimensions, process termination/memory pressure, outcome and elapsed time.
- Compare actual extraction/grouping with independent gold. A plausible total alone is insufficient;
  record every unsafe acceptance, false rejection and provider failure separately. Feed complete
  model-pair recordings to the corpus evaluator described in its README.

Evidence: device/mode and candidate identity, model/prompt/rule versions, per-image expected/actual
results and redacted screenshots. Synthetic gold replay is supplemental, not provider qualification.

### QA-10 Receipt errors, uncertain upload and correction

1. Exercise an unavailable model, provider rate limit and network loss during each analysis stage.
2. Review a supported receipt, select a source account and explicitly press Save; verify that the sheet
   closes and the transfer list shows the created transfers.
   Interrupt upload; separately exercise a changed remote eTag and an acknowledged upload with
   local cache reconciliation failure using disposable test infrastructure where available.
3. Close/reopen and recover using only the offered action. Reload online and count transfers and
   balances. Photograph the same receipt again only deliberately, observing the duplicate warning.
4. Exercise a partial model error: readable metadata and groups must remain editable. Lose/recover
   connectivity while editing and confirm the draft survives without an automatic save.
5. For a correction needed after saving, open the database in Conspectus Desktop after closing
   Mobile, correct the created transfer, close Desktop and refresh Mobile.

Expected results:

- Analysis failures never automatically rerun model calls or book anything. Typed partial results
  remain reviewable; saving requires explicit corrected input and Save. A fresh capture is
  deliberate; transient data is cleared on cancellation or context replacement.
- Retry sends the original bytes/eTag without another SQL commit. Conflicts require authoritative
  refresh and explicit save-again. Unknown remote outcomes are identified as uncertain; inspect the
  refreshed database before taking a new photo or saving again. Confirmed remote success followed
  by cache failure offers reconciliation without another PUT.
- Each successful batch appears exactly once with correct account balances. The summary and
  duplicate warning explain the supported correction path; a repeated photo is not silently deduped.
- Desktop correction is visible after online refresh and causes no concurrent database use.

Evidence: failure/recovery messages, request counts when available, final database counts and
balances, corrected transfer. Mark unavailable fault injection BLOCKED rather than claiming a pass.

### QA-11 Service-worker update with an active draft or pending upload

1. Keep a manual draft or receipt operation open while a new candidate worker becomes available.
2. Observe the update prompt; do not activate it while the operation is pending. Finish or recover
   the operation, inspect persisted data, then activate the update deliberately.
3. Relaunch online and repeat offline startup/recovery from QA-06 in both modes.

Expected results:

- No unsolicited reload loses a draft or pending context. The worker activates only through the
  existing explicit update action. Record transient draft loss on deliberate reload as such.
- Offline launch serves the app shell and fails closed for financial reads/writes; reconnecting
  restores current data. No internal browser error, blank page or silent duplicate write occurs.
- The new footer identity matches the explicitly activated candidate. Record both worker versions.

Evidence: prompt with active operation, post-update identity and offline/online recovery recording.

### QA-12 Quick entry, shortcuts and receipt sources

1. Create two templates in Settings. Long-press `New` in the navigation: only the quick-entry menu may
   open, without a native link preview, text selection or navigation on release. Repeat with the
   small menu button and apply a template.
2. Choose Scan receipt with the database loaded. The camera must open directly on iOS and Android.
   Cancel it and use the remaining focused camera button. Verify the preselected last-used account.
3. Android PWA: long-press the app icon. Start the receipt scan, dictation and the template slot from
   a cold start and while the app is open. Expect one tap on the focused camera button after a cold start.
4. Android PWA: share a PNG, a JPG and a PDF from Gallery, Files, Mail and an e-receipt app, with the
   app closed and open. Repeat after the Microsoft session has expired.
5. iOS and Android: copy a screenshot and use From clipboard. On iOS, both confirm and dismiss the
   system Paste prompt. Try a copied PDF and record whether the browser exposes it.
6. Select a one-page, a multi-page, a password-protected and a scanned PDF through the picker.
7. iOS: follow the README steps for a receipt shortcut and repeat with a `#/add?templateIndex=0` URL. Record
   whether it opens Safari or the installed app, and whether `webapp://` instead of `https://` opens the
   installed app and keeps the parameters.

Expected results: every entry leads to the matching form without saving anything, failures name the
next step, and a shared file is offered once only.

Evidence: device, OS and browser versions, source app per share and redacted screenshots.

### QA-13 Dictated transfer

1. Select a speech model in Settings. Open Dictate transfer from the `New` menu, from the microphone in
   New Transfer and, on Android, from the app icon. Grant the microphone permission. Recording must
   start without another tap.
2. Dictate an expense with a pause of several seconds, a self-correction, an account and an abbreviated
   category. Tap to stop, check the filled form and save it with one tap.
3. Dictate without an account. The source stays empty and offers the last-used account.
4. Close the sheet, switch the app and lock the screen while recording. The system's microphone
   indicator must disappear each time.
5. Deny the microphone permission, record silence, and lose the network after stopping. Each failure
   names the next step; typing the sentence still fills the form.

Expected results: the form matches the sentence, nothing is saved without Save, and recognized text
survives a failed fill step.

Evidence: device, OS and browser versions, speech and transfer model, and redacted screenshots.

### QA-14 Settings backup and reinstallation

Scenarios that expect an unbound app must decline the restore offer or start without the backup file.

1. Start with a OneDrive that has no `/Apps` folder. Select the database, save a template and an OpenRouter
   key, and change the startup tab. Settings shows a recent backup and OneDrive contains
   `/Apps/Conspectus Mobile/settings.json`.
2. Remove the installed app, open `www.jon2050.de/conspectus` in the browser, confirm that it moves to
   `jon2050.de/conspectus/`, install the app again and sign in. Accept the restore offer. The database opens
   without selecting a file, and template, startup tab and OpenRouter settings are back.
3. Sign in with the same account on the other platform and restore there. Add one template on each device.
   After both backups the file contains both templates.
4. Change a different setting on both devices at the same moment, for example by tapping Back up now on
   both. Neither change is lost, and neither device shows an error. In a browser, the network log shows
   412 for the slower upload, followed by a new read and a successful upload.
5. Delete the OpenRouter key on one device. The next backup removes it from the file. Restore on the other
   device: the key is gone there too and does not return to the file.

Evidence: device, OS and browser versions, and screenshots without the key.

## Release Pull Request Evidence

Copy the following block into the release pull request body or a dedicated release pull request
comment. Attach evidence to that pull request or link durable evidence from it. Local notes or an
unlinked issue do not satisfy the gate.

```markdown
## Manual Device QA

### Candidate

- Candidate URL:
- Commit SHA:
- App version / UTC build time:
- Deployment or workflow run:
- Test window and time zone:
- Tester:

### Devices

| Platform | Make/model | OS version | Browser version | Installed mode tested | Update status |
| -------- | ---------- | ---------- | --------------- | --------------------- | ------------- |
| IOS      |            |            |                 | Yes / No              |               |
| ANDROID  |            |            |                 | Yes / No              |               |

### Results

| Scenario                                              | IOS Safari | IOS PWA | Android Chrome | Android PWA | Evidence / defect links |
| ----------------------------------------------------- | ---------- | ------- | -------------- | ----------- | ----------------------- |
| QA-01 Install and standalone relaunch                 | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-02 Sign in, bind, and initial read                 | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-03 Month navigation and mobile layout              | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-04 Successful transfer write and persistence       | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-05 Network loss during upload and retry            | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-06 Offline startup and write protection            | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-07 Expired-session recovery and route preservation | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-08 Settings force refresh, reset, and rebind       | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-09 Receipt capture, cancellation and lifecycle     | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-10 Receipt errors, uncertain upload and correction | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-11 Service-worker update with active work          | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-12 Quick entry, shortcuts and receipt sources      | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-13 Dictated transfer                               | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |
| QA-14 Settings backup and reinstallation              | NOT RUN    | NOT RUN | NOT RUN        | NOT RUN     |                         |

### Reruns

| Date/time | Platform / mode | Scenario | Candidate commit | Previous result | New result | Evidence / defect |
| --------- | --------------- | -------- | ---------------- | --------------- | ---------- | ----------------- |
|           |                 |          |                  |                 |            |                   |

### Final Gate

- [ ] Every QA-01 through QA-11 result is PASS on IOS and ANDROID in both required modes.
- [ ] Every failure is linked to a defect and its affected scenario has a passing rerun.
- [ ] Evidence is attached to or durably linked from this release pull request.
- Final status: BLOCKED / PASS
```
