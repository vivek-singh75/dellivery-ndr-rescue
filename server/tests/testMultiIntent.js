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
const reported = await processCustomerMessage({
    state: fresh, text: "aaj saam me krdo aur ha mujhe payment online krna hai", generate
});
assert.equal(reported.action, null);
assert.equal(reported.state.pendingAction, null);
assert.equal(reported.state.collectedData.actionChoicePending, true);
assert.match(reported.reply, /DELIVERY.*PREPAID/);
console.log("Exact payment-online word order and saam spelling: PASSED");
const overnight = setPendingAction(fresh, {
    intent: "REATTEMPT", payload: { date: "2026-12-25", slot: "evening" }
});
overnight.pendingAction.createdAt = new Date(Date.now() - 20 * 60 * 60 * 1000);
const overnightMixed = await processCustomerMessage({
    state: overnight, text: "hhaa krdo aur paymnet mode prepaid kro", generate
});
assert.equal(overnightMixed.action, null);
assert.equal(overnightMixed.state.pendingAction, null);
assert.equal(overnightMixed.state.collectedData.actionChoicePending, true);
assert.equal(overnightMixed.state.collectedData.mixedDeliveryDraft, null);
assert.match(overnightMixed.reply, /expire/);
const overnightYes = await processCustomerMessage({ state: overnightMixed.state, text: "haa kro", generate });
assert.equal(overnightYes.action, null);
assert.equal(overnightYes.state.pendingAction, null);
const overnightChoice = await processCustomerMessage({ state: overnightMixed.state, text: "PREPAID", generate });
assert.equal(overnightChoice.state.pendingAction.intent, "PREPAID");
assert.equal(overnightChoice.state.collectedData.followUpIntent, "REATTEMPT");
assert.equal(overnightChoice.state.collectedData.followUpDeliveryDraft, null);
const overnightApproval = await processCustomerMessage({ state: overnight, text: "hhaa krdo", generate });
assert.equal(overnightApproval.action, null);
assert.equal(overnightApproval.state.pendingAction, null);
assert.equal(overnightApproval.state.activeIntent, "REATTEMPT");
const expiredChoice = await processCustomerMessage({
    state: { ...overnight, collectedData: { ...overnight.collectedData, prepaidFirstChoicePending: true } },
    text: "PREPAID FIRST", generate
});
assert.equal(expiredChoice.state.pendingAction.intent, "PREPAID");
assert.equal(expiredChoice.state.collectedData.followUpIntent, "REATTEMPT");
assert.equal(expiredChoice.state.collectedData.followUpDeliveryDraft, null);
const noPendingMixed = await processCustomerMessage({
    state: { ...fresh, status: "COLLECTING_DETAILS", activeIntent: "REATTEMPT" },
    text: "hhaa krdo aur paymnet mode prepaid kro", generate
});
assert.equal(noPendingMixed.state.collectedData.actionChoicePending, true);
assert.equal(noPendingMixed.action, null);
console.log("Overnight expired proposal and prepaid continuation: PASSED");
// Reproduce the first half of the transcript at 11:13 PM IST.
const RealDate = globalThis.Date;
let fixed = RealDate.parse("2026-12-25T17:43:00Z");
globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
};
try {
    let night = { ...fresh, status: "COLLECTING_DETAILS", activeIntent: "REATTEMPT" };
    for (const text of ["11 bje raat ko", "Aaj 11 bje raat ka krdo tab 🫩", "Aaj 11 bje raat ko", "Aaj", "Raat me"]) {
        const response = await processCustomerMessage({ state: night, text, generate });
        assert.equal(response.action, null);
        assert.equal(response.state.pendingAction, null);
        assert.equal(response.state.status, "COLLECTING_DETAILS");
        assert.match(response.reply, /booking band|raat ki delivery book nahi ho sakti/);
        assert.doesNotMatch(response.reply, /schedule kar doon/);
        night = response.state;
    }
    fixed = RealDate.parse("2026-12-26T12:22:00Z"); // 5:52 PM IST
    const late = await processCustomerMessage({ state: fresh,
        text: "aaj saam me krdo aur ha mujhe payment online krna hai", generate });
    assert.equal(late.action, null);
    assert.equal(late.state.collectedData.mixedDeliveryDraft, null);
    assert.match(late.reply, /booking band/);
} finally { globalThis.Date = RealDate; }
console.log("Exact late-night conversation and same-day cutoff: PASSED");
const ambiguousYes = await processCustomerMessage({ state: mixed.state, text: "haa", generate });
assert.equal(ambiguousYes.action, null);
assert.equal(ambiguousYes.state.pendingAction, null);
assert.equal(ambiguousYes.state.collectedData.actionChoicePending, true);
const prepaidChoice = await processCustomerMessage({ state: mixed.state, text: "PREPAID", generate });
assert.equal(prepaidChoice.action, null);
assert.equal(prepaidChoice.state.pendingAction.intent, "PREPAID");
assert.equal(prepaidChoice.state.collectedData.actionChoicePending, undefined);
assert.equal(prepaidChoice.state.collectedData.followUpIntent, "REATTEMPT");
assert.match(prepaidChoice.reply, /reschedule nahi hogi/);
const acceptedPrepaid = await processCustomerMessage({ state: prepaidChoice.state, text: "haa", generate });
assert.equal(acceptedPrepaid.action.intent, "PREPAID");
assert.equal(acceptedPrepaid.state.collectedData.followUpIntent, "REATTEMPT");
const onlyPrepaid = await processCustomerMessage({ state: mixed.state, text: "PREPAID ONLY", generate });
assert.equal(onlyPrepaid.state.pendingAction.intent, "PREPAID");
assert.equal(onlyPrepaid.state.collectedData.followUpIntent, undefined);
const firstPayment = await processCustomerMessage({ state: first.state, text: "PREPAID FIRST", generate });
assert.equal(firstPayment.action, null);
assert.equal(firstPayment.state.pendingAction.intent, "PREPAID");
assert.notEqual(firstPayment.state.pendingAction.operationId, state.pendingAction.operationId);
assert.equal(firstPayment.state.collectedData.followUpDeliveryDraft.date, state.pendingAction.payload.date);
const laterSlot = await processCustomerMessage({
    state: onlyPrepaid.state, text: "yes also deliver tomorrow morning", generate
});
assert.equal(laterSlot.action, null);
assert.equal(laterSlot.state.pendingAction.operationId, onlyPrepaid.state.pendingAction.operationId);
assert.equal(laterSlot.state.collectedData.followUpIntent, "REATTEMPT");
console.log("Prepaid-first continuation and standalone prepaid isolation: PASSED");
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
// Reproduce the live multi-turn case: the date was collected before the slot.
const collectedDate = date.toISOString().slice(0, 10);
const withDate = {
    ...fresh, activeIntent: "REATTEMPT", status: "COLLECTING_DETAILS",
    collectedData: { ...fresh.collectedData, date: collectedDate, slot: null }
};
const collectedMixed = await processCustomerMessage({
    state: withDate, text: "subah kaa krdo aur haa paymernt ko prepaid kro", generate
});
assert.equal(collectedMixed.state.collectedData.actionChoicePending, true);
assert.equal(collectedMixed.action, null);
assert.equal(collectedMixed.state.pendingAction, null);
assert.deepEqual(collectedMixed.state.collectedData.mixedDeliveryDraft, {
    date: collectedDate, slot: "morning"
});
const commaChoice = await processCustomerMessage({
    state: collectedMixed.state, text: "PREPAID,", generate
});
assert.equal(commaChoice.action, null);
assert.equal(commaChoice.state.pendingAction.intent, "PREPAID");
assert.deepEqual(commaChoice.state.collectedData.followUpDeliveryDraft, {
    date: collectedDate, slot: "morning"
});
const colloquial = await processCustomerMessage({
    state: commaChoice.state, text: "haaa kro", generate
});
assert.equal(colloquial.action.intent, "PREPAID");
assert.equal(colloquial.action.operationId, commaChoice.state.pendingAction.operationId);
assert.equal(colloquial.state.collectedData.followUpIntent, "REATTEMPT");
// The executor will create a fresh delivery confirmation after prepaid succeeds.
const futureDelivery = setPendingAction({
    ...fresh, activeIntent: "REATTEMPT"
}, { intent: "REATTEMPT", payload: { date: collectedDate, slot: "morning" } });
for (const text of ["ha krdo", "haa bhai krdo", "haaa kro"]) {
    const ok = await processCustomerMessage({ state: futureDelivery, text, generate });
    assert.equal(ok.action.intent, "REATTEMPT");
    assert.equal(ok.action.operationId, futureDelivery.pendingAction.operationId);
}
const notAnApproval = await processCustomerMessage({
    state: futureDelivery, text: "ha krdo aur prepaid kro", generate
});
assert.equal(notAnApproval.action, null);
assert.equal(notAnApproval.state.pendingAction.operationId, futureDelivery.pendingAction.operationId);
const pendingChoiceComma = await processCustomerMessage({
    state: first.state, text: "PREPAID FIRST,", generate
});
assert.equal(pendingChoiceComma.action, null);
assert.equal(pendingChoiceComma.state.pendingAction.intent, "PREPAID");
// No stale date reuse when a date is expired or the current request is ambiguous.
for (const state of [
    { ...withDate, collectedData: { ...withDate.collectedData, date: "2020-01-01" } },
    withDate
]) {
    const text = state === withDate
        ? "next monday subah aur prepaid kro"
        : "subah kaa krdo aur haa paymernt ko prepaid kro";
    const uncertain = await processCustomerMessage({ state, text, generate });
    assert.equal(uncertain.action, null);
    assert.equal(uncertain.state.pendingAction, null);
    assert.equal(uncertain.state.collectedData.mixedDeliveryDraft, null);
}
console.log("Collected date, punctuation, and exact informal approvals: PASSED");
console.log("First-message mixed request protection: PASSED");
console.log("Ambiguous approval blocked until explicit selection: PASSED");
console.log("Separate delivery and prepaid choices: PASSED");
console.log("Pending prepaid ID preserved: PASSED");
assert.equal(calls, 0);
console.log("Multi-intent confirmation protection: PASSED");
console.log("Original operation ID preserved: PASSED");
console.log("Explicit change request protection: PASSED");
console.log("AI calls:", calls);
