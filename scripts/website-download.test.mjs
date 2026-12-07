import test from "node:test";
import assert from "node:assert/strict";
import { selectInstaller } from "../docs/download.mjs";
const release = (version, extras = {}) => ({ tag_name: "v" + version, draft: false, prerelease: false, assets: [{ name: "OpenToaster-Setup-" + version + ".exe", state: "uploaded", size: 80, browser_download_url: "https://github.com/hgunta/opentoaster/releases/download/v" + version + "/OpenToaster-Setup-" + version + ".exe" }], ...extras });
test("skips unfinished releases, drafts and prereleases", () => {
 assert.equal(selectInstaller([release("1.2.9", { assets: [] }), release("1.2.8", { draft: true }), release("1.2.7", { prerelease: true }), release("1.2.6")]).version, "1.2.6");
});
test("rejects wrong host, invalid tag and missing asset", () => {
 const wrong = release("1.2.6"); wrong.assets[0].browser_download_url = "https://example.com/setup.exe";
 assert.equal(selectInstaller([wrong, release("beta"), release("1.2.7", { assets: [] })]), null);
 assert.equal(selectInstaller(null), null);
});
