const test = require("node:test");
const assert = require("node:assert/strict");
const { ITEM, compare, checkSubmission, makeClient, submit } = require("./chrome-publish");
const published = { itemId: ITEM, publishedItemRevisionStatus: { distributionChannels: [{ crxVersion: "1.6.0" }] } };

test("numeric comparison, equal versions and invalid inputs", () => {
  assert.equal(compare("1.10.0", "1.9"), 1);
  assert.equal(compare("1.6", "1.6.0"), 0);
  assert.throws(() => compare("1.06", "1.6"));
  assert.throws(() => checkSubmission(published, "1.6.0"));
  assert.doesNotThrow(() => checkSubmission(published, "1.6.1"));
});
test("blocks pending review, policy issues, missing version and overlapping uploads", () => {
  for (const status of [{...published, warned:true}, {...published, itemId:"wrong"}, {itemId:ITEM}, {...published, lastAsyncUploadState:"IN_PROGRESS"}, {...published, submittedItemRevisionStatus:{state:"PENDING_REVIEW"}}]) {
    assert.throws(() => checkSubmission(status, "1.6.1"));
  }
});
test("submits only after successful upload; bounded asynchronous polling", async () => {
  const calls = [];
  const client = { upload: async () => { calls.push("upload"); return {itemId:ITEM, uploadState:"IN_PROGRESS"}; }, status: async () => ({...published, lastAsyncUploadState:"SUCCEEDED"}), publish: async () => {calls.push("publish"); return {itemId:ITEM,state:"PENDING_REVIEW"};} };
  assert.equal(await submit(client,published,"1.6.1",Buffer.from("zip"),async()=>{}),"PENDING_REVIEW");
  assert.deepEqual(calls,["upload","publish"]);
  client.status = async () => ({...published,lastAsyncUploadState:"FAILED"});
  await assert.rejects(submit(client,published,"1.6.1",Buffer.from("zip"),async()=>{}));
  assert.deepEqual(calls,["upload","publish","upload"]);
  client.status = async () => ({...published,lastAsyncUploadState:"IN_PROGRESS"});
  await assert.rejects(submit(client,published,"1.6.1",Buffer.from("zip"),async()=>{}));
  assert.deepEqual(calls,["upload","publish","upload","upload"]);
});
test("API uses fixed item, upload endpoint and does not skip review", async () => {
  const calls = [];
  const client = makeClient("publisher123","fake",async(url,options)=>{ calls.push({url,options}); return {ok:true,json:async()=>({})}; });
  await client.status(); await client.upload(Buffer.from("zip")); await client.publish();
  assert.match(calls[0].url,/\/v2\/publishers\/publisher123\/items\/.+:fetchStatus$/);
  assert.match(calls[1].url,/\/upload\/v2\/publishers\/publisher123\/items\/.+:upload$/);
  assert.deepEqual(JSON.parse(calls[2].options.body),{publishType:"DEFAULT_PUBLISH",skipReview:false,blockOnWarnings:true});
});


test("workflow exports the protected secret under the exact key consumed by the script", () => {
  const { readFileSync } = require("node:fs");
  const { resolve } = require("node:path");
  const workflow = readFileSync(resolve(__dirname, "../.github/workflows/chrome-store.yml"), "utf8");
  const source = readFileSync(resolve(__dirname, "chrome-publish.js"), "utf8");
  assert.ok(workflow.includes("environment: chrome-store-production"));
  assert.ok(workflow.includes("CWS_PRODUCTION_SERVICE_ACCOUNT_JSON: " + "$" + "{{ secrets.CWS_PRODUCTION_SERVICE_ACCOUNT_JSON }}"));
  assert.ok(source.includes("process.env.CWS_PRODUCTION_SERVICE_ACCOUNT_JSON"));
  assert.ok(!workflow.includes("CWS_SERVICE_ACCOUNT_JSON:"));
});
