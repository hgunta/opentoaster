const { createSign } = require("node:crypto");
const { readFileSync, appendFileSync } = require("node:fs");
const { setTimeout: sleep } = require("node:timers/promises");

const ITEM = "gfgimbclndbmkmphbelphclhdaafhgal";
const API = "https://chromewebstore.googleapis.com";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/chromewebstore";
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

function versionParts(version) {
  if (typeof version !== "string" || !/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(version)) throw Error("Invalid extension version");
  const parts = version.split(".").map(Number);
  if (parts.some(n => n > 65535) || !parts.some(Boolean)) throw Error("Invalid extension version");
  return [...parts, 0, 0, 0].slice(0, 4);
}
function compare(a, b) {
  const x = versionParts(a), y = versionParts(b);
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return Math.sign(x[i] - y[i]);
  return 0;
}
function versions(revision) {
  return (revision?.distributionChannels || []).map(c => c.crxVersion).filter(Boolean);
}
function checkSubmission(status, version) {
  if (status.itemId !== ITEM) throw Error("Unexpected store item ID");
  if (status.takenDown || status.warned) throw Error("Resolve store policy issues in the dashboard first");
  const published = versions(status.publishedItemRevisionStatus);
  if (!published.length) throw Error("Cannot verify current published version");
  if (published.some(v => compare(version, v) <= 0)) throw Error("Manifest version must exceed every published version");
  const pending = status.submittedItemRevisionStatus;
  if (pending && !["REJECTED", "CANCELLED"].includes(pending.state)) throw Error("An existing submission is present; inspect the dashboard first");
  if (versions(pending).some(v => compare(version, v) <= 0)) throw Error("Manifest version must exceed previous submitted version");
  if (["IN_PROGRESS", "UPLOAD_IN_PROGRESS"].includes(status.lastAsyncUploadState)) throw Error("An upload is already in progress");
}
async function jsonRequest(url, options, request = fetch) {
  const res = await request(url, { ...options, signal: AbortSignal.timeout(60000), redirect: "error" });
  if (!res.ok) throw Error("Request failed (HTTP " + res.status + "). Inspect the Chrome dashboard; do not blindly retry a submission.");
  return res.json();
}
async function tokenFor(credentials, request = fetch) {
  let c;
  try { c = JSON.parse(credentials); } catch { throw Error("Invalid service account JSON key"); }
  if (c.type !== "service_account" || !c.client_email || !c.private_key) throw Error("Expected a service account JSON key");
  const now = Math.floor(Date.now() / 1000);
  const payload = encode({ alg: "RS256", typ: "JWT" }) + "." + encode({ iss: c.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 600 });
  const assertion = payload + "." + createSign("RSA-SHA256").update(payload).sign(c.private_key, "base64url");
  const result = await jsonRequest(TOKEN_URL, { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) }, request);
  if (!result.access_token) throw Error("Google did not return an access token");
  return result.access_token;
}
function makeClient(publisher, token, request = fetch) {
  if (!/^[A-Za-z0-9_-]+$/.test(publisher)) throw Error("Missing or invalid CWS_PUBLISHER_ID");
  const path = "/v2/publishers/" + publisher + "/items/" + ITEM;
  const headers = { Authorization: "Bearer " + token };
  return {
    status: () => jsonRequest(API + path + ":fetchStatus", { headers }, request),
    upload: (zip) => jsonRequest(API + "/upload" + path + ":upload", { method: "POST", headers: { ...headers, "Content-Type": "application/zip" }, body: zip }, request),
    publish: () => jsonRequest(API + path + ":publish", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ publishType: "DEFAULT_PUBLISH", skipReview: false, blockOnWarnings: true }) }, request)
  };
}
async function submit(client, status, version, zip, pause = sleep) {
  checkSubmission(status, version);
  const uploaded = await client.upload(zip);
  if (uploaded.itemId !== ITEM) throw Error("Unexpected upload item ID");
  if (uploaded.crxVersion && uploaded.crxVersion !== version) throw Error("Uploaded version mismatch");
  let state = uploaded.uploadState;
  for (let i = 0; ["IN_PROGRESS", "UPLOAD_IN_PROGRESS"].includes(state) && i < 24; i++) {
    await pause(5000);
    const current = await client.status();
    if (current.itemId !== ITEM || current.takenDown || current.warned || current.submittedItemRevisionStatus && !["REJECTED", "CANCELLED"].includes(current.submittedItemRevisionStatus.state)) throw Error("Store status changed during upload; inspect dashboard");
    state = current.lastAsyncUploadState;
  }
  if (state !== "SUCCEEDED") throw Error("Upload did not complete successfully; no publish request made");
  const result = await client.publish();
  if (result.itemId !== ITEM || !["PENDING_REVIEW", "PUBLISHED", "PUBLISHED_TO_TESTERS", "STAGED"].includes(result.state)) throw Error("Unexpected publish response; inspect dashboard before retrying");
  return result.state;
}
function summary(status, version) {
  return "Repository version: " + version + "\nPublished versions: " + (versions(status.publishedItemRevisionStatus).join(", ") || "none") + "\nSubmitted versions: " + (versions(status.submittedItemRevisionStatus).join(", ") || "none") + "\nSubmission state: " + (status.submittedItemRevisionStatus?.state || "none");
}
async function main() {
  const mode = process.env.CWS_MODE;
  const version = JSON.parse(readFileSync("extension/manifest.json", "utf8")).version;
  versionParts(version);
  if (!["status", "submit"].includes(mode)) throw Error("Invalid mode");
  if (mode === "submit" && process.env.CWS_CONFIRM_VERSION !== version) throw Error("Enter the exact manifest version to approve submission");
  if (!process.env.CWS_PRODUCTION_SERVICE_ACCOUNT_JSON || !process.env.CWS_PUBLISHER_ID) throw Error("Configure protected environment secret CWS_PRODUCTION_SERVICE_ACCOUNT_JSON and variable CWS_PUBLISHER_ID");
  const token = await tokenFor(process.env.CWS_PRODUCTION_SERVICE_ACCOUNT_JSON);
  const client = makeClient(process.env.CWS_PUBLISHER_ID, token);
  const status = await client.status();
  if (status.itemId !== ITEM) throw Error("Unexpected store item ID");
  let report = summary(status, version);
  if (mode === "submit") {
    const state = await submit(client, status, version, readFileSync(process.env.CWS_ZIP));
    report += "\nSubmission accepted: " + state + " (not necessarily live yet)";
  } else report += "\nRead-only check; no upload or publication attempted.";
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
}
if (require.main === module) main().catch(err => {
  // Avoid dumping request headers, credentials, or raw Google responses.
  console.error(err instanceof SyntaxError ? "Unexpected JSON response; inspect dashboard" : err.message);
  process.exitCode = 1;
});
module.exports = { ITEM, compare, checkSubmission, makeClient, submit };
