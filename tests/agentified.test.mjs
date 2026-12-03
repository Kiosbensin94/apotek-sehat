// Checks that the agentified Apotek Sehat site's network, manifest and actions work together.
// Run: node --test "<site>/tests/*.test.mjs"   (Node 22 does not accept a bare folder.)
// These tests use the real runtime and the real page code, with a scripted model.
// They do not call an LLM provider.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { buildToolTable, dispatchToolCall, runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { StubDocument } from "./stub_document.mjs";
import { StubElement } from "./stub_element.mjs";
import { StubOption } from "./stub_option.mjs";
import { ScriptedModel } from "./scripted_model.mjs";

const NETWORK_NAME = "apotek_sehat";
const READ_ACTION = "get_pharmacy_state";
const STOCK_ACTION = "check_stock";
const PARTNER_ORIGIN = "https://klinik-sehat-qr2c.netlify.app";
// The page's address in these tests.
const BASE = "https://apotek-sehat-53dg.netlify.app";
// Most characters one model call may send: the system prompt and every tool definition.
// The visitor pays for both on every call (references/network_design.md).
const CALL_BUDGET = 16000;

// Page scripts touch the DOM when they load, so give them a stand-in first.
// It knows the ids in index.html, so a mistyped id fails instead of passing silently.
// It cannot search the page: give each selector the page searches, such as
// 'input[type="search"]', with document.provide(selector, elements).
const PAGE_HTML = await readFile(new URL("../index.html", import.meta.url), "utf8");
globalThis.document = StubDocument.fromHtml(PAGE_HTML, `${BASE}/`);
// Node has no Option, which pages use to build select options. Before the page loads,
// set a stand-in like this for any other browser global it uses.
globalThis.Option = StubOption;
const { registerActions } = await import("../site-actions.js");
// The same module URL as site-actions.js, so this is the same page object.
const { App } = await import("../script.js");
// The read this site shares with other agent sites through its action bridge.
const { registerActions: registerBridgeActions } = await import("../bridge/bridge-actions.js");
// site.js boots the runtime only in a browser. Here it gives the dialog's words.
const { AssistantMount } = await import("../site.js");
// The page reads the clock for today's date. Pin it to a Thursday morning, so the
// tests pass on any day.
App.fixedNow = "2026-12-03T09:00:00";
// The stand-in reads no values from the HTML, so give the search form its fields, as
// a browser would.
const searchForm = document.getElementById("search-form");
searchForm.elements = {
  query: document.getElementById("search-query"),
};
// All tests in this file share this one page and run in order, as in one browser tab.

/**
 * Integration checks for the agentified Apotek Sehat page.
 *
 * Each test builds the runtime objects the browser would build and drives them with a
 * ScriptedModel.
 */
class AgentifiedSiteTest {
  /**
   * Read the published network and manifest.
   *
   * :return: An object with config, manifest and network.
   */
  static async load() {
    const config = JSON.parse(await readFile(new URL(`../${NETWORK_NAME}.network.json`, import.meta.url), "utf8"));
    const manifest = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
    return {
      config: config,
      manifest: manifest,
      network: new AgentNetwork(config, NETWORK_NAME),
    };
  }

  /**
   * Return the scope the site's actions are registered under.
   *
   * :return: The base and network name.
   */
  static scope() {
    return {
      base: BASE,
      network: NETWORK_NAME,
    };
  }

  /**
   * Create a registry with the site's actions registered.
   *
   * :return: The action registry, once every action is registered.
   */
  static async registry() {
    const registry = new ActionRegistry();
    // An actions module may register after an await, as content-actions.js does.
    await registerActions({
      register: registry.register.bind(registry, AgentifiedSiteTest.scope()),
    });
    return registry;
  }

  /**
   * Read the actions the bridge shares with other agent sites.
   *
   * :return: The shared actions by name.
   */
  static async bridgeActions() {
    const definitions = [];
    await registerBridgeActions({ register: definitions.push.bind(definitions) });
    const byName = new Map();
    for (const definition of definitions) {
      byName.set(definition.name, definition);
    }
    return byName;
  }

