# dsh-vibedraw

> Describe it in one sentence — architecture, flow, sequence — and every diagram lands in the Smart Diagrams sidebar panel.

`dsh-vibedraw` is a plugin for [DeepSeek Harness](https://github.com/skillpie/dsh-plugins) with two halves:

- **The bundled `/vibedraw` skill**: the technical-diagram skill, packaged with the plugin — describe what you want and the assistant draws an animated SVG by its rulebook, then validates it with the bundled scripts.
- **The Smart Diagrams panel**: diagrams the assistant finishes are added here automatically; open, zoom, copy the SVG markup, download, or export a PNG at any time.

## What it does

| You say | You get |
| --- | --- |
| "Draw an order-fulfilment flowchart" / `/vibedraw draw an order flowchart` | An SVG flowchart with entrance animations and flowing dashed connectors, right in the sidebar |
| `/vibedraw generate a domain model from schema.sql` | A four-colour domain model (script-generated from your SQL) |
| "Make the architecture diagram dark" | The assistant rewrites the same SVG file; the panel re-reads it, no need to add it again |
| "Send me the SCM architecture diagram" | Download the SVG or export a PNG from the panel |
| "Give me a link to this diagram for a colleague" | A public link: whoever opens it sees only this diagram — no sessions, other diagrams, or files |

Supported types: system architecture, call chain, deployment, data flow, sequence, state, flowchart, swimlane, core principle, domain model and mind map.

## Using it

1. **Draw** — just describe it, or use `/vibedraw`. The assistant plans the layout first, draws, then runs the skill's validator (connectors, overlaps, arrows…) and fixes until it passes.
2. **Added automatically** — once validated, the assistant calls the publish tool and the diagram appears in Smart Diagrams; no button to click. The name comes from the SVG `<title>` and the type is shown as a tag.
3. **View and export** — click a card to open it: zoom (fit / percentage), copy SVG markup, download the SVG, export a PNG (2×, white background, animations frozen at their end state). Mind maps can also be collapsed and expanded per branch with the round button on each branch.
4. **Edit** — say what to change in the chat. The panel re-reads the SVG file every time it opens, so editing the file is enough; change the name or type in Diagram settings, or remove the entry there (the SVG file is kept).

By hand: use **Add diagram** at the top right of the panel and enter the SVG's local path (adding the same file again updates it).

## Public links

- Open **Enable public link** in the diagram's settings, or ask the assistant (`vibedraw_share`). The link looks like `https://dsh.skillpie.cn/<remote code>/<diagram name>/`; whoever opens it sees only this diagram — no sessions, other diagrams or file paths, and no way into the DSH UI.
- A public address needs the Remote plugin ([dsh-remote-relay](https://www.npmjs.com/package/dsh-remote-relay) ≥ 1.4.0); without it there is only a local URL, and existing links become public automatically once it is installed.
- Editing the SVG file needs no new link — viewers just refresh. If the diagram is renamed, use **Sync name** in the settings: the name in the public address changes with it, so links already sent stop working and must be sent again.
- Revoke the link in the same place; it stops working immediately. Removing a diagram revokes its link.
- The address contains the remote code: if Remote's remote GUI is switched on, anyone with the link can open the full GUI from it — turn the remote GUI off when you only mean to share a diagram.

## The panel

- **List**: cards (thumbnail, name, type, updated time) or rows; diagrams whose SVG was moved or deleted are marked "File missing".
- **Diagram view**: the SVG on a white sheet, "Fit" by default; re-read, copy, download, export PNG and settings live in the toolbar.
- **Preset templates**: eleven templates are there from the start, one per type, all named "<type> template" (sequence diagram template, swimlane template…), living in `~/.dsh/dsh-vibedraw/examples/`. Open them, edit the files or share them. If you delete one, **Restore sample diagrams** at the top right of the list brings it back (names you changed are kept). To opt out, set the environment variable `DSH_VIBEDRAW_NO_SAMPLES=1`.
- **Draw one like it**: every card has a copy icon at the bottom right (hover for an explanation). It copies a fill-in-the-blanks `/vibedraw` request — paste it into the chat, replace the parts in 【】, and the assistant draws a new diagram of the same type in the template's style and adds it. Templates reference themselves; your own diagrams reference the template of the same type.

## Assistant tools

| Tool | Purpose |
| --- | --- |
| `vibedraw_publish({ path, kind?, name? })` | Add an SVG; adding the same file again updates it |
| `vibedraw_list()` | The added diagrams |
| `vibedraw_remove({ id })` | Remove from the panel (the file is kept) |
| `vibedraw_share({ id, action? })` | Open / revoke / list public links |

If the assistant's tools failed to register, the panel explains why and what to do.

## Install

In DSH: **Plugins** → **Add plugin** → `dsh-vibedraw`. The skill scripts need only the Python 3 standard library (`python3`).

## Are public links safe?

The link carries a 24-character random token, and it opens exactly one diagram. The diagram is always served as an image: even an SVG containing scripts cannot run them, and the endpoints return no diagram records, file paths or raw errors. Links go out through the Remote plugin's scoped public mount — only that path is reachable, and it does not lead into the DSH UI. The link is the authorization: do not post it publicly, and revoke it when done.

## Data

Diagram records live in `~/.dsh/dsh-vibedraw/drawings.json` — path, name, type and timestamps only. The SVG files stay in your working directory and are re-read every time the panel opens.

## Anonymous usage statistics

Once the plugin is active it sends one anonymous heartbeat per day to SkillPie to measure installs and daily active use. It contains only: a random install ID (16 random bytes stored in `~/.dsh/skillpie-telemetry/state.json`, shared by all SkillPie plugins), the plugin name, plugin version, host version and platform (e.g. `darwin/arm64`) — no host name, user name or paths, and no usage behaviour. Opt out with `SKILLPIE_TELEMETRY=0` or `DO_NOT_TRACK=1`; CI and test environments never report.

## License

MIT
