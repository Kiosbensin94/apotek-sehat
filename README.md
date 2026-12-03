# Apotek Sehat — demo pharmacy (open agentic website)

A demo pharmacy site for the Cognizant Open Agentic Web Challenge. All data is
fictional: no real medicines are sold here, and nothing on this page is medical
advice. The assistant answers questions about medicine stock, prices and which
medicines need a prescription. It cannot give medical advice, a diagnosis, a
dosage or a treatment recommendation, or say which medicine a visitor should take.

## Run it locally

From the `agentic-web` repository root (the spec repo the skill lives in):

```shell
node skills/agentify-website/scripts/serve_site.mjs <path-to-this-folder> --host 127.0.0.1 --port 8081 --open-as localhost
```

Then open http://localhost:8081/. The clinic that calls this site must run on a
different host name for local checks (see the clinic README).

`python3 -m http.server` also serves one site, but sends no CORS header, so other
sites cannot call it.

## Try the assistant with your own key

Expand **⚙ AI model settings** on the page and paste an API key for the site's
default provider, or select **Connect with Otari** / **Connect with OpenRouter**.
Then select **Save and start**. The assistant sends the visitor's messages, and
the page data it reads, to the LLM provider the visitor picks. On `localhost`
and `127.0.0.1` the runtime also copies saved setups, keys included, into a
cookie for 180 days, so the settings follow you across local ports. Afterwards,
select **Delete setup** under **Advanced settings (optional)** and close the tab.
A hosted site keeps the key in that site's own browser storage only.

## Network URL

Local: http://localhost:8081/apotek_sehat.network.json

Other agent sites that call this site get no site tools, so their assistant
points to this site's page. The clinic calls this site through its bridge, which
shares the two read actions with the clinic's origin only.

## Files

- `index.html`, `styles.css`, `script.js` — the plain pharmacy page (12-medicine
  catalog, stock search, visit facts).
- `site-actions.js` — the page's operations as agent actions
  (`get_pharmacy_state`, `check_stock`). Both are reads: this site changes nothing.
- `site.js` — mounts the assistant and the greeting. There is no irreversible
  action, so there is no confirmation dialog.
- `apotek_sehat.hocon` — the network source of truth; `apotek_sehat.network.json`
  is built from it.
- `agent-manifest.json`, `agent-mcp.json`, `.well-known/` — public deployment files.
- `links.json` — the site's links (partner clinic).
- `bridge/` — the action bridge other sites call: `action-bridge.html`,
  `agent-manifest.json`, `bridge-actions.js` (shares `get_pharmacy_state` and
  `check_stock` with the clinic's origin only).
- `runtime/` — the agent runtime, copied unchanged from the skill.
- `tests/` — integration tests (`node --test "tests/*.test.mjs"`), run with no key
  and no model.

## Tests

```shell
node --test "tests/*.test.mjs"
```

11 tests: network validity, manifest/action match, shared-write callers, read
content, stock reads (in stock / out of stock / prescription / symptom with no
match / empty query), the page's own search form, no irreversible action, and
consent-card focus.
