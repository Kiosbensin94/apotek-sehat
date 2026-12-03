// Apotek Sehat's page: the medicine catalog, the stock search and the page facts.
// The page's own search form and the assistant (site-actions.js and site.js) call
// the same methods on App.page, so both follow one set of rules.

/**
 * Runs the Apotek Sehat page and keeps its state in page memory.
 *
 * One instance, App.page, exists per page. Its operations check their whole input
 * first, refuse by returning {ok: false, reason, field} and change nothing then.
 * Focus moves stay in the page's own handlers, so the assistant never moves focus
 * or erases what the visitor typed. Stock counts are fixed demo data.
 */
export class App {
  /**
   * The medicine catalog. Prices are integer cents (demo prices in USD).
   * Stock counts are demo data and never change on this page.
   */
  static MEDICINES = [
    { id: "paracetamol-500", name: "Paracetamol 500 mg", form: "10 tablets", category: "Pain & Fever", price: 150, stock: 42, prescriptionRequired: false },
    { id: "amoxicillin-250", name: "Amoxicillin 250 mg", form: "10 capsules", category: "Antibiotics", price: 320, stock: 18, prescriptionRequired: true },
    { id: "vitamin-c-1000", name: "Vitamin C 1000 mg", form: "10 tablets", category: "Vitamins & Supplements", price: 280, stock: 0, prescriptionRequired: false },
    { id: "cetirizine-10", name: "Cetirizine 10 mg", form: "10 tablets", category: "Allergy", price: 210, stock: 25, prescriptionRequired: false },
    { id: "ibuprofen-400", name: "Ibuprofen 400 mg", form: "10 tablets", category: "Pain & Fever", price: 190, stock: 33, prescriptionRequired: false },
    { id: "antacid", name: "Antacid chewable", form: "20 tablets", category: "Digestive", price: 240, stock: 12, prescriptionRequired: false },
    { id: "ors", name: "Oral Rehydration Salts", form: "5 sachets", category: "First Aid", price: 120, stock: 57, prescriptionRequired: false },
    { id: "salbutamol-inhaler", name: "Salbutamol Inhaler 100 mcg", form: "1 inhaler", category: "Respiratory", price: 450, stock: 8, prescriptionRequired: true },
    { id: "cough-syrup", name: "Cough Syrup 100 ml", form: "1 bottle", category: "Respiratory", price: 290, stock: 0, prescriptionRequired: false },
    { id: "multivitamin", name: "Multivitamin", form: "30 tablets", category: "Vitamins & Supplements", price: 500, stock: 21, prescriptionRequired: false },
    { id: "chlorpheniramine-4", name: "Chlorpheniramine 4 mg", form: "10 tablets", category: "Allergy", price: 140, stock: 15, prescriptionRequired: false },
    { id: "hydrocortisone-cream", name: "Hydrocortisone Cream 1%", form: "15 g tube", category: "First Aid", price: 260, stock: 9, prescriptionRequired: false },
  ];

  /**
   * Facts that only the page's HTML holds, by topic, with the id of the element that
   * holds each one.
   */
  static FACTS = {
    demo: "demo-note",
    openingHours: "opening-hours",
    visit: "visit-note",
    prescription: "prescription-note",
    partner: "partner-note",
  };

  /**
   * The page object that the page, site-actions.js and site.js share. Set once below.
   */
  static page = null;

  /**
   * A fixed clock for tests, as a date-time string such as "2026-12-03T09:00:00", or
   * null for the real clock.
   */
  static fixedNow = null;

  /**
   * Find the page's elements, render the catalog and wire the search form.
   */
  constructor() {
    this.searchForm = document.querySelector("#search-form");
    this.searchQuery = document.querySelector("#search-query");
    this.searchMessage = document.querySelector("#search-message");
    this.searchResults = document.querySelector("#search-results");
    this.medicineList = document.querySelector("#medicine-list");
    this.searchForm.addEventListener("submit", this.onSearch.bind(this));
    this.renderCatalog();
  }

  /**
   * Return the current time, or the fixed test clock when one is set.
   *
   * :return: The current date and time.
   */
  static now() {
    return App.fixedNow === null ? new Date() : new Date(App.fixedNow);
  }