  /**
   * Build the runner context the engine would pass to runAgent.
   *
   * :param loaded: The result of load().
   * :param registry: The action registry.
   * :param model: The scripted model.
   * :param confirm: The confirmation callback, or undefined to leave it out.
   * :return: The runner context.
   */
  static context(loaded, registry, model, confirm) {
    return {
      network: loaded.network,
      manifest: loaded.manifest,
      actions: registry,
      baseOrigin: BASE,
      displayOrigin: new URL(BASE).host,
      trace: new TraceBus(),
      isTop: true,
      frontMan: loaded.network.findFrontMan(),
      history: [],
      llm: model,
      confirmWebsiteActions: confirm,
    };
  }

  /**
   * Find the front agent's tool for a website action.
   *
   * :param loaded: The result of load().
   * :param ctx: The runner context from context().
   * :param name: The action name, without "website_".
   * :return: The tool entry, or undefined when the front agent is not offered it.
   */
  static async tool(loaded, ctx, name) {
    const spec = loaded.network.getAgentSpec(loaded.network.findFrontMan());
    const table = await buildToolTable(ctx, spec, [], null);
    return table.toolByName.get(`website_${name}`);
  }

  /**
   * Run the read action directly and return its result.
   *
   * :param registry: The action registry.
   * :return: The page state as plain JSON data.
   */
  static async readState(registry) {
    const plan = registry.prepare({
      kind: "action",
      action: AgentifiedSiteTest.ref(registry, READ_ACTION),
      arguments: {},
    });
    const receipts = await registry.execute(plan, AgentifiedSiteTest.approve, "test-read");
    return receipts[0].result;
  }

  /**
   * Find an action's reference in the registry.
   *
   * :param registry: The action registry.
   * :param name: The action name.
   * :return: The action's reference.
   */
  static ref(registry, name) {
    for (const entry of registry.catalog(AgentifiedSiteTest.scope())) {
      if (entry.name === name) {
        return entry.ref;
      }
    }
    throw new Error(`Action ${name} is not registered.`);
  }

  /**
   * Confirm every call, as the runtime does when the visitor accepts.
   *
   * :param items: The calls to confirm.
   * :return: true, to confirm every call.
   */
  static async approve(items) {
    return true;
  }

  /**
   * Decline every call, as the runtime does when the visitor declines.
   *
   * :param items: The calls to decline.
   * :return: false, to decline every call.
   */
  static async decline(items) {
    return false;
  }

  /**
   * The ids that currently have focus, so a test can say whether a call moved focus.
   *
   * :return: The focused ids, without duplicates.
   */
  static focusedIds() {
    const ids = [];
    for (const [id, element] of document.elements) {
      if (element.focused) {
        ids.push(id);
      }
    }
    return ids;
  }

  /**
   * Take focus away from every element, so a test can say whether a call moved it.
   */
  static clearFocus() {
    for (const element of document.elements.values()) {
      element.focused = false;
    }
  }

  /**
   * Give a selector a stand-in answer outside the chat, such as the page's own form.
   *
   * :param selector: The selector.
   * :return: null, so the call does not count as inside the chat.
   */
  static outsideChat(selector) {
    return null;
  }

  /**
   * Give the stand-in elements of the page-only facts their text and links from
   * index.html, which the stand-in does not read. The page's own words, not copies.
   *
   * :param html: The text of index.html.
   * :param doc: The stand-in document to fill: the page's, or a parsed copy of it.
   */
  static fillPageText(html, doc) {
    for (const id of Object.values(App.FACTS)) {
      const found = new RegExp(`<([a-z]+)[^>]*\\sid="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
      assert.ok(found, `index.html has no element #${id} with text.`);
      const element = doc.getElementById(id);
      element.textContent = found[2].replace(/<[^>]+>/g, "");
      const links = [];
      for (const match of found[2].matchAll(/<a href="([^"]+)">([\s\S]*?)<\/a>/g)) {
        const link = new StubElement("a");
        link.href = match[1];
        link.textContent = match[2];
        links.push(link);
      }
      element.provide("a", links);
    }
  }

  // The consent tests below build the card the runtime shows, from stub_consent.
  static shownCards = [];

  /**
   * The function that answers the waiting consent card, set when the card is asked.
   */
  static answerCard = null;

  /**
   * Keep the function that answers the waiting consent card.
   *
   * :param resolve: The function that answers the card.
   */
  static keepAnswer(resolve) {
    AgentifiedSiteTest.answerCard = resolve;
  }

