# Local ChatGPT public map

This MCP app shows public London venues and their bundled listed pint prices. It has no account or friend-location tool. Adding a friend in PUBMAXX does not expose GPS to this app.

The server uses the official MCP SDK and MCP Apps UI resource protocol. It reuses PUBMAXX's venue grouping, retired-price rule and publisher resolver. The widget is one readable HTML page. It talks to its host with a short, unminified MCP Apps postMessage bridge written in the page. It loads no remote code, fonts or tiles, and makes no network requests, so its resource declares no CSP origins. App directory review must be able to read every line of the page. Do not inline a minified SDK or load a script from another origin. It follows the host's light or dark theme, and falls back to the OS preference. It uses PUBMAXX paper, ink and coral colours. An SVG sketch shows the relative positions of the listed pubs. The `Pub data © OpenStreetMap contributors (ODbL)` credit remains visible.

Run from this folder after installing the root app dependencies:

```sh
npm ci
npm test
npm start
```

The local endpoint is `http://127.0.0.1:8787/mcp`. Set `PUBMAX_MCP_PORT` to choose another port. `/widget` previews the UI, which waits for a host-delivered tool result. The [tool contract](../../docs/plans/public-venue-chatgpt-map.md#contract) owns accepted borough names, result bounds and price disclosures.

The server binds to loopback, rejects foreign Host and Origin values, bounds request bodies, and retains no sessions. Local protocol tests exercise initialization, tool calls, UI resources and invalid inputs with the official client. No OpenAI API key is needed.

The root [command reference](../../README.md) describes `test:chatgpt-map` and its inclusion in `verify`. Browser proof remains a separate runtime check.

The [historical evidence record](https://github.com/Singularityszn/pubmax/blob/9ca837207f9bca5e8bba45dc967656d9d1bc7384/docs/proof/chatgpt-public-map-20260929/README.md#current-checks) owns check results and distinguishes the first candidate from later review fixes. ChatGPT developer-mode testing needs approved public hosting, an HTTPS endpoint, a reviewed Host/Origin policy and actual account connection. No tunnel, account connection or distribution submission runs automatically. Native ChatGPT Maps has no embed contract established by the sources checked.

Official references: [MCP app quickstart](https://developers.openai.com/plugins/build/app-quickstart), [UI resources and bridge](https://developers.openai.com/plugins/build/chatgpt-ui).

## Night Architect integration

The [integration guide](../../docs/integrations/chatgpt-night-architect.md) owns the Next.js endpoint contract and pilot instructions. This local loopback server retains its borough-only tool.

`PUBMAX_BROWSER_CHANNEL=chrome npm run proof:night-widget` runs the widget against a controlled host with a CSP that allows no remote origin. It checks the handshake, rendering, links, the replacement message, theme changes, `ping`, teardown and the page size limit. Captures stay in ignored `artifacts/chatgpt-map/`. Unit coverage does not launch a browser.
