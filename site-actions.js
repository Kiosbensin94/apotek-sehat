// Registers Apotek Sehat's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Each action wraps a method on App.page, the page object script.js exports, so the
// assistant and the page's own search form share one set of rules. This module imports
// script.js by the same URL index.html loads it from, so both use the same page state.
import { App } from "./script.js";

/**
 * Describes the pharmacy page's operations as actions the agents can call.
 *
 * The runtime checks arguments against inputSchema before execute runs. Operations
 * refuse bad input by returning {ok: false, reason, field} and change nothing then.
 * Both actions here only read: this site sells nothing online.
 */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.checkStockAction());
  }

  /**
   * Describe the read action that returns the page's data and current state.
   *
   * :return: The action definition.
   */
  static readStateAction() {
    return {
      name: "get_pharmacy_state",
      description: "Read the medicine catalog (ids, names, forms, categories, prices, stock, prescription flags), today's date and the page's facts with links: opening hours, address and phone, prescription note and partner clinic link. Call it before answering about any of these, and again in each turn that needs it: the visitor can also use the page.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.readState,
    };
  }

  /**
   * Return a fresh copy of the page state.
   *
   * :return: The page state as plain JSON data.
   */
  static readState() {
    return App.page.getState();
  }

  /**
   * Describe the read action that checks stock for one medicine.
   *
   * :return: The action definition.
   */
  static checkStockAction() {
    return {
      name: "check_stock",
      description: "Check stock for one medicine by name or id, such as paracetamol. Call it when the visitor asks about one medicine. Returns the matches with stock, price and whether a prescription is needed, or an empty list when nothing matches. Changes nothing. It cannot say which medicine the visitor should take.",
      effect: "read",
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
      execute: SiteActions.checkStock,
    };
  }

  /**
   * Check stock through the site's own function.
   *
   * :param args: The validated arguments with a medicine name or id.
   * :return: The matches, or {ok: false, reason} when the query is empty.
   */
  static checkStock(args) {
    return App.page.checkStock(args.query);
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