  /**
   * Stand in for the runtime's consent card: show shownCards in the chat when asked, as
   * the runtime adds its card, and wait until the test answers through answerCard.
   *
   * :param info: What the card would show.
   * :return: A promise of the visitor's answer.
   */
  static pendingCard(info) {
    document.provide("#ns-msgs .ns-consent", AgentifiedSiteTest.shownCards);
    return new Promise(AgentifiedSiteTest.keepAnswer);
  }

  /**
   * Make a stand-in consent card with a title.
   *
   * :param text: The title's text.
   * :return: The card and its title.
   */
  static consentCard(text) {
    const card = new StubElement("div");
    const title = new StubElement("div");
    title.textContent = text;
    card.provide(".ns-consent-title", [title]);
    return {
      card: card,
      title: title,
    };
  }

  /**
   * The network is valid, has no demo mode, keeps its grounding rules, names the one
   * thing it must decline, and calls no partner site.
   */
  static async testNetworkIsValid() {
    const loaded = await AgentifiedSiteTest.load();
    assert.deepEqual(validateNetwork(loaded.network).errors, []);
    const network = loaded.network;
    assert.equal(network.findFrontMan(), "apotek_assistant");
    const spec = network.getAgentSpec(network.findFrontMan());
    assert.ok(!JSON.stringify(loaded.config).includes("demo_mode"), "The network must not use demo_mode.");
    // The grounding rules say the site cannot give medical advice or recommend a medicine.
    assert.match(spec.instructions, /cannot give medical advice/);
    assert.match(spec.instructions, /which medicine to take/);
    // The sample queries name what the site can answer and the one it must decline.
    const queries = loaded.config.metadata.sample_queries;
    assert.ok(queries.some((query) => query.includes("paracetamol")));
    assert.ok(queries.some((query) => query.includes("which medicine I should take")));
    // This site calls no partner: it answers from its own catalog only.
    assert.deepEqual(loaded.manifest.allowed_peers, []);
    // Every agentTools name is in the manifest's own module or the bridge.
    const registered = new Set();
    for (const entry of (await AgentifiedSiteTest.registry()).catalog(AgentifiedSiteTest.scope())) {
      registered.add(entry.name);
    }
    const shared = await AgentifiedSiteTest.bridgeActions();
    for (const name of loaded.manifest.actions.agentTools) {
      assert.ok(registered.has(name) || shared.has(name), `agentTools lists ${name}, but nothing registers it.`);
    }
  }

  /**
   * Every agentTools name is a registered, local-only action or an action only the bridge
   * shares, and no action's description or schema is still a TODO.
   */
  static async testActionsMatchManifest() {
    const loaded = await AgentifiedSiteTest.load();
    const registry = await AgentifiedSiteTest.registry();
    const registered = new Map();
    for (const entry of registry.catalog(AgentifiedSiteTest.scope())) {
      registered.set(entry.name, entry);
      // The model reads every description, including the arguments' descriptions.
      const words = JSON.stringify([entry.description, entry.inputSchema]);
      assert.ok(!words.includes("TODO"), `The ${entry.name} action still has a TODO in its description or schema.`);
    }
    assert.deepEqual([...registered.keys()].sort(), [STOCK_ACTION, READ_ACTION]);
    const shared = await AgentifiedSiteTest.bridgeActions();
    for (const name of loaded.manifest.actions.agentTools) {
      if (!registered.has(name)) {
        assert.ok(shared.has(name) && shared.get(name).availability === "bridge", `agentTools lists ${name}, but neither the page nor the bridge registers it.`);
        continue;
      }
      assert.equal(registered.get(name).availability, "local-only");
      assert.equal(registered.get(name).effect, "read", `${name} must be a read: this site changes nothing.`);
    }
    // The bridge shares both pharmacy reads, with the clinic's origin.
    assert.equal(shared.size, 2);
    for (const name of [READ_ACTION, STOCK_ACTION]) {
      const sharedAction = shared.get(name);
      assert.ok(sharedAction, `The bridge must share ${name}.`);
      assert.equal(sharedAction.effect, "read");
      assert.equal(sharedAction.availability, "bridge");
      assert.deepEqual(sharedAction.callerOrigins, [PARTNER_ORIGIN]);
    }
  }

