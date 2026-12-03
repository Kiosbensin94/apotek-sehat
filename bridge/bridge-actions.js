// The actions this site shares with other agent sites, through its action bridge.
// The build names this file in bridge/agent-manifest.json. When another site's assistant
// calls this site, the bridge loads it in a hidden frame on this site's origin, which has
// no page. Only the names in the manifest's "actions.agentTools" reach a partner's agents.
//
// The reads return only what the public page shows: the medicine catalog, stock, prices
// and the page's facts. No visitor data is shared: this site keeps none.
import { App } from "../script.js";
// Parsing a page needs the runtime's Trusted Types policy where the site turns them on.
import { trustedHtml } from "../runtime/trusted-types.js";

/**
 * Shares this site's reads with the partner sites that call its network: the catalog
 * with today's date and the page's facts, and the stock check for one medicine.
 *
 * A partner's agent calls them from the partner's page. Each read runs here, in a hidden
 * frame on this site's origin, with this site's own code.
 */
class BridgeActions {
  /**
   * The sites allowed to call these reads, as exact origins with the port: the clinic
   * site, served on 127.0.0.1:8080 for local checks. Before hosting, replace this with
   * the clinic's live origin.
   */
  static CALLERS = [
    "http://127.0.0.1:8080",
  ];

  /**
   * The site's page, for facts that only its HTML holds.
   */
  static PAGE = new URL("../index.html", import.meta.url).href;

  /**
   * Register the shared reads with the bridge's registry.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.readStateAction());
    actions.register(BridgeActions.checkStockAction());
  }

  /**
   * Describe the shared read of the site's data and the page's facts.
   *
   * :return: The action definition.
   */
  static readStateAction() {
    return {
      // The page's own action has the same name and input, so the network's instructions
      // fit both.
      name: "get_pharmacy_state",
      description: "Read the medicine catalog (ids, names, forms, categories, prices, stock, prescription flags), today's date and the page's facts with links: opening hours, address and phone, prescription note and partner clinic link. Call it before answering about any of these.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: BridgeActions.readState,
    };
  }

  /**
   * Read the site's data, and the facts that only the page's HTML holds.
   *
   * :return: A promise of the data and the page's facts.
   */
  static async readState() {
    const page = await BridgeActions.readPage(BridgeActions.PAGE);
    return {
      today: App.today(),
      medicines: App.medicineState(),
      pageFacts: App.factsIn(page),
    };
  }

  /**
   * Describe the shared read that checks stock for one medicine.
   *
   * :return: The action definition.
   */
  static checkStockAction() {
    return {
      // The page's own action has the same name and input, so the network's instructions
      // fit both.
      name: "check_stock",
      description: "Check stock for one medicine by name or id, such as paracetamol. Call it when the visitor asks about one medicine. Returns the matches with stock, price and whether a prescription is needed, or an empty list when nothing matches. Changes nothing. It cannot say which medicine the visitor should take.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: {
            type: "string",
            minLength: 1,
            maxLength: 80,
            description: "The medicine name or id the visitor gave.",
          },
        },
      },
      execute: BridgeActions.checkStock,
    };
  }

  /**
   * Check stock with the site's own rules, on a fresh read of the catalog.
   *
   * :param args: The validated arguments with a medicine name or id.
   * :return: The matches, or {ok: false, reason} when the query is empty.
   */
  static checkStock(args) {
    const needle = String(args.query || "").trim().toLowerCase();
    if (needle === "") {
      return App.refusal("Name a medicine to check.", "query");
    }
    const matches = [];
    for (const item of App.medicineState()) {
      if (item.id === needle || item.name.toLowerCase().includes(needle)) {
        matches.push(item);
      }
    }
    return {
      ok: true,
      query: String(args.query).trim(),
      matches: matches,
    };
  }

  /**
   * Fetch one of the site's pages and parse it, so its facts can be read as on the page.
   *
   * :param url: The page's address.
   * :return: A promise of the parsed document, with links resolved against the page.
   * :raises Error: When there is no DOMParser, or the page cannot be read.
   */
  static async readPage(url) {
    // Check first: Node has fetch but no DOMParser, so a test never sends a real request.
    if (typeof DOMParser === "undefined") {
      throw new Error("Reading the site's page needs a browser.");
    }
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`The site's page answered ${response.status}.`);
    }
    const page = new DOMParser().parseFromString(trustedHtml(await response.text()), "text/html");
    // A parsed page resolves links against this frame's address. A base element makes
    // them resolve against the page's own address, as they do on the page.
    const base = page.createElement("base");
    base.href = url;
    page.head.prepend(base);
    return page;
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
