// Only point to actual installer assets from this project's public, stable releases.
const ROOT = "https://github.com/hgunta/opentoaster/releases/download/";
export function selectInstaller(releases) {
  if (!Array.isArray(releases)) return null;
  for (const release of releases) {
    if (!release || release.draft !== false || release.prerelease !== false) continue;
    const version = /^v(\d+\.\d+\.\d+)$/.exec(release.tag_name || "")?.[1];
    if (!version || !Array.isArray(release.assets)) continue;
    const name = "OpenToaster-Setup-" + version + ".exe";
    const url = ROOT + "v" + version + "/" + name;
    if (release.assets.some(a => a && a.name === name && a.state === "uploaded" && a.size > 0 && a.browser_download_url === url)) return { version, url };
  }
  return null;
}
async function refresh() {
  try {
    const response = await fetch("https://api.github.com/repos/hgunta/opentoaster/releases?per_page=10", { credentials: "omit", signal: AbortSignal.timeout(5000) });
    if (!response.ok) return;
    const installer = selectInstaller(await response.json());
    if (!installer) return;
    for (const link of document.querySelectorAll("[data-download]")) link.href = installer.url;
    document.getElementById("download-note").textContent = "Windows 64-bit · v" + installer.version + " · Install both once";
  } catch { /* Known-good v1.2.6 fallback remains available if the API is down or limited. */ }
}
if (typeof document !== "undefined") refresh();
