(() => {
  const api = "https://scan.irrig8.ir/api";
  const el = id => document.getElementById(id);
  let mode = "login";
  let widget = null;
  let challenge = "";
  let busy = false;
  let authenticated = false;

  function status(message, error = false) {
    el("account-status").textContent = message;
    el("account-status").classList.toggle("error", error);
  }
  async function call(path, data) {
    const response = await fetch(api + path, {
      method: data === undefined ? "GET" : "POST",
      credentials: "include",
      cache: "no-store",
      ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || "Account service unavailable.");
    return result;
  }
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
    mode = value;
    const register = value === "register";
    el("account-title").textContent = register ? "Create an account" : "Sign in";
    el("account-submit").textContent = register ? "Register" : "Sign in";
    el("account-switch").textContent = register ? "Already registered? Sign in" : "Create an account";
    el("account-password").autocomplete = register ? "new-password" : "current-password";
    el("account-password").value = "";
    if (widget !== null && window.turnstile) window.turnstile.reset(widget);
    challenge = "";
  }
  function closePanel() {
    el("account-panel").hidden = true;
    el("account-toggle").setAttribute("aria-expanded", "false");
    el("account-password").value = "";
    challenge = "";
    if (widget !== null && window.turnstile) {
      window.turnstile.remove(widget);
      widget = null;
    }
  }
  async function openPanel() {
    el("account-panel").hidden = false;
    el("account-toggle").setAttribute("aria-expanded", "true");
    setMode("login");
    status("");
    try {
      await loadTurnstile();
      if (el("account-panel").hidden || widget !== null) return;
      widget = window.turnstile.render(el("account-challenge"), {
        sitekey: window.TRACKER_SCAN_CONFIG.siteKey,
        action: "account_auth",
        appearance: "interaction-only",
        callback: token => { challenge = token; },
        "expired-callback": () => { challenge = ""; },
        "error-callback": () => { challenge = ""; status("Security check unavailable. Please try again.", true); },
      });
    } catch { status("Security check could not load. Please try again.", true); }
  }
  el("account-toggle").addEventListener("click", () => {
    if (el("account-panel").hidden) openPanel();
    else closePanel();
  });
  el("account-close").addEventListener("click", closePanel);
  el("account-switch").addEventListener("click", () => setMode(mode === "login" ? "register" : "login"));
  el("account-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    if (!challenge) { status("Please complete the security check.", true); return; }
    busy = true;
    el("account-submit").disabled = true;
    try {
      await call("/" + mode, { email: el("account-email").value, password: el("account-password").value, turnstileToken: challenge });
      setSession(true);
      status("Signed in. All positions are available.");
      await loadData();
    } catch (error) {
      status(error.message || "Account service unavailable.", true);
      challenge = "";
      if (widget !== null && window.turnstile) window.turnstile.reset(widget);
    } finally {
      busy = false;
      el("account-submit").disabled = false;
    }
  });
  el("account-logout").addEventListener("click", async () => {
    try {
      await call("/logout", {});
      setSession(false);
      status("Signed out. Showing two preview positions.");
      await loadData();
    } catch (error) { status(error.message || "Could not sign out.", true); }
  });
  call("/session").then(result => {
    setSession(result.authenticated, result.admin === true);
    if (!authenticated) status("Guest preview · Sign in or register to view all positions.");
    else status(result.fullAccess ? "Signed in. Full access is available." : "Your access has expired. Contact the administrator to renew.");
  }).catch(() => {
    setSession(false);
    status("Account service temporarily unavailable. Showing the guest preview.", true);
  });
})();
