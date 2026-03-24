# Matter Insight Engine V3 — developer-ready static project

A clean, multi-file frontend project for deploying directly to GitHub + Render **without any build step**.

## What this is

This repo is intentionally structured like a normal handoff project:

- `index.html` = thin document shell only
- `src/main.js` = app bootstrap + UI logic
- `src/styles/main.css` = all styling extracted out of HTML
- `src/lib/*` = analysis, export, Groq client, PDF reader
- `src/store/*` = persistent client-side state
- `src/types/*` = JSDoc type contracts

## Deploy to Render

### Option 1 — Blueprint
1. Push the folder to GitHub.
2. In Render, choose **New → Blueprint**.
3. Point it at the repo.
4. Render will read `render.yaml` and publish the site.

### Option 2 — Static Site manually
1. Push the folder to GitHub.
2. In Render, create a **Static Site**.
3. Leave **Build Command** blank.
4. Set **Publish Directory** to `.`

## Important note

This is a **zero-build static deployment**. That is deliberate.

In this environment I could not run `npm install` or generate a real Vite/React bundle because outbound package downloads were blocked. So instead of pretending otherwise, this handoff is packaged as a clean deployable frontend repo that works immediately on Render with no build pipeline.

## Runtime requirements

- Browser access to CDNs for D3, jsPDF, and PDF.js
- A Groq API key for live AI analysis

## Suggested next upgrade path

If your developer wants to take it to a fully bundled React/Vite codebase later, this repo is already split into sensible modules and is much easier to port than a single-file HTML prototype.


## V3 additions

- Evidence workbench with issue heatmap and source navigator
- Local retrieval layer for matching excerpts and lightweight citations
- Searchable document queue with review and slot filters
- JSON export for developer handoff / debugging
- Chat augmented with top matching source excerpts while preserving the Groq API workflow
