// Keep external destinations fixed: the renderer never supplies a URL.
const CHROME_STORE = "https://chromewebstore.google.com/detail/opentoaster/gfgimbclndbmkmphbelphclhdaafhgal";
const INSTALL_GUIDE = "https://github.com/hgunta/opentoaster#2-extension-once";

function setupPrompt(browserConnected) {
  return {
    type: "info",
    title: "OpenToaster setup",
    message: browserConnected ? "Your browser is connected" : "Connect your browser",
    detail: browserConnected
      ? "OpenToaster is receiving browser updates. Start an AI chat to try it out. To connect another browser, open the Chrome Web Store or the installation guide."
      : "Open the Chrome Web Store in Chrome, click Add to Chrome, and approve the extension. Keep Chrome open: OpenToaster will connect automatically. For Edge or manual setup, use the installation guide.",
    buttons: ["Open Chrome Web Store", "Installation guide", "Close"],
    defaultId: browserConnected ? 2 : 0,
    cancelId: 2,
    noLink: true
  };
}

function setupDestination(response) {
  if (response === 0) return CHROME_STORE;
  if (response === 1) return INSTALL_GUIDE;
  return null;
}

module.exports = { CHROME_STORE, INSTALL_GUIDE, setupPrompt, setupDestination };