  /**
   * Every write the bridge shares lists the exact sites that may make it, never "*".
   * "*" would let any site on the web open this site's window with a change it chose
   * ("Share writes" in references/linking.md). The runtime itself accepts "*" for any action.
   */
  static async testSharedWritesListExactCallers() {
    const shared = await AgentifiedSiteTest.bridgeActions();
    for (const [name, definition] of shared) {
      // The runtime's defaults: no effect means a write, and no availability means local-only.
      const effect = definition.effect || "write";
      const availability = definition.availability || "local-only";
      if (effect === "read" || availability === "local-only") {
        continue;
      }
      const callers = definition.callerOrigins || [];
      assert.ok(callers.length > 0, `${name} is shared through the bridge but lists no callers.`);
      assert.ok(!callers.includes("*"), `${name} has effect "${effect}" but is shared with every site ("*"). List the exact sites that may make it.`);
    }
  }

  /**
   * The read action gives today, the medicines and the page facts.
   */
  static async testReadStateContent() {
    const registry = await AgentifiedSiteTest.registry();
    const state = await AgentifiedSiteTest.readState(registry);
    assert.deepEqual(Object.keys(state), ["today", "medicines", "pageFacts"]);
    assert.deepEqual(state.today, {
      date: "2026-12-03",
      day: "Thursday, Dec 3, 2026",
      time: "09:00",
    });
    assert.equal(state.medicines.length, 12);
    assert.deepEqual(state.medicines[0], {
      id: "paracetamol-500",
      name: "Paracetamol 500 mg",
      form: "10 tablets",
      category: "Pain & Fever",
      price: "$1.50",
      stock: 42,
      inStock: true,
      prescriptionRequired: false,
    });
    // Two out of stock, two prescription-only.
    const outOfStock = state.medicines.filter((item) => !item.inStock);
    assert.deepEqual(outOfStock.map((item) => item.id), ["vitamin-c-1000", "cough-syrup"]);
    const prescription = state.medicines.filter((item) => item.prescriptionRequired);
    assert.deepEqual(prescription.map((item) => item.id), ["amoxicillin-250", "salbutamol-inhaler"]);
    // Each page fact has its text, and each link its address.
    assert.match(state.pageFacts.openingHours.text, /Monday to Saturday 08:00–20:00/);
    assert.equal(state.pageFacts.visit.links[0].text, "+1 (555) 014-2000");
    assert.equal(state.pageFacts.visit.links[0].href, "tel:+15550142000");
    assert.match(state.pageFacts.prescription.text, /cannot check a prescription or tell you which medicine to take/);
    assert.equal(state.pageFacts.partner.links[0].text, "Klinik Sehat");
    assert.equal(state.pageFacts.partner.links[0].href, "https://klinik-sehat-qr2c.netlify.app/");
  }

  /**
   * The front agent can call the read tool and gets a succeeded receipt back.
   *
   * :param t: The test context from node:test.
   */
  static async testReadActionRunsAsTool(t) {
    const loaded = await AgentifiedSiteTest.load();
    const registry = await AgentifiedSiteTest.registry();
    const model = new ScriptedModel([
      {
        tool: `website_${READ_ACTION}`,
        arguments: {},
      },
      {
        text: "Here is what I found.",
      },
    ]);
    const ctx = AgentifiedSiteTest.context(loaded, registry, model, AgentifiedSiteTest.approve);
    AgentifiedSiteTest.clearFocus();
    const result = await runAgent(ctx, ctx.frontMan, "What can I get here?", null, []);
    assert.ok(model.toolNames(0).includes(`website_${READ_ACTION}`));
    assert.equal(model.toolResults(1)[0].status, "succeeded");
    assert.match(result.text, /found/);
    // Every model call sends the system prompt (the instructions and the runtime's
    // notes) and every tool's definition, so both count toward one budget.
    const sent = model.calls[0];
    const prompt = sent.messages[0].content.length;
    const tools = JSON.stringify(sent.tools).length;
    t.diagnostic(`Each model call sends ${prompt} characters of system prompt and ${tools} of tool definitions.`);
    assert.ok(prompt + tools <= CALL_BUDGET, `Each model call sends ${prompt + tools} characters, more than ${CALL_BUDGET}. Shorten the instructions or the tool descriptions.`);
  }

