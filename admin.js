(() => {
  const el = id => document.getElementById(id);
  const api = "https://scan.irrig8.ir/api";
  const defaultKeywords = ["irrigat", "drainage", "water resources", "water management", "agricultural water",
    "drought", "heat stress", "crop water", "soil moisture", "water productivity",
    "agrohydrology", "rainfed agriculture", "water use efficiency"];
  let admin = false, selectedEmail = "", sources = [], keywords = [], configLoaded = false;
  let configExtras = {}, siteAppearance = { color: "default", pattern: "default" };
  async function request(path, data) {
    let res;
    try {
      res = await fetch(api + path, {
        method: data === undefined ? "GET" : "POST", credentials: "include", cache: "no-store", signal: AbortSignal.timeout(12000),
        ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
      });
    } catch (error) {
      if (error?.name === "AbortError" || error?.name === "TimeoutError") throw new Error("The administrator service is taking too long. Please try again.");
      if (error instanceof TypeError) throw new Error("Could not reach the Irrig8 administrator service. Check your connection and try again.");
      throw error;
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message || "Service unavailable.");
    return json;
  }
  function status(id, text, error = false) {
    el(id).textContent = text;
    el(id).classList.toggle("error", error);
  }
  const adminChallenge = createSecurityChallenge("admin-challenge", "account_auth");
  const contactChallenge = createSecurityChallenge("contact-challenge", "contact");
  function syncSession(detail) {
    admin = detail?.admin === true;
    el("admin-toggle").hidden = admin;
    el("settings-toggle").hidden = !admin;
    el("admin-panel").hidden = !admin;
    el("source-manager").hidden = !admin;
    el("site-appearance-section").hidden = !admin;
    if (!admin && el("admin-settings-panel").open) el("admin-settings-panel").close();
    el("manual-scan").hidden = !admin;
    el("manual-scan-status").hidden = !admin;
    if (admin) {
      if (el("admin-login-panel").open) el("admin-login-panel").close();
      loadUsers();
      if (!configLoaded) loadConfig();
    } else {
      configLoaded = false;
      configExtras = {};
      siteAppearance = window.irrig8Appearance.normalize(window.irrig8SiteAppearance);
      window.irrig8Appearance.apply(siteAppearance);
      renderAppearanceOptions();
      sources = [];
      el("admin-users").replaceChildren();
      el("scanner-sources").replaceChildren();
      keywords = []; el("keyword-list").replaceChildren();
      el("user-password-form").hidden = true;
    }
  }
  window.addEventListener("irrig8-session", event => syncSession(event.detail));
  if (window.irrig8Session) syncSession(window.irrig8Session);
  el("settings-toggle").addEventListener("click", () => {
    if (!admin) return;
    el("admin-settings-panel").showModal();
    el("settings-toggle").setAttribute("aria-expanded", "true");
  });
  el("admin-settings-close").addEventListener("click", () => el("admin-settings-panel").close());
  el("admin-settings-panel").addEventListener("close", () => el("settings-toggle").setAttribute("aria-expanded", "false"));
  el("admin-toggle").addEventListener("click", async () => {
    el("admin-login-panel").showModal();
    el("admin-toggle").setAttribute("aria-expanded", "true");
    try { await adminChallenge.warm(); }
    catch { status("admin-login-status", "Security check unavailable.", true); }
  });
  el("admin-close").addEventListener("click", () => {
    if (el("admin-login-panel").open) el("admin-login-panel").close();
    el("admin-toggle").setAttribute("aria-expanded", "false");
    el("admin-password").value = "";
    adminChallenge.reset();
  });
  el("admin-login-panel").addEventListener("close", () => {
    el("admin-toggle").setAttribute("aria-expanded", "false");
    el("admin-password").value = ""; adminChallenge.reset();
  });
  el("admin-forgot").addEventListener("click", () => {
    el("admin-login-panel").close();
    el("contact").scrollIntoView({ behavior: "smooth" });
    el("contact-email").focus({ preventScroll: true });
  });
  el("admin-login-form").addEventListener("submit", async event => {
    event.preventDefault();
    const submit = event.target.querySelector("button[type=submit]");
    if (!setButtonBusy(submit, true, "Signing in…")) return;
    status("admin-login-status", "Checking sign-in…");
    try {
      const token = await adminChallenge.token();
      await request("/admin/login", { username: el("admin-username").value, password: el("admin-password").value,
        turnstileToken: token });
      el("admin-password").value = "";
      window.irrig8SetSession(true, true);
      status("admin-login-status", "");
      el("admin-settings-panel").showModal();
      el("settings-toggle").setAttribute("aria-expanded", "true");
      void loadData({ force: true });
    } catch (e) {
      if (/incorrect|credentials/i.test(e.message || "")) showLoginHelp("admin-login-status", e.message);
      else status("admin-login-status", e.message, true);
    }
    finally { adminChallenge.reset(); setButtonBusy(submit, false); }
  });
  el("admin-password-form").addEventListener("submit", async event => {
    event.preventDefault();
    const submit = event.target.querySelector('button[type="submit"]');
    if (!setButtonBusy(submit, true, "Changing…")) return;
    try {
    try {
      await request("/admin/password", { currentPassword: el("admin-current").value, password: el("admin-new").value });
      event.target.reset();
      status("admin-status", "Administrator password changed.");
    } catch (e) { status("admin-status", e.message, true); }
    } finally { setButtonBusy(submit, false); }
  });
  async function withBusy(button, label, task) {
    if (!button || !setButtonBusy(button, true, label)) return;
    try { return await task(); }
    finally { setButtonBusy(button, false); }
  }
  function button(text, fn) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "secondary-button"; b.textContent = text;
    b.addEventListener("click", () => withBusy(b, "Working…", fn));
    return b;
  }
  async function loadUsers() {
    if (!admin) return;
    try {
      const result = await request("/admin/users");
      const list = el("admin-users"); list.replaceChildren();
      if (!result.users.length) { list.textContent = "No registered users yet."; return; }
      for (const user of result.users) {
        const row = document.createElement("div"); row.className = "admin-user-row";
        const label = document.createElement("span");
        label.textContent = user.email + (user.disabled ? " · Disabled" : "") + " · Access until " +
          new Date(user.expires_at * 1000).toLocaleDateString();
        row.append(label,
          button("Reset password", () => {
            selectedEmail = user.email; el("selected-user").textContent = selectedEmail;
            el("user-password-form").hidden = false; el("user-new-password").value = ""; el("user-new-password").focus();
          }),
          button("Extend 30 days", async () => {
            try { await request("/admin/user-extend", { email: user.email, days: 30 }); await loadUsers(); }
            catch (e) { status("admin-status", e.message, true); }
          }),
          button(user.disabled ? "Enable" : "Disable", async () => {
            try { await request("/admin/user-status", { email: user.email, disabled: !user.disabled }); await loadUsers(); }
            catch (e) { status("admin-status", e.message, true); }
          }),
          button("Delete", async () => {
            if (!confirm("Permanently delete this account and its sessions?")) return;
            try { await request("/admin/user-delete", { email: user.email }); await loadUsers(); }
            catch (e) { status("admin-status", e.message, true); }
          }));
        list.append(row);
      }
    } catch (e) { status("admin-status", e.message, true); }
  }
  el("admin-refresh").addEventListener("click", () => withBusy(el("admin-refresh"), "Refreshing…", loadUsers));
  el("cancel-user-reset").addEventListener("click", () => {
    el("user-password-form").reset(); el("user-password-form").hidden = true; selectedEmail = "";
  });
  el("user-password-form").addEventListener("submit", async event => {
    event.preventDefault();
    const submit = event.target.querySelector('button[type="submit"]');
    if (!setButtonBusy(submit, true, "Resetting…")) return;
    try {
    try {
      await request("/admin/user-password", { email: selectedEmail, password: el("user-new-password").value });
      event.target.reset(); event.target.hidden = true; selectedEmail = "";
      status("admin-status", "User password reset and sessions revoked.");
    } catch (e) { status("admin-status", e.message, true); }
    } finally { setButtonBusy(submit, false); }
  });
  function input(value, type, placeholder) {
    const field = document.createElement("input"); field.type = type; field.value = value || "";
    field.placeholder = placeholder; field.required = true; return field;
  }
  function sourceCountText(name) {
    const counts = window.irrig8SourceCounts;
    const scan = window.irrig8SourceStatuses?.[name];
    const visible = counts ? (counts[name] || 0) + " visible" : "0 visible";
    if (!scan) return visible + " · Waiting for its first scan";
    if (!scan.enabled) return visible + " · Disabled";
    if (scan.error) {
      const issue = /403|forbidden/i.test(scan.error) ? "Page denied access (403)"
        : /404|not found/i.test(scan.error) ? "Page not found (404)"
        : /timeout/i.test(scan.error) ? "Page timed out" : "Page could not be reached";
      return visible + " · " + issue;
    }
    if (scan.closed) return visible + " · Programme closed";
    if (!scan.pages) return visible + " · No page read in the last scan";
    if (!scan.entries_checked) return visible + " · Page read; no vacancy entries found";
    return visible + " · " + scan.entries_checked + " listings checked" +
      (scan.warning ? " · " + scan.warning : "");
  }
  window.addEventListener("irrig8-source-counts", () => {
    document.querySelectorAll(".source-visible-count").forEach(node => {
      node.textContent = sourceCountText(node.dataset.sourceName);
    });
  });
  function sourceRow(source) {
    const row = document.createElement("div"); row.className = "scanner-row";
    const name = input(source.name, "text", "Source name");
    name.className = "scanner-source-name";
    name.maxLength = 100; name.setAttribute("aria-label", "Source name");
    const url = input(source.url, "url", "https://example.org/jobs");
    url.className = "scanner-source-url";
    url.setAttribute("aria-label", "Source URL");
    const label = document.createElement("label"), enabled = document.createElement("input");
    label.className = "scanner-source-active";
    enabled.type = "checkbox"; enabled.checked = source.enabled !== false; label.append(enabled, " Active");
    const count = document.createElement("span");
    count.className = "source-visible-count";
    count.dataset.sourceName = source.name;
    count.textContent = sourceCountText(source.name);
    const remove = button("Remove", () => { row.remove(); sources = sources.filter(s => s.row !== row); });
    remove.classList.add("scanner-source-remove");
    row.append(name, url, label, count, remove);
    el("scanner-sources").append(row);
    sources.push({ original: source, row, name, url, enabled });
  }
  async function loadConfig() {
    try {
      let { config } = await request("/admin/config");
      const res = await fetch("sources.json", { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load default sources.");
      const defaults = await res.json();
      if (!config) config = { sources: defaults, keywords: defaultKeywords, sourcePackVersion: 4 };
      const version = Number(config.sourcePackVersion || 0);
      if (version < 2) {
        const existing = new Set(config.sources.map(s => s.url));
        config.sources.push(...defaults.filter(s => s.pack_version > version && s.pack_version <= 2 && !existing.has(s.url)));
        config.sourcePackVersion = 2;
      }
      if (version < 3) {
        const revisions = new Map(defaults.filter(s => s.revision === 3).map(s => [s.previous_url, s]));
        config.sources = config.sources.map(source => {
          const revision = revisions.get(source.url);
          if (!revision) return source;
          const updated = { ...source, previous_url: revision.previous_url, revision: 3 };
          for (const key of ["url", "parser", "phd_only", "country", "organization"]) {
            if (key in revision) updated[key] = revision[key];
          }
          return updated;
        });
        config.sourcePackVersion = 3;
      }
      if (version < 4) {
        const lundUrl = "https://www.lunduniversity.lu.se/vacancies";
        const aliases = new Set(["https://lu.se/vacancies", "https://www.lu.se/vacancies"]);
        const aliasSource = config.sources.find(source => aliases.has(String(source.url || "").replace(/\/$/, "")));
        if (aliasSource) {
          aliasSource.url = lundUrl;
          aliasSource.organization = aliasSource.organization || "Lund University";
          aliasSource.country = aliasSource.country || "Sweden";
        }
        const unique = new Map();
        for (const source of config.sources) {
          const existingSource = unique.get(source.url);
          if (existingSource) {
            existingSource.enabled = existingSource.enabled !== false && source.enabled !== false;
          } else unique.set(source.url, source);
        }
        config.sources = [...unique.values()];
        const existing = new Set(config.sources.map(source => source.url));
        config.sources.push(...defaults.filter(source => source.pack_version === 4 && !existing.has(source.url)));
        config.sourcePackVersion = 4;
      }
      siteAppearance = window.irrig8Appearance.normalize(config.siteAppearance);
      configExtras = { ...config, siteAppearance };
      window.irrig8SiteAppearance = siteAppearance;
      window.irrig8Appearance.apply(siteAppearance);
      renderAppearanceOptions();
      sources = []; el("scanner-sources").replaceChildren();
      for (const source of config.sources) sourceRow(source);
      keywords = [...(version ? config.keywords || [] : config.keywords?.length ? config.keywords : defaultKeywords)]; renderKeywords();
      configLoaded = true;
    } catch (e) { status("scanner-status", e.message, true); }
  }
  function renderKeywords() {
    const list = el("keyword-list"); list.replaceChildren();
    keywords.forEach((word, index) => {
      const chip = document.createElement("span"); chip.className = "keyword-chip";
      const remove = document.createElement("button"); remove.type = "button"; remove.textContent = "×";
      remove.setAttribute("aria-label", "Remove " + word);
      remove.addEventListener("click", () => { keywords.splice(index, 1); renderKeywords(); });
      chip.append(word, remove); list.append(chip);
    });
  }
  function addKeyword() {
    const field = el("keyword-input"), word = field.value.trim();
    if (!word || keywords.length >= 100) return;
    if (!keywords.some(k => k.toLowerCase() === word.toLowerCase())) keywords.push(word);
    field.value = ""; renderKeywords();
  }
  el("add-keyword").addEventListener("click", addKeyword);
  el("keyword-input").addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); addKeyword(); }
  });
  el("add-scanner-source").addEventListener("click", () => sourceRow({ name: "", url: "", enabled: true, mode: "auto" }));
  el("scanner-form").addEventListener("submit", async event => {
    event.preventDefault();
    const submit = event.target.querySelector('button[type="submit"]');
    if (!setButtonBusy(submit, true, "Saving…")) return;
    try {
    if (!configLoaded) return;
    const config = buildScannerConfig();
    try {
      const result = await request("/admin/config", { config });
      status("scanner-status", result.queued ? "Saved and scan queued." : "Saved, but the scan could not be queued. Try Manual scan.", !result.queued);
    }
    catch (e) { status("scanner-status", e.message, true); }
    } finally { setButtonBusy(submit, false); }
  });
  function buildScannerConfig() {
    return {
      ...configExtras,
      sources: sources.map(s => ({ ...s.original, name: s.name.value.trim(), url: s.url.value.trim(), enabled: s.enabled.checked })),
      keywords, sourcePackVersion: 4, siteAppearance,
    };
  }
  function renderAppearanceOptions() {
    const colorOptions = el("site-color-options"), patternOptions = el("site-pattern-options");
    if (!colorOptions || !patternOptions || !window.irrig8Appearance) return;
    colorOptions.replaceChildren();
    const defaultColor = document.createElement("button");
    defaultColor.type = "button"; defaultColor.className = "appearance-choice default-choice";
    defaultColor.setAttribute("aria-pressed", String(siteAppearance.color === "default"));
    defaultColor.innerHTML = '<span class="appearance-swatch default-swatch" aria-hidden="true"></span><span>Default</span>';
    defaultColor.addEventListener("click", () => setAppearance({ ...siteAppearance, color: "default" }));
    colorOptions.append(defaultColor);
    for (const color of window.irrig8Appearance.colors) {
      const option = document.createElement("button");
      option.type = "button"; option.className = "appearance-choice";
      option.setAttribute("aria-label", color.label); option.setAttribute("aria-pressed", String(siteAppearance.color === color.id));
      const swatch = document.createElement("span"); swatch.className = "appearance-swatch"; swatch.style.backgroundColor = color.value;
      const label = document.createElement("span"); label.textContent = color.label;
      option.append(swatch, label);
      option.addEventListener("click", () => setAppearance({ ...siteAppearance, color: color.id }));
      colorOptions.append(option);
    }
    patternOptions.replaceChildren();
    const defaultPattern = document.createElement("button");
    defaultPattern.type = "button"; defaultPattern.className = "appearance-pattern-choice";
    defaultPattern.setAttribute("aria-pressed", String(siteAppearance.pattern === "default"));
    defaultPattern.innerHTML = '<span class="appearance-pattern-preview" aria-hidden="true"></span><span>Default</span>';
    defaultPattern.addEventListener("click", () => setAppearance({ ...siteAppearance, pattern: "default" }));
    patternOptions.append(defaultPattern);
    for (const pattern of window.irrig8Appearance.patterns) {
      const option = document.createElement("button");
      option.type = "button"; option.className = "appearance-pattern-choice";
      option.setAttribute("aria-label", pattern.label); option.setAttribute("aria-pressed", String(siteAppearance.pattern === pattern.id));
      const preview = document.createElement("span"); preview.className = "appearance-pattern-preview";
      preview.style.backgroundImage = pattern.image; preview.style.backgroundSize = pattern.size;
      preview.style.backgroundPosition = pattern.position || "center";
      const label = document.createElement("span"); label.textContent = pattern.label;
      option.append(preview, label);
      option.addEventListener("click", () => setAppearance({ ...siteAppearance, pattern: pattern.id }));
      patternOptions.append(option);
    }
  }
  function setAppearance(value) {
    siteAppearance = window.irrig8Appearance.normalize(value);
    window.irrig8Appearance.apply(siteAppearance);
    renderAppearanceOptions();
    status("site-appearance-status", "Preview updated. Save background to apply it for everyone.");
  }
  el("site-appearance-default").addEventListener("click", () => setAppearance({ color: "default", pattern: "default" }));
  el("site-appearance-save").addEventListener("click", async event => {
    if (!configLoaded) { status("site-appearance-status", "Settings are still loading. Try again in a moment.", true); return; }
    const button = event.currentTarget;
    if (!setButtonBusy(button, true, "Saving…")) return;
    try {
      const result = await request("/admin/appearance", { siteAppearance, initialConfig: buildScannerConfig() });
      siteAppearance = window.irrig8Appearance.normalize(result.siteAppearance);
      configExtras.siteAppearance = siteAppearance;
      window.irrig8SiteAppearance = siteAppearance;
      window.irrig8Appearance.apply(siteAppearance);
      renderAppearanceOptions();
      status("site-appearance-status", "Background saved for all visitors.");
    } catch (e) { status("site-appearance-status", e.message, true); }
    finally { setButtonBusy(button, false); }
  });
  el("contact-form").addEventListener("focusin", () => {
    contactChallenge.warm().catch(() => status("contact-status", "Security check unavailable.", true));
  }, { once: true });
  el("contact-form").addEventListener("submit", async event => {
    event.preventDefault();
    const submit = event.target.querySelector("button[type=submit]");
    if (!setButtonBusy(submit, true, "Sending…")) return;
    status("contact-status", "Sending your message…");
    try {
      const token = await contactChallenge.token();
      await request("/contact", { email: el("contact-email").value, message: el("contact-message").value,
        turnstileToken: token });
      event.target.reset(); status("contact-status", "Your message was sent.");
    } catch (e) { status("contact-status", e.message, true); }
    finally { setButtonBusy(submit, false); contactChallenge.reset(); }
  });
})();
