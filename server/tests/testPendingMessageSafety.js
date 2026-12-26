import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import mongoose from "mongoose";
import connectDB from "../src/db/connect.js";
import Conversation from "../src/models/Conversation.js";
import Message from "../src/models/Message.js";
import TimelineEvent from "../src/models/TimelineEvent.js";
import IdempotencyKey from "../src/models/IdempotencyKey.js";
import app from "../src/app.js";
import { getTodayDate } from "../src/services/validationService.js";
import { getOrCreateKey, claimOperation, markUnknown } from "../src/services/idempotencyService.js";
import { getTenantId } from "../src/services/conversationService.js";
import { processCustomerMessage } from "../src/services/conversationOrchestrator.js";

const key = "synthetic-" + randomUUID();
const tenantId = getTenantId(key);
const originalUrl = process.env.TMS_BASE_URL;
const ids = [];
let reads = 0, writes = 0;
const failedReads = new Set();
const eligibleReads = new Set();
const prepaidShipments = new Set();
const reattemptShipments = new Set();
const sentWrites = [];
let appServer;
const previousEnv = Object.fromEntries(["TMS_API_KEY", "OPS_ACCESS_TOKEN", "CUSTOMER_LINK_SECRET"].map(k => [k, process.env[k]]));
const mock = http.createServer((req, res) => {
    if (req.method === "GET") reads++;
    else writes++;
    const readFailed = failedReads.has(req.url);
    const endpoint = req.url.endsWith("/payment-mode") ? "/payment-mode" :
        req.url.endsWith("/reattempt") ? "/reattempt" : "";
    const shipmentPath = endpoint ? req.url.slice(0, -endpoint.length) : req.url;
    const confirmedMockWrite = req.method === "POST" && endpoint &&
        eligibleReads.has(shipmentPath) && !reattemptShipments.has(shipmentPath);
    if (confirmedMockWrite) {
        sentWrites.push({ endpoint, key: req.headers["idempotency-key"], shipmentPath });
        if (endpoint === "/payment-mode") prepaidShipments.add(shipmentPath);
        if (endpoint === "/reattempt") reattemptShipments.add(shipmentPath);
    }
    res.writeHead((req.method === "GET" && !readFailed) || confirmedMockWrite ? 200 : 503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
        status: reattemptShipments.has(shipmentPath) ? "REATTEMPT_SCHEDULED" :
            eligibleReads.has(shipmentPath) ? "NDR" : "RTO_CONFIRMED",
        payment_mode: prepaidShipments.has(shipmentPath) ? "PREPAID_PENDING" : "COD",
        opted_out: false
    }));
});
try {
    await connectDB();
    await new Promise(resolve => mock.listen(0, "127.0.0.1", resolve));
    process.env.TMS_BASE_URL = "http://127.0.0.1:" + mock.address().port;
    async function fixture(status, pendingAction = null) {
        const c = await Conversation.create({
            tenantId, awb: "TEST-" + randomUUID(), failureReason: "COD_NOT_READY",
            language: "en", status, pendingAction,
            metrics: { firstContactAt: new Date() }
        });
        ids.push(c._id);
        return c;
    }
    const operationId = randomUUID();
    const pending = await fixture("EXECUTING", { operationId, intent: "PREPAID", payload: {} });
    const receiptId = randomUUID();
    const reply = await processCustomerMessage({ conversationId: pending._id, text: "Is it done?", apiKey: key, clientMessageId: receiptId });
    const savedReceipt = await Message.findOne({ conversationId: pending._id, sender: "customer" }).lean();
    assert.equal(savedReceipt.clientMessageId, receiptId);
    const updated = await Conversation.findById(pending._id).lean();
    assert.equal(updated.status, "EXECUTING");
    assert.equal(updated.pendingAction.operationId, operationId);
    assert.equal(await Message.countDocuments({ conversationId: pending._id, sender: "customer" }), 1);
    assert.equal(await Message.countDocuments({ conversationId: pending._id, sender: "agent" }), 1);
    assert.match(reply.messages[0].text, /not confirmed/);
    assert.equal(updated.updatedAt.getTime(), pending.updatedAt.getTime());
    assert.equal(reads, 0);
    assert.equal(writes, 0);
    console.log("Pending message persistence and recovery timer: PASSED");
    const eta = await processCustomerMessage({ conversationId: pending._id, text: "When will my parcel arrive?", apiKey: key });
    const afterEta = await Conversation.findById(pending._id).lean();
    assert.match(eta.messages[0].text, /cannot confirm when/i);
    assert.match(eta.messages[0].text, /not confirmed/i);
    assert.equal(afterEta.pendingAction.operationId, operationId);
    assert.equal(afterEta.updatedAt.getTime(), pending.updatedAt.getTime());
    assert.equal(reads, 0);
    assert.equal(writes, 0);
    console.log("Pending payment ETA clarification without a new TMS action: PASSED");

    const returned = await fixture("ACTIVE");
    const rejected = await processCustomerMessage({ conversationId: returned._id, text: "I want delivery tomorrow", apiKey: key });
    const after = await Conversation.findById(returned._id).lean();
    assert.equal(after.status, "HUMAN_HANDOFF");
    assert.equal(after.humanTakeover, true);
    assert.match(rejected.messages[0].text, /return process/);
    assert.equal(reads, 1);
    assert.equal(writes, 0);
    console.log("RTO guard and no TMS write: PASSED");

    const outage = await fixture("COLLECTING_DETAILS");
    await Conversation.updateOne({ _id: outage._id }, { $set: { activeIntent: "REATTEMPT" } });
    failedReads.add("/v1/shipments/" + outage.awb);
    const beforeReads = reads;
    const normal = await processCustomerMessage({ conversationId: outage._id, text: "hello", apiKey: key });
    assert.match(normal.messages[0].text, /Which day|Today's delivery booking has closed/i);
    assert.equal(reads, beforeReads + 1);
    const next = await processCustomerMessage({ conversationId: outage._id, text: "hello", apiKey: key });
    assert.match(next.messages[0].text, /Which day|Today's delivery booking has closed/i);
    assert.equal(reads, beforeReads + 1);
    assert.equal(writes, 0);
    console.log("Chat during full TMS read outage (no extra retry on next turn): PASSED");

    const approvedOperation = randomUUID();
    await Conversation.updateOne({ _id: outage._id }, { $set: {
        status: "AWAITING_CONFIRMATION", activeIntent: "PREPAID",
        pendingAction: { operationId: approvedOperation, intent: "PREPAID", payload: {}, createdAt: new Date() }
    } });
    const denied = await processCustomerMessage({ conversationId: outage._id, text: "yes", apiKey: key });
    assert.match(denied.messages[0].text, /No change was sent/i);
    const afterOutage = await Conversation.findById(outage._id).lean();
    assert.equal(afterOutage.status, "HUMAN_HANDOFF");
    assert.equal(afterOutage.writeBackStatus, "SKIPPED");
    assert.equal(reads, beforeReads + 4); // 1 optional read + 3 strict approval reads
    assert.equal(writes, 0);
    console.log("Confirmed action still blocked when current shipment cannot be verified: PASSED");

    // Test the actual HTTP operator endpoint, rather than updating owner directly.
    process.env.TMS_API_KEY = key;
    process.env.OPS_ACCESS_TOKEN = randomUUID();
    process.env.CUSTOMER_LINK_SECRET = randomUUID();
    await new Promise(resolve => { appServer = app.listen(0, "127.0.0.1", resolve); });
    const base = "http://127.0.0.1:" + appServer.address().port;
    async function transfer(id, owner) {
        return fetch(base + "/api/ops/conversations/" + id + "/takeover", {
            method: "POST",
            headers: { Authorization: "Bearer " + process.env.OPS_ACCESS_TOKEN, "Content-Type": "application/json" },
            body: JSON.stringify({ owner })
        });
    }
    const unconfirmed = await fixture("HUMAN_HANDOFF", {
        operationId: randomUUID(), intent: "REATTEMPT", payload: {}, createdAt: new Date()
    });
    await Conversation.updateOne({ _id: unconfirmed._id }, { $set: { humanTakeover: true } });
    const resumed = await transfer(unconfirmed._id, "ai");
    assert.equal(resumed.status, 200);
    const resumedBody = await resumed.json();
    assert.equal(resumedBody.owner, "ai");
    const afterResume = await Conversation.findById(unconfirmed._id).lean();
    assert.equal(afterResume.pendingAction, null);
    assert.equal(afterResume.status, "ACTIVE");
    assert.ok(afterResume.reminderCycleStartedAt);
    const resumedOutage = await transfer(outage._id, "ai");
    assert.equal(resumedOutage.status, 200);
    await resumedOutage.json();
    console.log("Real human-to-AI resume: unconfirmed proposal and preflight outage: PASSED");
    const returnedResume = await transfer(returned._id, "ai");
    assert.equal(returnedResume.status, 409);
    assert.match((await returnedResume.json()).message, /return process/i);
    console.log("AI resume blocked for verified returned shipment: PASSED");

    const unknownId = randomUUID();
    const uncertain = await fixture("HUMAN_HANDOFF", {
        operationId: unknownId, intent: "PREPAID", payload: {}, createdAt: new Date()
    });
    await Conversation.updateOne({ _id: uncertain._id }, { $set: { humanTakeover: true } });
    const op = await getOrCreateKey({
        apiKey: key, operationId: unknownId, awb: uncertain.awb,
        endpoint: "/v1/shipments/" + uncertain.awb + "/payment-mode", payload: { mode: "prepaid" }
    });
    await claimOperation(op.key);
    await markUnknown(op.key);
    const blocked = await transfer(uncertain._id, "ai");
    assert.equal(blocked.status, 409);
    assert.match((await blocked.json()).message, /reconciled/i);
    const humanStay = await transfer(uncertain._id, "human");
    assert.equal(humanStay.status, 200);
    await humanStay.json();
    const stillUncertain = await Conversation.findById(uncertain._id).lean();
    assert.equal(stillUncertain.pendingAction.operationId, unknownId);
    assert.equal(stillUncertain.humanTakeover, true);
    assert.equal(writes, 0);
    assert.equal(reads, beforeReads + 4);
    console.log("Actual uncertain write stays protected; human desk remains available: PASSED");

    const receiptChat = await fixture("HUMAN_HANDOFF");
    await Conversation.updateOne({ _id: receiptChat._id }, { $set: { humanTakeover: true } });
    const operatorReceiptId = randomUUID();
    const operatorResponse = await fetch(base + "/api/ops/conversations/" + receiptChat._id + "/messages", {
        method: "POST", headers: { Authorization: "Bearer " + process.env.OPS_ACCESS_TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Hello from the desk", clientMessageId: operatorReceiptId })
    });
    assert.equal(operatorResponse.status, 200);
    const operatorChat = await operatorResponse.json();
    assert.ok(operatorChat.messages.some(m => m.role === "operator" && m.clientMessageId === operatorReceiptId));
    const customerReceiptId = randomUUID();
    const customerURL = base + "/api/customer/conversations/" + encodeURIComponent(operatorChat.customerToken);
    const customerResponse = await fetch(customerURL + "/messages", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Flat 41, Sector 10, pincode 226010", clientMessageId: customerReceiptId })
    });
    assert.equal(customerResponse.status, 200);
    const polled = await fetch(customerURL);
    assert.equal(polled.status, 200);
    const customerChat = await polled.json();
    const addressReceipt = customerChat.messages.find(m => m.clientMessageId === customerReceiptId);
    assert.equal(addressReceipt.role, "customer");
    assert.equal(addressReceipt.text, "[PRIVATE_ADDRESS_FIELD]");
    assert.ok(customerChat.messages.some(m => m.clientMessageId === operatorReceiptId));
    assert.equal(writes, 0);
    assert.equal(reads, beforeReads + 4);
    console.log("Customer and operator receipt IDs survive polling; address remains masked: PASSED");

    const healthy = await fixture("AWAITING_CONFIRMATION", {
        operationId: randomUUID(), intent: "PREPAID", payload: {}, createdAt: new Date()
    });
    eligibleReads.add("/v1/shipments/" + healthy.awb);
    const successful = await processCustomerMessage({ conversationId: healthy._id, text: "yes", apiKey: key });
    const afterHealthy = await Conversation.findById(healthy._id).lean();
    assert.equal(afterHealthy.status, "RESOLVED");
    assert.equal(afterHealthy.writeBackStatus, "SYNCED");
    assert.equal(afterHealthy.outcome.type, "SWITCH_PREPAID");
    assert.equal(writes, 1);
    assert.ok(successful.messages[0].text);
    console.log("Prepaid conversion with healthy mock TMS: one successful write: PASSED");

    // Customer has requested two actions. Simulate a safe validated slot draft even
    // on Saturdays/Sundays; no AI call and no dependency on today's hour.
    const nextDate = new Date(getTodayDate() + "T00:00:00Z");
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    if (nextDate.getUTCDay() === 0) nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    const draft = { date: nextDate.toISOString().slice(0, 10), slot: "morning" };
    const firstId = randomUUID();
    const both = await fixture("AWAITING_CONFIRMATION", {
        operationId: firstId, intent: "PREPAID", payload: {}, createdAt: new Date()
    });
    const bothPath = "/v1/shipments/" + both.awb;
    eligibleReads.add(bothPath);
    await Conversation.updateOne({ _id: both._id }, { $set: {
        activeIntent: "PREPAID",
        collectedData: { followUpIntent: "REATTEMPT", followUpDeliveryDraft: draft }
    } });
    const firstResult = await processCustomerMessage({ conversationId: both._id, text: "yes", apiKey: key });
    const afterFirst = await Conversation.findById(both._id).lean();
    assert.equal(afterFirst.status, "AWAITING_CONFIRMATION");
    assert.equal(afterFirst.outcome.type, "SWITCH_PREPAID");
    assert.equal(afterFirst.metrics.resolvedAt, null);
    assert.equal(afterFirst.pendingAction.intent, "REATTEMPT");
    assert.notEqual(afterFirst.pendingAction.operationId, firstId);
    assert.equal(afterFirst.pendingAction.payload.date, draft.date);
    assert.match(firstResult.messages[0].text, /Shall I now schedule delivery/);
    assert.equal(await TimelineEvent.countDocuments({ conversationId: both._id, type: "CONVERSATION_RESOLVED" }), 0);
    assert.equal(sentWrites.filter(x => x.shipmentPath === bothPath).length, 1);
    assert.equal(prepaidShipments.has(bothPath), true);
    assert.equal(reattemptShipments.has(bothPath), false);
    console.log("Mixed request: prepaid succeeds; new unapproved delivery proposal remains open: PASSED");
    const repeatedPayment = await processCustomerMessage({ conversationId: both._id, text: "I also want to pay online", apiKey: key });
    const afterRepeat = await Conversation.findById(both._id).lean();
    assert.match(repeatedPayment.messages[0].text, /already accepted/);
    assert.equal(afterRepeat.pendingAction.operationId, afterFirst.pendingAction.operationId);
    assert.equal(sentWrites.filter(x => x.shipmentPath === bothPath).length, 1);
    console.log("Repeated prepaid request does not replace delivery proposal or write again: PASSED");

    // Sending a second confirmation executes only the new slot operation.
    const final = await processCustomerMessage({ conversationId: both._id, text: "yes", apiKey: key });
    const afterBoth = await Conversation.findById(both._id).lean();
    assert.equal(afterBoth.status, "RESOLVED");
    assert.equal(afterBoth.outcome.type, "RESCHEDULE_SLOT");
    assert.equal(afterBoth.outcome.date, draft.date);
    assert.ok(afterBoth.metrics.resolvedAt);
    assert.equal(afterBoth.pendingAction, null);
    assert.match(final.messages[0].text, /delivery has been scheduled/);
    const ownWrites = sentWrites.filter(x => x.shipmentPath === bothPath);
    assert.deepEqual(ownWrites.map(x => x.endpoint), ["/payment-mode", "/reattempt"]);
    assert.ok(ownWrites[0].key && ownWrites[1].key && ownWrites[0].key !== ownWrites[1].key);
    assert.equal(await TimelineEvent.countDocuments({ conversationId: both._id, type: "TMS_WRITEBACK_SUCCESS" }), 2);
    assert.equal(await TimelineEvent.countDocuments({ conversationId: both._id, type: "CONVERSATION_RESOLVED" }), 1);
    assert.equal(prepaidShipments.has(bothPath), true);
    assert.equal(reattemptShipments.has(bothPath), true);
    console.log("Mixed request: separate confirmation, two distinct idempotent writes, final resolution: PASSED");
} catch (error) {
    console.error("Test failed:", error.message);
    process.exitCode = 1;
} finally {
    if (ids.length && mongoose.connection.readyState === 1) {
        await Message.deleteMany({ conversationId: { $in: ids } });
        await TimelineEvent.deleteMany({ conversationId: { $in: ids } });
        await Conversation.deleteMany({ _id: { $in: ids }, tenantId });
    }
    if (mongoose.connection.readyState === 1) await IdempotencyKey.deleteMany({ tenantId });
    if (appServer?.listening) await new Promise(resolve => appServer.close(resolve));
    for (const [k, v] of Object.entries(previousEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    if (mock.listening) await new Promise(resolve => mock.close(resolve));
    if (originalUrl === undefined) delete process.env.TMS_BASE_URL;
    else process.env.TMS_BASE_URL = originalUrl;
    await mongoose.disconnect();
}