  /**
   * Format integer cents as the page shows them, such as "$1.50".
   *
   * :param cents: The amount in cents.
   * :return: The amount in US dollars.
   */
  static money(cents) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
    }).format(cents / 100);
  }

  /**
   * Find a medicine by id.
   *
   * :param id: The medicine id.
   * :return: The medicine, or null when no medicine has that id.
   */
  static findMedicine(id) {
    for (const item of App.MEDICINES) {
      if (item.id === id) {
        return item;
      }
    }
    return null;
  }

  /**
   * List the medicine ids, for schemas that must name real ids.
   *
   * :return: The ids.
   */
  static medicineIds() {
    const ids = [];
    for (const item of App.MEDICINES) {
      ids.push(item.id);
    }
    return ids;
  }

  /**
   * Build a refusal: nothing changed, and the reason says what to fix.
   *
   * :param reason: The message for the visitor.
   * :param field: The input the message is about.
   * :return: The refusal.
   */
  static refusal(reason, field) {
    return {
      ok: false,
      reason: reason,
      field: field,
    };
  }

  /**
   * Collapse the white space in page text, as a reader sees it.
   *
   * :param text: The text.
   * :return: The text on one line, trimmed.
   */
  static plain(text) {
    return String(text).replace(/\s+/g, " ").trim();
  }

  /**
   * Create an element with optional text and class. textContent keeps visitor input as data.
   *
   * :param tag: The tag name.
   * :param text: The text, or undefined for none.
   * :param className: The class, or undefined for none.
   * :return: The new element.
   */
  static element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) {
      node.textContent = text;
    }
    if (className) {
      node.className = className;
    }
    return node;
  }

  /**
   * Read the page's data and state for the assistant: today's date, the medicine
   * catalog with stock and prices, and the page-only facts.
   *
   * :return: The state as plain JSON, with copies rather than live objects.
   */
  getState() {
    return {
      today: App.today(),
      medicines: App.medicineState(),
      pageFacts: this.pageFacts(),
    };
  }

  /**
   * Describe today, worked out from the clock each time, since the page may stay open
   * past midnight.
   *
   * :return: The date as YYYY-MM-DD, the same day with its weekday, and the time as HH:MM.
   */
  static today() {
    const now = App.now();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    const hours = String(now.getHours()).padStart(2, "0");
    const minutes = String(now.getMinutes()).padStart(2, "0");
    return {
      date: `${now.getFullYear()}-${month}-${day}`,
      day: new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(now),
      time: `${hours}:${minutes}`,
    };
  }

  /**
   * Describe the catalog with prices as the page shows them.
   *
   * :return: One entry per medicine.
   */
  static medicineState() {
    const medicines = [];
    for (const item of App.MEDICINES) {
      medicines.push({
        id: item.id,
        name: item.name,
        form: item.form,
        category: item.category,
        price: App.money(item.price),
        stock: item.stock,
        inStock: item.stock > 0,
        prescriptionRequired: item.prescriptionRequired,
      });
    }
    return medicines;
  }

  /**
   * Read the facts that only the page's HTML holds, with each link's address.
   *
   * :return: The facts by topic, each with its text and links.
   */
  pageFacts() {
    return App.factsIn(document);
  }

  /**
   * Read the page's facts from a document of the page: the page itself, or the copy the
   * action bridge fetches (bridge/bridge-actions.js).
   *
   * :param doc: The page's document.
   * :return: The facts by topic, each with its text and links.
   */
  static factsIn(doc) {
    const facts = {};
    for (const [topic, id] of Object.entries(App.FACTS)) {
      facts[topic] = App.fact(doc.querySelector(`#${id}`));
    }
    return facts;
  }

  /**
   * Read one page element's text and the address of each link in it.
   *
   * :param element: The element.
   * :return: The text and the links.
   */
  static fact(element) {
    const links = [];
    // textContent leaves out a link's address, so read each href too.
    for (const link of element.querySelectorAll("a")) {
      links.push({
        text: App.plain(link.textContent),
        href: link.href,
      });
    }
    return {
      text: App.plain(element.textContent),
      links: links,
    };
  }

  /**
   * Check stock for a medicine name or id, without changing anything.
   *
   * :param query: The medicine name or id the visitor typed.
   * :return: The matches, or a refusal when the query is empty.
   */
  checkStock(query) {
    const needle = String(query || "").trim().toLowerCase();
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
      query: String(query).trim(),
      matches: matches,
    };
  }

  /**
   * Render the full catalog into the page.
   */
  renderCatalog() {
    const cards = [];
    for (const item of App.medicineState()) {
      cards.push(App.medicineCard(item));
    }
    this.medicineList.replaceChildren(...cards);
  }

  /**
   * Build one medicine card.
   *
   * :param item: The medicine, as medicineState() returns it.
   * :return: The card element.
   */
  static medicineCard(item) {
    const card = App.element("li");
    card.append(
      App.element("h3", `${item.name} — ${item.form}`),
      App.element("p", item.category),
      App.element("p", item.price, "price"),
      App.element("p", item.inStock ? `In stock: ${item.stock}` : "Out of stock", item.inStock ? "stock-in" : "stock-out"),
    );
    if (item.prescriptionRequired) {
      card.append(App.element("p", "Prescription required", "rx-badge"));
    }
    return card;
  }

  /**
   * Run the page's own search: check stock and show the matches.
   *
   * :param event: The form submit event.
   */
  onSearch(event) {
    event.preventDefault();
    const result = this.checkStock(this.searchQuery.value);
    this.searchResults.replaceChildren();
    if (!result.ok) {
      this.searchMessage.textContent = result.reason;
      this.searchQuery.focus();
      return;
    }
    this.searchMessage.textContent = "";
    if (result.matches.length === 0) {
      this.searchMessage.textContent = `No medicine matches "${result.query}".`;
      return;
    }
    const cards = [];
    for (const item of result.matches) {
      cards.push(App.medicineCard(item));
    }
    this.searchResults.replaceChildren(...cards);
  }
}

// Only build the page when its elements exist: the action bridge imports this
// file for the catalog and its helpers, in a frame that has none of the page's elements.
if (typeof document !== "undefined" && document.querySelector("#medicine-list")) {
  App.page = new App();
}
