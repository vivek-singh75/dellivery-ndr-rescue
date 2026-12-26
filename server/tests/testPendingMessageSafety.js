import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import mongoose from "mongoose";
import connectDB from "../src/db/connect.js";
import Conversation from "../src/models/Conversation.js";
import Message from "../src/models/Message.js";
import TimelineEvent from "../src/models/TimelineEvent.js";
import { getTenantId } from "../src/services/conversationService.js";
import { processCustomerMessage } from "../src/services/conversationOrchestrator.js";

const key = "synthetic-" + randomUUID();
const tenantId = getTenantId(key);
const originalUrl = process.env.TMS_BASE_URL;
const ids = [];
let reads = 0, writes = 0;
const mock = http.createServer((req, res) => {
    if (req.method === "GET") reads++;
    else writes++;
    res.writeHead(req.method === "GET" ? 200 : 500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "RTO_CONFIRMED", opted_out: false }));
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
    const reply = await processCustomerMessage({ conversationId: pending._id, text: "Is it done?", apiKey: key });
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
} catch (error) {
    console.error("Test failed:", error.message);
    process.exitCode = 1;
} finally {
    if (ids.length && mongoose.connection.readyState === 1) {
        await Message.deleteMany({ conversationId: { $in: ids } });
        await TimelineEvent.deleteMany({ conversationId: { $in: ids } });
        await Conversation.deleteMany({ _id: { $in: ids }, tenantId });
    }
    if (mock.listening) await new Promise(resolve => mock.close(resolve));
    if (originalUrl === undefined) delete process.env.TMS_BASE_URL;
    else process.env.TMS_BASE_URL = originalUrl;
    await mongoose.disconnect();
}
