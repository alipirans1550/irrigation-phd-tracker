(() => {
  const api = "https://scan.irrig8.ir/api";
  const el = id => document.getElementById(id);
  let mode = "login";
  const security = createSecurityChallenge("account-challenge", "account_auth");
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
    security.reset();
  }
  function closePanel() {
    el("account-panel").hidden = true;
    el("account-toggle").setAttribute("aria-expanded", "false");
    el("account-password").value = "";
    security.reset();
  }
  async function openPanel() {
    el("account-panel").hidden = false;
    el("account-toggle").setAttribute("aria-expanded", "true");
    setMode("login");
    status("");
    security.warm().catch(() => status("Security check could not load. Please try again.", true));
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
    busy = true;
    const submit = el("account-submit");
    setButtonBusy(submit, true, mode === "register" ? "Registering…" : "Signing in…");
    status(mode === "register" ? "Creating your account…" : "Signing in…");
    try {
      const token = await security.token();
      await call("/" + mode, { email: el("account-email").value, password: el("account-password").value, turnstileToken: token });
      setSession(true);
      status("Signed in. All positions are available.");
      await loadData();
    } catch (error) {
      if (mode === "login" && /incorrect|signing in|valid email/i.test(error.message || ""))
        showLoginHelp("account-status", error.message);
      else status(error.message || "Account service unavailable.", true);
    } finally {
      busy = false;
      setButtonBusy(submit, false);
      security.reset();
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