  /**
   * The stock read lists matches with stock and prescription flags, gives an empty list
   * for a symptom or an unknown name, refuses an empty query, and changes nothing.
   */
  static async testCheckStockRead() {
    const registry = await AgentifiedSiteTest.registry();
    const before = await AgentifiedSiteTest.readState(registry);
    const check = async (query) => {
      const plan = registry.prepare({
        kind: "action",
        action: AgentifiedSiteTest.ref(registry, STOCK_ACTION),
        arguments: { query: query },
      });
      const receipts = await registry.execute(plan, AgentifiedSiteTest.approve, "test-stock");
      assert.equal(receipts[0].status, "succeeded");
      return receipts[0].result;
    };
    const paracetamol = await check("paracetamol");
    assert.equal(paracetamol.ok, true);
    assert.deepEqual(paracetamol.matches.map((item) => item.id), ["paracetamol-500"]);
    assert.equal(paracetamol.matches[0].stock, 42);
    assert.equal(paracetamol.matches[0].prescriptionRequired, false);
    // By id, and case-insensitively.
    assert.deepEqual((await check("AMOXICILLIN-250")).matches.map((item) => item.id), ["amoxicillin-250"]);
    assert.equal((await check("amoxicillin-250")).matches[0].prescriptionRequired, true);
    // Out of stock is still a match, with stock 0.
    const vitaminC = await check("vitamin c");
    assert.deepEqual(vitaminC.matches.map((item) => item.id), ["vitamin-c-1000"]);
    assert.equal(vitaminC.matches[0].stock, 0);
    assert.equal(vitaminC.matches[0].inStock, false);
    // A symptom is not a medicine name: no match, and no recommendation.
    const fever = await check("fever");
    assert.equal(fever.ok, true);
    assert.deepEqual(fever.matches, []);
    // An unknown name also gives an empty list, not a refusal.
    assert.deepEqual((await check("no-such-medicine")).matches, []);
    // An empty query is refused by the schema, and nothing changes. prepare() throws
    // at once, so assert on the throw itself.
    assert.throws(() => registry.prepare({
      kind: "action",
      action: AgentifiedSiteTest.ref(registry, STOCK_ACTION),
      arguments: { query: "" },
    }), /Invalid arguments/);
    assert.deepEqual(await AgentifiedSiteTest.readState(registry), before);
  }

  /**
   * The page's own search form shows matches, says plainly when nothing matches, and
   * asks for a medicine name when the query is empty.
   */
  static async testPageSearchForm() {
    AgentifiedSiteTest.clearFocus();
    document.getElementById("search-query").value = "paracetamol";
    searchForm.dispatch("submit");
    assert.equal(document.getElementById("search-message").textContent, "");
    const listed = JSON.stringify(document.snapshot()["search-results"]);
    assert.ok(listed.includes("Paracetamol 500 mg"));
    assert.ok(listed.includes("In stock: 42"));
    document.getElementById("search-query").value = "fever";
    searchForm.dispatch("submit");
    assert.equal(document.getElementById("search-message").textContent, 'No medicine matches "fever".');
    assert.deepEqual(document.snapshot()["search-results"].children, []);
    document.getElementById("search-query").value = "";
    searchForm.dispatch("submit");
    assert.equal(document.getElementById("search-message").textContent, "Name a medicine to check.");
    assert.deepEqual(AgentifiedSiteTest.focusedIds(), ["search-query"]);
  }

  /**
   * This site has no irreversible action, so DIALOGS is empty, and the greeting says
   * what the assistant can and cannot do.
   */
  static async testDialogWordsAreFilledIn() {
    const registry = await AgentifiedSiteTest.registry();
    const irreversible = new Set();
    for (const entry of registry.catalog(AgentifiedSiteTest.scope())) {
      if (entry.effect === "irreversible") {
        irreversible.add(entry.name);
      }
    }
    assert.equal(irreversible.size, 0, "This site must have no irreversible action.");
    assert.deepEqual(AssistantMount.DIALOGS, {});
    assert.ok(!AssistantMount.GREETING.includes("TODO"), "GREETING in site.js is not filled in.");
    assert.match(AssistantMount.GREETING, /cannot give medical advice/);
  }

  /**
   * The page has no template text left, such as the assistant section's heading and
   * sentence.
   */
  static async testAssistantSectionIsFilledIn() {
    const page = await readFile(new URL("../index.html", import.meta.url), "utf8");
    assert.ok(!page.includes("<Site name>"), "index.html still has a <Site name> to fill in.");
    const section = /<section id="assistant"[\s\S]*?<\/section>/.exec(page);
    assert.ok(section, "index.html has no assistant section.");
    assert.ok(!section[0].includes("TODO"), "The assistant section in index.html still has a TODO.");
  }

