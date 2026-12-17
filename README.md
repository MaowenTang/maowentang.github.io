# Maowen Tang — Technical Notes

A lightweight, content-first personal site hosted on GitHub Pages. Articles and
the About Me biography can be authored in Notion and converted to static HTML
during the GitHub Actions build.

## Local preview

```bash
python3 scripts/build.py
python3 -m http.server 8000 --directory dist
```

Open `http://localhost:8000`.

## Pages and profile

The homepage opens Documents inside a Finder-inspired window. The sidebar
avatar opens About Me (`/#about`); Documents opens the blog (`/#archive`).
These are separate visible panes, with browser Back/Forward support. The
avatar uses a 336px WebP copy of the local LinkedIn portrait. The published
Notion entry with slug `experience` appears only in About Me. Its previous URL
redirects to `/#experience`, and it is excluded from blog tags, search and RSS.
The display name and LinkedIn/GitHub links
are configured in `site.json`. Biography paragraphs are synced from the Notion
page configured as `notion_about_page_id`; `content/about.html` is the local
fallback when previewing without Notion credentials. The existing
`/about/` and `/archive/` addresses remain available and point search engines to
the homepage. Published article addresses and RSS links stay unchanged.

Archive supports tag and year filters plus keyword search across titles,
summaries, and tags. The sidebar uses the ordered categories in `site.json`:
Notes, Projects and Life. Set one or more matching tags in Notion. Articles
without a matching category, including legacy Essay and Writing entries, appear
under Notes. Empty categories stay visible. The build never writes to Notion.
Search, year and tag choices are stored in the Documents URL so filtered
lists can be shared. Without JavaScript, the list and tag links remain available.

## Presentation and motion

The site uses a white Finder-style content area, a light gray sidebar and a
compact mobile header. Documents opens directly as a chronological list.
`assets/finder.css` contains the window, sidebar and profile pane.
`assets/workspace.css` styles the toolbar, list, grid and automatic dark mode.
Internal pages transition in place; their original
URLs, metadata, and standard HTML links remain available. Browser history
preserves reading positions, and reduced-motion preferences disable animations.
On desktop the window frame stays together while its content pane scrolls;
mobile uses page scrolling. History and heading links follow the active scroll
container so returning to an article restores the reading position.
All styling and motion use local CSS and JavaScript, without added libraries.
Typography prefers the native Apple system font (SF Pro) on macOS/iOS, with
locally hosted Inter on other platforms. Inter's license is included in
`assets/fonts/Inter-LICENSE.txt`; no Apple font files are bundled.
Article content continues to come from the existing Notion publishing workflow.
Exact wording corrections approved on the website are listed by article slug
in `content/post-edits.json` and applied after syncing Notion. The Experience
correction preserves the approved role wording without replacing future edits
to the rest of that article.

Documents uses a chronological list with Finder-style colored tags in the
sidebar, search and year selection. On mobile, tags appear in the filter menu.
Sidebar tags open Documents and select that category, including from About or
an article. Browser Back restores the filters and reading position. Without
JavaScript the complete chronological archive stays available. Local preview
snapshots belong in the ignored `work/` directory, outside the published build.

## Notion publishing

Create a Notion data source with these properties:

| Property | Type | Required |
| --- | --- | --- |
| `Title` | Title | Yes |
| `Status` | Status or Select (`Published`) | Yes |
| `Slug` | Rich text | No |
| `Summary` | Rich text | No |
| `Published At` | Date | No |
| `Tags` | Multi-select | No |
| `Featured` | Checkbox | No |

Then add these repository secrets in **Settings → Secrets and variables →
Actions**:

- `NOTION_API_KEY`: the Notion integration token
- `NOTION_DATA_SOURCE_ID`: the data source ID

Share the parent Notion database with the integration. Trigger **Actions →
Build and deploy → Run workflow**, or wait for the scheduled sync, configured
every six hours at minute 17 (UTC). GitHub may delay scheduled runs. Changes
appear after that workflow successfully builds and deploys.

### Editing About Me

Open the dedicated **About Me** record in the same shared Notion database and
edit its page body. Paragraphs, links, and supported formatting use the same
converter as articles. Its database `Status` is ignored: the biography syncs
even while Draft, and that record is excluded from articles, Archive, and RSS
even if set to Published. The website heading, name, and profile
links remain configured separately in `site.json`.

Current editor: [About Me in Notion](https://www.notion.so/3ec86f31679a80dcbce6c8479891d6a5).

`notion_about_page_id` in `site.json` identifies this record by its page ID,
with or without hyphens. It is not a secret and requires no additional token;
the existing integration must have access to the record. A configured page
that is inaccessible, archived, in the trash, or has no readable body text
fails the sync and prevents deployment of that run. The script finishes all
Notion reads before replacing generated articles or the biography.

Without Notion credentials, local preview keeps the saved biography and local
article content. If `notion_about_page_id` is absent or empty, only articles
sync and the saved biography remains unchanged. Successful logs distinguish
`Synced About Me from Notion.` from the missing-credentials fallback message.

For a live sync check without publication, run **Build and deploy** with
`validate_only` enabled. This still reads Notion, builds the site, runs tests,
and uploads the preview artifact. Deployment is restricted to `main` runs with
that option disabled. Validation runs use a separate concurrency group from
production deployments.

The integration is read-only: it reads the configured biography and published
articles and never modifies Notion.

## Maintenance

This site is actively maintained. The build-and-deploy workflow was verified on November 29, 2026.

