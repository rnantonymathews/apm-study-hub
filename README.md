# APM Study Hub

Mobile-first, desktop-responsive **bright-mode PWA** for **ACCA Advanced Performance Management (APM) 2026–27** with a floating glassmorphic bottom dock (**Read**, **Write**, **Think**) and a source-grounded **AI** assistant.

## Features

- **Read**: All 16 Study Text chapter PDFs (`00_Source_Materials/ilovepdf_split-range`) displayed as clickable chapter blocks and rendered inline via local PDF.js, with page memory and quick toggle to `Babi` chapter mind-map notes.
- **Write**: Randomized 10-question Q&A sessions across Multiple Choice, Multiple Select, Fill in the Blank, Definitions, and 1–2 Paragraph Scenarios, validated via built-in concept rubrics or optional Gemini / OpenAI API keys.
- **Think**:
  - **Flashcards**: 77 definition cards with chapter filters, shuffle, and mastery tracking.
  - **Formulas**: Master Formula Sheet (`ACCA_APM_Master_Formula_Sheet.xlsx`) formulas + Chapter 13 variance quick sheet.
  - **Discussions**: 16 scenario-based management accountant case studies (e.g., Minimax Regret, ROI vs RI vs EVA, Mendelow & EMA, Beyond Budgeting, VFM 3Es).
  - **Explanations**: Deep breakdowns for every formula (what it measures, how to memorize, analysis, directional effects, and exam traps).
- **Source-Restricted AI**: Bottom-right AI chat grounded strictly in the authorized Study Text, Babi Notes, Master Formula Sheet, and Exam Kit.

## Running Locally

```bash
npm start
```

Or double-click `start-apm-hub.bat` on Windows to start the server at `http://localhost:4173`.
