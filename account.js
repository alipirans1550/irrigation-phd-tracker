(() => {
  const api = "https://scan.irrig8.ir/api";
  const el = id => document.getElementById(id);
  const panel = el("account-panel");
  const security = createSecurityChallenge("account-challenge", "account_auth");
  let mode = "login", busy = false, authenticated = false, resetToken = "";
  let statusTimer;
  function status(message, error = false, transient = true) {
    const node = el("account-status");
    clearTimeout(statusTimer);
    node.classList.toggle("account-toast", transient);
    node.classList.toggle("error", error);
    node.textContent = message;
    if (transient) statusTimer = setTimeout(() => {
      node.textContent = "";
      node.classList.remove("account-toast", "error");
    }, 2000);
  }
  function dialogStatus(message, error = false) {
    el("account-dialog-status").textContent = message;
    el("account-dialog-status").classList.toggle("error", error);
  }
  async function call(path, data) {
    let response;
    try {
      response = await fetch(api + path, {
        method: data === undefined ? "GET" : "POST", credentials: "include", cache: "no-store", signal: AbortSignal.timeout(12000),
        ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
      });
    } catch (error) {
      if (error?.name === "AbortError" || error?.name === "TimeoutError") throw new Error("The sign-in service is taking too long. Please try again.");
      if (error instanceof TypeError) throw new Error("Could not reach the Irrig8 sign-in service. Check your connection and try again.");
      throw error;
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || "Account service unavailable.");
    return result;
  }
  function closePanel() { if (panel.open) panel.close(); }
  function setSession(value, admin = false) {
    authenticated = value;
    el("account-toggle").hidden = value;
    el("account-logout").hidden = !value;
    if (value) closePanel();
    window.irrig8Session = { authenticated: value, admin };
    window.dispatchEvent(new CustomEvent("irrig8-session", { detail: window.irrig8Session }));
  }
  window.irrig8SetSession = setSession;
  function setMode(value) {
    security.reset();
    mode = value;
    const register = value === "register", forgot = value === "forgot", reset = value === "reset";
    el("account-title").textContent = register ? "Create an account" : forgot ? "Reset password" : reset ? "Set a new password" : "Sign in";
    el("account-form").hidden = forgot || reset;
    el("forgot-form").hidden = !forgot;
    el("reset-form").hidden = !reset;
    el("account-submit").textContent = register ? "Register" : "Sign in";
    el("account-switch").textContent = register ? "Already registered? Sign in" : "Create an account";
    el("account-forgot").hidden = register;
    el("account-password").autocomplete = register ? "new-password" : "current-password";
    el("account-password").value = "";
    const form = el(reset ? "reset-form" : forgot ? "forgot-form" : "account-form");
    form.insertBefore(el("account-challenge"), form.querySelector(".account-actions") || form.querySelector("button"));
    dialogStatus("");
  }
  function openPanel(value = "login") {
    setMode(value);
    if (!panel.open) panel.showModal();
    el("account-toggle").setAttribute("aria-expanded", "true");
    security.warm().catch(() => dialogStatus("Security check could not load. Please try again.", true));
  }
  panel.addEventListener("close", () => {
    el("account-toggle").setAttribute("aria-expanded", "false");
    el("account-password").value = ""; el("reset-password").value = "";
    resetToken = ""; security.reset();
  });
  el("account-toggle").addEventListener("click", () => openPanel());
  el("account-close").addEventListener("click", closePanel);
  el("reset-close").addEventListener("click", closePanel);
  el("account-switch").addEventListener("click", () => setMode(mode === "login" ? "register" : "login"));
  el("account-forgot").addEventListener("click", () => {
    el("forgot-email").value = el("account-email").value; setMode("forgot");
  });
  el("forgot-back").addEventListener("click", () => setMode("login"));
  async function submitForm(event, path, payload, label, done) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const button = event.target.querySelector("button[type=submit]");
    setButtonBusy(button, true, label);
    dialogStatus(label);
    try {
      const token = await security.token();
      await call(path, { ...payload, turnstileToken: token });
      await done();
    } catch (error) {
      if (path === "/login" && /incorrect|valid email/i.test(error.message || ""))
        showLoginHelp("account-dialog-status", error.message);
      else dialogStatus(error.message || "Account service unavailable.", true);
    } finally { busy = false; setButtonBusy(button, false); security.reset(); }
  }
  el("account-form").addEventListener("submit", event => {
    const action = mode;
    submitForm(event, "/" + action, { email: el("account-email").value, password: el("account-password").value },
      action === "register" ? "Creating account…" : "Signing in…", async () => {
        setSession(true); status("Signed in. All positions are available.", false, true); void loadData({ force: true });
      });
  });
  el("forgot-form").addEventListener("submit", event =>
    submitForm(event, "/forgot-password", { email: el("forgot-email").value }, "Sending reset link…", () => {
      dialogStatus("If this email belongs to an account, a reset link will be sent.");
    }));
  el("reset-form").addEventListener("submit", event =>
    submitForm(event, "/reset-password", { token: resetToken, password: el("reset-password").value }, "Resetting password…", () => {
      resetToken = ""; setMode("login"); dialogStatus("Password changed. Please sign in.");
    }));
  el("account-logout").addEventListener("click", async () => {
    const button = el("account-logout");
    if (!setButtonBusy(button, true, "Signing out…")) return;
    try { await call("/logout", {}); setSession(false); status("Signed out."); await loadData(); }
    catch (error) { status(error.message || "Could not sign out.", true); }
    finally { setButtonBusy(button, false); }
  });
  call("/session").then(result => {
    setSession(result.authenticated, result.admin === true);
    if (authenticated) status(result.fullAccess ? "Signed in. Full access is available." : "Your access has expired. Contact the administrator to renew.");
  }).catch(() => { setSession(false); status("Account service temporarily unavailable. Showing the guest preview.", true); });
  const match = location.hash.match(/^#reset=([A-Za-z0-9_-]{43})$/);
  if (match) {
    resetToken = match[1]; history.replaceState(null, "", location.pathname + location.search);
    openPanel("reset");
  }
})();
