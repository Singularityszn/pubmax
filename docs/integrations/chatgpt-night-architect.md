# PUBMAXX for Codex, Claude and ChatGPT

The public OpenAI package uses `https://pubmaxxing.com/api/mcp/openai`. Its three read-only tools compare refreshments, check one menu and show building history. It has no map widget or route planner.

Claude and the local Codex marketplace use `https://pubmaxxing.com/api/mcp` and the full `pubmaxx-night-architect` tool set. Neither server requires a PUBMAXX account.

## Claude and local Codex

Use these details only for the full connector. The OpenAI directory uses the metadata in `integrations/openai-plugin/plugin.json`.

| Field | Value |
| --- | --- |
| Name | PUBMAXX |
| Publisher | PubMaxx |
| Website | https://pubmaxxing.com |
| Support | hello@pubmaxxing.com |
| Icon | `public/brand/icon-512.png` |
| Documentation | https://pubmaxxing.com/connect |
| Privacy | https://pubmaxxing.com/privacy#ai-assistants |
| Allowed link URI | https://pubmaxxing.com |
| Categories | Lifestyle, food and drink, travel |
| One line | Compare UK drink prices. |

**Description**

Compare coffee, tea, soft drinks, alcohol-free options, pints and more at UK pubs. Check the serving, see a pub’s menu or plan a walk. Coverage varies by place.

**Privacy**

The assistant sends the request text and tool arguments it selects. These can include a location. PUBMAXX returns public records and calculations. It saves no account, chat or plan through this connector. We use a hashed caller address for rate limits. See the privacy notice for technical logs.

**Try these prompts**

- What’s the cheapest drink in London?
- Where can I get a flat white in Haringey?
- Which soft drinks cost under £3 in London?
- Where is the cheapest Guinness near London Bridge?
- Plan a £40 crawl in Camden with three stops.
- Where can I get a pint under £5 in York?
- Which pubs in Manchester have alcohol-free drinks?
- Find The Salisbury in Haringey. What do a single espresso, English breakfast tea and half a pint of lemonade cost?

## Tools

| Task | Tools |
| --- | --- |
| Compare drinks | `find_cheap_pints`, `find_cheap_drinks` |
| Check a branch by name and place | `pub_prices`, `pub_details` |
| Browse or cost a crawl | `plan_crawl`, `crawl_cost`, `crawl_routes` |
| Compare prices and find stations | `pint_index`, `drink_index`, `nearby_stations` |
| Research public pub pages | `search`, `fetch` |
| View pub cards and routes | `pubmaxx_search_venues`, `pubmaxx_venue_details`, `pubmaxx_plan_evening`, `pubmaxx_replace_stop` |

Use `plan_crawl` for a UK budget walk. A budget covers one listed pint at each stop per person. The calculator takes rounds per stop and prices in pence. A total excludes travel, admission and food. Pub history links to the pub page. The widget plots relative positions. Open the map for streets.

## Install the local Codex plugin

1. Run `npm run build:codex-plugin -- "$HOME/.local/share/pubmaxx-codex"` from the repository root.
2. Run `codex plugin marketplace add "$HOME/.local/share/pubmaxx-codex"`.
3. Run `codex plugin add pubmaxx@pubmaxxing-local`.
4. Start a new Codex session and ask PUBMAXX for the cheapest drink in London.
5. Check that Codex calls `find_cheap_drinks` and returns prices for more than one drink type.

The local marketplace intentionally stays at version 1.0.3 with all 16 tools. Its files live in `integrations/local-codex/`. The separate directory ZIP uses version 1.0.4. Codex CLI 0.179 skips the server if the MCP manifest includes OpenAI’s publisher extension. Only the local build omits that extension.

## Connect Claude

1. Open **Customise** and **Connectors** in Claude or Claude Desktop.
2. Select **Add**, **Custom**, then **Web**.
3. Enter PUBMAXX and the server URL above.
4. Select **No sign in** and add the connector.

For Claude Code, run `claude mcp add --transport http pubmaxx https://pubmaxxing.com/api/mcp`.