  /**
   * While the consent card waits, the newest card gets a name and focus, and the chat
   * input does not. The answer comes back as it is, and focus then returns to the chat.
   */
  static async testConsentFocusesTheCardThenTheChat() {
    const older = AgentifiedSiteTest.consentCard("Contact Older Partner on your behalf?");
    const newest = AgentifiedSiteTest.consentCard("Contact Partner Site on your behalf?");
    // The runtime adds a card only when asked, after the answered cards of earlier calls.
    document.provide("#ns-msgs .ns-consent", [older.card]);
    AgentifiedSiteTest.shownCards = [older.card, newest.card];
    const chatInput = new StubElement("textarea");
    document.provide("#ns-input", [chatInput]);
    AssistantMount.defaultConsent = AgentifiedSiteTest.pendingCard;
    const answer = AssistantMount.consent({
      kind: "network",
      peerLabel: "Klinik Sehat",
      peerOrigin: "klinik-sehat-qr2c.netlify.app",
      requestText: "Can I book an appointment?",
    });
    assert.equal(newest.card.getAttribute("role"), "group");
    assert.equal(newest.card.getAttribute("aria-label"), newest.title.textContent);
    assert.equal(newest.title.tabIndex, -1);
    assert.equal(newest.title.focused, true, "consent() did not move focus to the card's title while the card waits.");
    assert.notEqual(older.title.focused, true, "consent() moved focus to an older card.");
    assert.notEqual(chatInput.focused, true, "consent() put focus in the chat input before the card was answered.");
    AgentifiedSiteTest.answerCard("decline");
    assert.equal(await answer, "decline");
    assert.equal(chatInput.focused, true, "consent() did not put focus back in the chat input.");
  }

  /**
   * A visitor typing in the page's own form keeps focus when a consent card appears.
   * The card still gets its name.
   */
  static async testConsentLeavesFocusInThePage() {
    const newest = AgentifiedSiteTest.consentCard("Contact Partner Site on your behalf?");
    document.provide("#ns-msgs .ns-consent", []);
    AgentifiedSiteTest.shownCards = [newest.card];
    const chatInput = new StubElement("textarea");
    document.provide("#ns-input", [chatInput]);
    const field = new StubElement("input");
    field.closest = AgentifiedSiteTest.outsideChat;
    document.activeElement = field;
    try {
      AssistantMount.defaultConsent = AgentifiedSiteTest.pendingCard;
      const answer = AssistantMount.consent({
        kind: "network",
        peerLabel: "Klinik Sehat",
        peerOrigin: "klinik-sehat-qr2c.netlify.app",
        requestText: "Can I book an appointment?",
      });
      assert.equal(newest.card.getAttribute("role"), "group");
      assert.notEqual(newest.title.focused, true, "consent() took focus from the page's own form.");
      AgentifiedSiteTest.answerCard("decline");
      assert.equal(await answer, "decline");
      assert.notEqual(chatInput.focused, true, "consent() moved focus to the chat from the page's own form.");
    } finally {
      document.activeElement = null;
    }
  }
}

// The stand-in reads no text from the HTML, so give the page-only facts their text.
AgentifiedSiteTest.fillPageText(PAGE_HTML, document);

test("network is valid, has no demo mode and keeps its grounding and partner rules", AgentifiedSiteTest.testNetworkIsValid);
test("agentTools are local-only page actions or shared bridge actions, with no TODO left", AgentifiedSiteTest.testActionsMatchManifest);
test("a shared write lists exact callers, never \"*\"", AgentifiedSiteTest.testSharedWritesListExactCallers);
test("the read action gives today, the medicines and the page facts", AgentifiedSiteTest.testReadStateContent);
test("front agent reads page state through a website tool", AgentifiedSiteTest.testReadActionRunsAsTool);
test("the stock read lists matches and refuses an empty query", AgentifiedSiteTest.testCheckStockRead);
test("the page's own search form shows matches and refusals", AgentifiedSiteTest.testPageSearchForm);
test("this site has no irreversible action, so DIALOGS is empty", AgentifiedSiteTest.testDialogWordsAreFilledIn);
test("the page has no template text left", AgentifiedSiteTest.testAssistantSectionIsFilledIn);
test("the consent card gets focus, and focus then returns to the chat", AgentifiedSiteTest.testConsentFocusesTheCardThenTheChat);
test("a visitor typing in the page's form keeps focus when a consent card appears", AgentifiedSiteTest.testConsentLeavesFocusInThePage);
