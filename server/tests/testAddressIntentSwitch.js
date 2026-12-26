import "dotenv/config";
import assert from "node:assert/strict";
import { createConversationState, STATUS, setPendingAction } from "../src/agent/conversationState.js";
import { processCustomerMessage } from "../src/agent/agentService.js";

let calls = 0;
const never = async () => { calls++; throw new Error("Unexpected AI call"); };
const shipment = { address: { city: "Lucknow" } };
const send = (state, text, overrides = {}) => processCustomerMessage({
    state, text, shipment, generate: never, checkServiceability: async () => true, ...overrides
});

const fresh = createConversationState({ awb: "TEST-ADDRESS-SWITCH", reasonCode: "ADDRESS_ISSUE", language: "hinglish" });
const collecting = { ...fresh, activeIntent: "ADDRESS_UPDATE", status: STATUS.COLLECTING_DETAILS,
    collectedData: { ...fresh.collectedData, address: {
        line1: "Flat 302", landmark: "SBI ATM", city: "Lucknow", pincode: null
    } } };
const pending = setPendingAction(collecting, { intent: "ADDRESS_UPDATE", payload: {
    line1: "Flat 302", landmark: "SBI ATM", city: "Lucknow", pincode: "226010"
} });
const taken = await send(collecting, "mujhe agent se baat krwado");
assert.equal(taken.state.status, STATUS.HUMAN_HANDOFF);
assert.equal(taken.state.handoffReason, "CUSTOMER_REQUESTED_HANDOFF");
assert.equal(taken.state.activeIntent, null);
assert.equal(taken.action, null);
const stillHuman = await send(taken.state, "order nhi chahiye");
assert.equal(stillHuman.action, null);
assert.equal(stillHuman.state.status, STATUS.HUMAN_HANDOFF);
// Mirrors the ownership route when the NDR desk safely returns control to AI.
const resumed = { ...taken.state, status: STATUS.ACTIVE, activeIntent: null, pendingAction: null, collectedData: {} };
for (const state of [collecting, pending, resumed]) {
    for (const phrase of ["order nhi chahiye", "mujhe order nhi chaiye ab", "nhi mujhe order nhi chahiye ab",
        "mujhe order nahi chahiye", "order nahi lena", "cancel my order", "I don't want the parcel",
        "मुझे ऑर्डर नहीं चाहिए", "எனக்கு இந்த பார்சல் வேண்டாம்", "return krdo"]) {
        const proposed = await send(state, phrase);
        assert.equal(proposed.action, null, phrase);
        assert.equal(proposed.state.activeIntent, "RTO", phrase);
        assert.equal(proposed.state.pendingAction.intent, "RTO", phrase);
        assert.equal(proposed.state.status, STATUS.AWAITING_CONFIRMATION, phrase);
        assert.equal(proposed.state.collectedData.address.line1, null);
        if (state.pendingAction) assert.notEqual(proposed.state.pendingAction.operationId, state.pendingAction.operationId);
        const approval = await send(proposed.state, "haa krdo");
        assert.equal(approval.action.intent, "RTO", phrase);
        assert.equal(approval.action.operationId, proposed.state.pendingAction.operationId);
    }
}
console.log("Address collection, pending address, and resumed AI: separate RTO confirmation PASSED");

const denied = await send({ ...collecting, brandConfig: { allowedActions: ["ADDRESS_UPDATE"] } }, "order nhi chahiye");
assert.equal(denied.state.status, STATUS.HUMAN_HANDOFF);
assert.equal(denied.action, null);
assert.equal(denied.state.pendingAction, null);
const conditional = await send(collecting, "discount do to order le lunga");
assert.equal(conditional.action, null);
assert.equal(conditional.state.pendingAction, null);
const unclear = await send(pending, "nhi chahiye");
assert.equal(unclear.action, null);
assert.equal(unclear.state.pendingAction, null);
assert.equal(unclear.state.status, STATUS.ACTIVE);
const realAddress = await send(collecting, "226010");
assert.equal(realAddress.state.pendingAction.intent, "ADDRESS_UPDATE");
assert.equal(realAddress.action, null);
const addressApproval = await send(realAddress.state, "haa krdo");
assert.equal(addressApproval.action.intent, "ADDRESS_UPDATE");
assert.equal(calls, 0);
console.log("Human ownership, brand permission, discount, ambiguity and normal address safety: PASSED");
console.log("AI calls:", calls);