Submit the remote MCP App through the [Claude directory portal](https://claude.com/docs/connectors/building/submission). Supply three to five PNGs of the widget, each at least 1000 pixels wide. Enter each prompt separately. Use only the allowed link URI above.

## Connect ChatGPT

1. Open **Plugins** in ChatGPT.
2. Select the plus button and **Add custom MCP server**.
3. Enter PUBMAXX, the description from `integrations/openai-plugin/plugin.json` and `https://pubmaxxing.com/api/mcp/openai`.
4. Choose no authentication and review the permissions.
5. Select **Create as a plugin** and install it.
6. Select PUBMAXX in a new chat. Test the review cases in the public manifest.

## Prepare the ChatGPT submission

1. Run `npm run build:chatgpt-plugin` with Node and `zip` available. The manifests and skill live in `integrations/openai-plugin/`. The build copies `public/brand/icon-512.png`.
2. Inspect `plugin.json` in `artifacts/pubmaxx.zip`. Check that `name` is `pubmaxx-refreshments`, `displayName` is `PUBMAXX` and the version is `1.0.4`.
3. After an authorised release, verify that `https://pubmaxxing.com/api/mcp/openai` responds to `tools/list`.
4. Leave the unpublished `pubmaxx` listing at version 1.0.3. OpenAI locks its MCP URL to the full connector.
5. In **Plugins**, select **Upload new or existing plugin**. Choose the same verified developer and upload the ZIP. Confirm that OpenAI creates a separate draft for `pubmaxx-refreshments`.
6. If OpenAI requests domain verification, set `OPENAI_APPS_CHALLENGE_TOKEN` in the approved deployment environment. Keep it out of Git. After an authorised release, verify the plain text at `https://pubmaxxing.com/.well-known/openai-apps-challenge`.
7. Scan the server. Confirm that only `compare_refreshments`, `venue_refreshments` and `venue_history` appear.
8. Test the five positive cases and three refusals in a new chat. Check that the previous widget, planner and full menu links never appear.
9. Record the installed plugin on desktop and mobile. Replace the old screenshots and walkthrough before submitting for review.

Follow the [connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt) and [ZIP submission instructions](https://developers.openai.com/plugins/deploy/submission). Directory acceptance and ranking are separate from installation.

## Local checks for both servers

1. Install root dependencies with `npm ci`.
2. Run `npx vitest run __tests__/chatgptMcp.test.ts __tests__/chatgptMcpHttp.test.ts __tests__/chatgptMcpData.test.ts __tests__/chatgptGeneration.test.ts __tests__/chatgptWidget.test.ts`.
3. Run `npm run verify:no-mistakes:changed` for the repository checks.
4. For the full connector widget only, build and serve a private production server with the commands below.
5. Run the browser proof in another terminal.

For a keyless local check, use the same build directory and keyless flag for both commands.
The keyless flag permits loopback requests to the production build without enabling them on Vercel.

```sh
PUBMAX_E2E_KEYLESS=1 NEXT_DIST_DIR=.next-night-architect npm run build
PUBMAX_E2E_KEYLESS=1 NEXT_DIST_DIR=.next-night-architect npm run start -- --hostname 127.0.0.1 --port 38761
```

The browser proofs also accept `PUBMAX_BROWSER_CHANNEL=chrome` when the installed Chrome browser is needed. This does not download or replace the shared Playwright cache.

```sh
PUBMAX_MCP_BASE_URL=http://127.0.0.1:38761 PUBMAX_BROWSER_CHANNEL=chrome npm run proof:night
```

`PUBMAX_BROWSER_CHANNEL=chrome npm run proof:night-widget` needs no server. It runs the widget against a controlled host whose CSP allows no remote origin.

The widget is one readable page, `scripts/chatgpt-map/widget.html`. App directory review must be able to read every line of it. Do not inline a minified SDK or load a script, font or tile from another origin.

The browser proof uses the real HTTP tools and real public data. Its iframe host is controlled locally. It does not prove authenticated ChatGPT compatibility or public hosting.
Record source checks, protocol checks, real-data checks, browser behavior and the production build separately.
