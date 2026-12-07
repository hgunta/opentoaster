// Keep the destination fixed: the renderer never supplies an external URL.
// Switch to the verified store listing once it is published.
const INSTALL_GUIDE = "https://github.com/hgunta/opentoaster#2-extension-once";

function setupPrompt(browserConnected) {
  return {
    type: "info",
    title: "OpenToaster setup",
    message: browserConnected ? "Your browser is connected" : "Connect Chrome or Edge",
    detail: browserConnected
      ? "OpenToaster is receiving browser updates. Start an AI chat to try it out. You can open the guide to connect another browser."
      : "The desktop widget is running, but no browser extension is connected yet. Open the installation guide, install the extension, and leave your browser open. OpenToaster will connect automatically. Terminal tools are optional.",
    buttons: ["Open installation guide", "Close"],
    defaultId: browserConnected ? 1 : 0,
    cancelId: 1,
    noLink: true
  };
}

module.exports = { INSTALL_GUIDE, setupPrompt };
