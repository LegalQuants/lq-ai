# Wave 2 interface redesign: user acceptance testing

**Status:** Wave 2 UAT concluded with documented exceptions on 25 December 2026.
All 19 P0 cases passed. W046 passed its independent retest.

- **What was tested:** the Stage 2 interface redesign of the
  [interface redesign mini-PRD](../../contribute/mini-prds/interface-redesign/README.md), built as the
  Stage 2 stack (#850 to #870), with the list filters (#871) and knowledge-base usage (#872). The
  fixes the testing asked for are in #903, which sits on top of #870.
- **Builds:**
  - The first full run used #870 at `7691b4f64`, #871 at `88b6cf531` and #872 at `f00e76439`.
  - The retests used #903 at `086059b2b` and then `66b92eeda`.
  - W046 failed at `ea23f958a` and passed at `89e76174c` after fix `f4087308c`.
- **Dates:** the run records are dated 24 and 25 December 2026, Singapore time.
- **Cases:** 160 cases: 19 P0, 123 P1 and 18 P2. Each has its setup, action and expected result
  in [cases.csv](cases.csv).

## Result

| Result | Cases |
| --- | ---: |
| Pass | 149 |
| Fail | 3 |
| Deferred | 7 |
| Out of scope | 1 |
| Blocked | 0 |

**All 19 P0 cases pass.** 149 of the 152 cases in scope pass. W010, the P0 case for a saved
skill's receipts, passed end to end with live inference: a real browser and API on #903 at
`66b92eeda`, with a local Ollama model. The follow-up turn recorded both skills, and the receipts
and chips survived a reload ([screenshot](images/w010-live-receipts.png)).

## Three remaining failures

| Case | Priority | What fails | Where it stands |
| --- | --- | --- | --- |
| W109 | P1 | The chat-title announcement at narrow widths is inconsistent | Accessibility follow-up, not blocking. Keyboard and focus pass. On VoiceOver, the chat was named on one of five arrivals in a 320 px frame, and on both desktop arrivals. Still needs a top-level 320 px window, a physical keyboard and a screen reader. |
| W088 | P1 | No way to run a single Tabular cell | Outside this work: #907 |
| W092 | P1 | No way to retry only the failed Tabular cells | Outside this work: #907 |

### W046 passed after the final fix

The earlier run at `ea23f958a` showed the title [hidden while pending](images/w046-pending-title-withheld.png)
but [visible again after a 500](images/w046-after-500-title-shown.png). These screenshots document
the original failure.

Sol retested the real web build at `89e76174c` in Chrome with controlled responses. The checks
covered the sidebar, heading, browser tab, thread and live region. All six scenarios passed.

- A successful response restored the chat only after access was confirmed.
- A 404 removed the chat. Returning Home did not reveal the title or messages.
- A 500, password-change 403, MFA 403 and connection reset kept cached content hidden.
  Retry restored it only after a successful response.

## Deferred and out of scope

| Cases | Decision |
| --- | --- |
| W103, W104 | Word add-in cases, deferred to #880 before they were run |
| W123 to W127 | Sidebar cases, deferred to the sidebar work in #877 |
| W142 | Document preview, out of scope. Filenames are plain text, and the menu offers Detach. |

## Passes with a qualification

The independent review kept these as passes, but its evidence covers less than the whole journey.
Each carries a follow-up check in [cases.csv](cases.csv) (`review_note`):

- **W098**, a finished export offered again after a reload. A real export job retrieved through
  the restored link is unverified.
- **W156**, the current page spoken. VoiceOver named each destination, and gave the "current page"
  cue when a link was focused again. Current-page speech on first arrival is not claimed.
- **W010** was qualified in the same way until its live-inference run above.

## How it was tested

- **Who ran it:** AI test agents running the real web build in a browser (Chrome on macOS, through
  Playwright). The `source` column in [cases.csv](cases.csv) names each run ("Luna run", "Round 2",
  "Sol · #903" and so on).
- **API responses:** where timing or errors had to be controlled (a delayed response, a 404, a
  500), the agents supplied synthetic responses. Separate PostgreSQL integration tests covered
  #871 and #872.
- **Data:** every document, matter and account is synthetic. No production data was used.
- **Independent review:** a separate agent read the expected and recorded result of all 160 cases
  and checked that each case's evidence exists. The `review` column holds its assessment:

  | Assessment | Cases |
  | --- | ---: |
  | Supported | 109 |
  | Supported within scope | 29 |
  | Recorded decision | 11 |
  | Fix awaiting retest | 5 |
  | Partial evidence | 3 |
  | Unresolved | 3 |

  It reviewed the evidence at `66b92eeda`. The final checks on #903 after that passed W046, W072, W076,
  W099 and W114, which the review had marked "Fix awaiting retest". The `result` column has those
  later results.
- **Screen readers:**
  - Orca 48.1 with Chromium on Linux covered nine checks. The records hold the text Orca sent for
    speech, and no one listened to the audio.
  - VoiceOver on macOS covered W109 and W156, with listening notes taken from system audio and
    automated keystrokes.
- **Phone:** the iPhone simulator, with no physical phone. It covered W152's MFA setup, retries and
  password change against a local API.
- **Live inference:** W010 used a local Ollama model, and no cloud provider was called.
- **Recorded decisions:** W002, W016 and W078 were accepted on review of their evidence.

### Limits

- No person ran the full suite by hand. The keyboard and screen-reader results come from automated
  keystrokes, Orca's recorded speech text and VoiceOver listening notes.
- W152 and W157 have simulator or emulated coverage only.
- W118 passed its migration check on a renumbered local copy of #870 (0081 to a single 0082 head).
  That migration is not in #903's tree, so check the chain on the combined release before relying
  on it.

## Other findings

These came out of the testing but are not failures of a case:

- **W059:** passes its criterion, and records a real difference between what the browser and the
  API count as "Past day".
- **W129:** access is correctly denied, but the Trust page still makes requests it does not need.

## Where the full evidence is

This folder holds the summary, the case table and three screenshots. The full evidence is kept by
the maintainers outside the repository, at about 111 MB, as a zip of the evidence viewer:

- every case's history page;
- 1,025 screenshots;
- the browser scripts and request logs;
- the review's findings;
- the workbook.

Ask a maintainer for it.
