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
// Mixed intents in the first turn, with no existing confirmation.
const fresh = createConversationState({
    awb: "TEST-MIXED-FIRST", reasonCode: "CUSTOMER_NOT_REACHABLE", language: "hinglish"
});
const mixed = await processCustomerMessage({
    state: fresh, text: "aaj sam kaa krdo aur ha mai prepaid payment krna chah rha", generate
});
assert.equal(mixed.action, null);
assert.equal(mixed.state.pendingAction, null);
assert.equal(mixed.state.collectedData.actionChoicePending, true);
assert.match(mixed.reply, /DELIVERY.*PREPAID/);
const ambiguousYes = await processCustomerMessage({ state: mixed.state, text: "haa", generate });
assert.equal(ambiguousYes.action, null);
assert.equal(ambiguousYes.state.pendingAction, null);
assert.equal(ambiguousYes.state.collectedData.actionChoicePending, true);
const prepaidChoice = await processCustomerMessage({ state: mixed.state, text: "PREPAID", generate });
assert.equal(prepaidChoice.action, null);
assert.equal(prepaidChoice.state.pendingAction.intent, "PREPAID");
assert.equal(prepaidChoice.state.collectedData.actionChoicePending, undefined);
assert.match(prepaidChoice.reply, /reschedule nahi hogi/);
const acceptedPrepaid = await processCustomerMessage({ state: prepaidChoice.state, text: "haa", generate });
assert.equal(acceptedPrepaid.action.intent, "PREPAID");
const deliveryChoice = await processCustomerMessage({ state: mixed.state, text: "DELIVERY", generate });
assert.equal(deliveryChoice.action, null);
assert.equal(deliveryChoice.state.pendingAction, null);
assert.equal(deliveryChoice.state.activeIntent, "REATTEMPT");
assert.equal(deliveryChoice.state.collectedData.actionChoicePending, undefined);
const eng = await processCustomerMessage({
    state: createConversationState({awb:"TEST-EN",reasonCode:"COD_NOT_READY",language:"en"}),
    text: "Deliver tomorrow morning and I want to pay online", generate
});
assert.equal(eng.state.collectedData.actionChoicePending, true);
assert.equal(eng.action, null);
const pendingPrepaidMixed = await processCustomerMessage({
    state: prepaidChoice.state, text: "aaj shaam delivery aur prepaid chahiye", generate
});
assert.equal(pendingPrepaidMixed.action, null);
assert.equal(pendingPrepaidMixed.state.pendingAction.operationId, prepaidChoice.state.pendingAction.operationId);
const stale = await processCustomerMessage({
    state: { ...fresh, status: "COLLECTING_DETAILS", activeIntent: "REATTEMPT",
        collectedData: { ...fresh.collectedData, date: "2020-01-01", slot: "morning" } },
    text: "hello", generate
});
assert.equal(stale.action, null);
assert.equal(stale.state.collectedData.date, null);
assert.equal(stale.state.collectedData.slot, null);
assert.doesNotMatch(stale.reply, /Is date par delivery available nahi hai/i);
console.log("Greeting with stale collected date: PASSED");
console.log("First-message mixed request protection: PASSED");
console.log("Ambiguous approval blocked until explicit selection: PASSED");
console.log("Separate delivery and prepaid choices: PASSED");
console.log("Pending prepaid ID preserved: PASSED");
assert.equal(calls, 0);
console.log("Multi-intent confirmation protection: PASSED");
console.log("Original operation ID preserved: PASSED");
console.log("Explicit change request protection: PASSED");
console.log("AI calls:", calls);
