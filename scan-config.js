// The site key is public. The matching Turnstile secret and GitHub token belong
// only in the Cloudflare Worker secrets; never place either secret in this file.
window.TRACKER_SCAN_CONFIG = {
  endpoint: "https://scan.irrig8.ir/scan",
  siteKey: "0x4AAAAAAGvsS_LDe5Fjqg1u",
};
