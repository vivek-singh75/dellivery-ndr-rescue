import "dotenv/config";
import assert from "node:assert/strict";
import { createConversationState, setPendingAction } from "../src/agent/conversationState.js";
import { processCustomerMessage } from "../src/agent/agentService.js";
import { getTodayDate } from "../src/services/validationService.js";

let calls = 0;
const generate = async () => { calls++; throw new Error("Unexpected AI call"); };
const date = new Date(getTodayDate() + "T00:00:00Z");
date.setUTCDate(date.getUTCDate() + 1);
if (date.getUTCDay() === 0) date.setUTCDate(date.getUTCDate() + 1);
const state = setPendingAction(createConversationState({
    awb: "TEST-MULTI", reasonCode: "CUSTOMER_NOT_REACHABLE", language: "en"
}), {
    intent: "REATTEMPT",
    payload: { date: date.toISOString().slice(0, 10), slot: "morning" }
});
const first = await processCustomerMessage({
    state, text: "yes also i want to pay online", generate
});
assert.equal(first.action, null);
assert.equal(first.state.pendingAction.intent, "REATTEMPT");
assert.equal(first.state.pendingAction.operationId, state.pendingAction.operationId);
assert.match(first.reply, /one action at a time/i);
const confirm = await processCustomerMessage({ state: first.state, text: "yes", generate });
assert.equal(confirm.action.intent, "REATTEMPT");
assert.equal(confirm.action.operationId, state.pendingAction.operationId);
const change = await processCustomerMessage({ state: first.state, text: "change request", generate });
assert.equal(change.action, null);
assert.equal(change.state.pendingAction, null);
assert.equal(change.state.status, "ACTIVE");
assert.equal(calls, 0);
console.log("Multi-intent confirmation protection: PASSED");
console.log("Original operation ID preserved: PASSED");
console.log("Explicit change request protection: PASSED");
console.log("AI calls:", calls);
