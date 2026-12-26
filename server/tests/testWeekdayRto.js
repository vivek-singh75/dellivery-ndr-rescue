import "dotenv/config";
import assert from "node:assert/strict";
import { createConversationState } from "../src/agent/conversationState.js";
import { processCustomerMessage } from "../src/agent/agentService.js";
import { getRequestedWeekday } from "../src/agent/dateUtils.js";

const RealDate = globalThis.Date;
const fixed = RealDate.parse("2026-12-26T13:18:00Z"); // 6:48 PM IST, Saturday
globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
};
try {
    let calls = 0;
    const never = async () => { calls++; throw new Error("Unexpected AI call"); };
    const fresh = createConversationState({
        awb: "TEST-WEEKDAY", reasonCode: "FUTURE_DELIVERY_REQUESTED", language: "hinglish"
    });
    const collecting = { ...fresh, status: "COLLECTING_DETAILS", activeIntent: "REATTEMPT" };
    assert.equal(getRequestedWeekday("monday ka krdo tab").offset, 2);
    assert.equal(getRequestedWeekday("सोमवार को").offset, 2);
    assert.equal(getRequestedWeekday("திங்கட்கிழமை").offset, 2);
    assert.equal(getRequestedWeekday("Tuesday").offset, 3);
    assert.equal(getRequestedWeekday("not Monday").offset, null);
    const monday = await processCustomerMessage({ state: collecting, text: "monday ka krdo tab", generate: never });
    assert.equal(monday.action, null);
    assert.equal(monday.state.collectedData.date, "2026-12-28");
    assert.match(monday.reply, /2026-12-28/);
    assert.doesNotMatch(monday.reply, /2026-12-29/);
    for (const text of ["Sunday", "Wednesday", "next Monday", "Monday Tuesday"]) {
        const invalid = await processCustomerMessage({ state: collecting, text, generate: never });
        assert.equal(invalid.action, null);
        assert.equal(invalid.state.pendingAction, null);
        assert.equal(invalid.state.collectedData.date, null);
    }
    const dayAndSlot = await processCustomerMessage({ state: collecting, text: "Monday morning", generate: never });
    assert.equal(dayAndSlot.action, null);
    assert.equal(dayAndSlot.state.pendingAction.payload.date, "2026-12-28");
    assert.equal(dayAndSlot.state.pendingAction.payload.slot, "morning");
    const newDate = await processCustomerMessage({ state: dayAndSlot.state, text: "Tuesday morning", generate: never });
    assert.equal(newDate.action, null);
    assert.equal(newDate.state.pendingAction.payload.date, "2026-12-29");
    assert.notEqual(newDate.state.pendingAction.operationId, dayAndSlot.state.pendingAction.operationId);
    const mix = await processCustomerMessage({ state: collecting, text: "Monday morning and I want to pay online", generate: never });
    assert.equal(mix.action, null);
    assert.deepEqual(mix.state.collectedData.mixedDeliveryDraft, { date: "2026-12-28", slot: "morning" });
    assert.equal(calls, 0);
    console.log("IST weekday mapping, Sunday/window limits, new confirmation, and mixed request: PASSED");

    const response = (intent, decision, reply, dayOffset = null, slot = null) => async () => ({
        data: { language: "HINGLISH", intent, decision, reply, data: { dayOffset, slot },
            explicitApproval: false, hasChanges: false },
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    });
    const wrongModelDate = await processCustomerMessage({
        state: collecting, text: "I will be available on Monday morning, can you arrange it?",
        generate: response("REATTEMPT", "REQUEST_CONFIRMATION", "Incorrect Tuesday", 3, "morning")
    });
    assert.equal(wrongModelDate.action, null);
    assert.equal(wrongModelDate.state.pendingAction.payload.date, "2026-12-28");
    console.log("Model-generated wrong weekday offset overridden safely: PASSED");

    const propose = response("RTO", "REQUEST_CONFIRMATION", "Theek hai, main aapka order return (RTO) process kar raha hoon.");
    const rto = await processCustomerMessage({ state: fresh, text: "nhi chahiye", generate: propose });
    assert.equal(rto.action, null);
    assert.equal(rto.state.pendingAction.intent, "RTO");
    assert.match(rto.reply, /confirm/i);
    assert.doesNotMatch(rto.reply, /process kar raha/i);
    const discount = await processCustomerMessage({
        state: rto.state, text: "haa nhi doge discount to krdo", generate: never
    });
    assert.equal(discount.action, null);
    assert.equal(discount.state.pendingAction, null);
    assert.match(discount.reply, /nahi kar sakte/i);
    const again = await processCustomerMessage({ state: discount.state, text: "nhi chahiye", generate: propose });
    const final = await processCustomerMessage({ state: again.state, text: "haa thik hai", generate: never });
    assert.equal(final.action.intent, "RTO");
    assert.equal(final.action.operationId, again.state.pendingAction.operationId);
    const falseClaim = await processCustomerMessage({
        state: fresh, text: "kya hua?",
        generate: response("GENERAL", "REPLY", "Theek hai, aapka order return (RTO) ke liye mark kar diya gaya hai.")
    });
    assert.equal(falseClaim.action, null);
    assert.match(falseClaim.reply, /abhi.*confirm nahi hui/i);
    assert.equal(calls, 0);
    console.log("RTO proposal wording, conditional-discount safety, separate explicit approval, no false success: PASSED");
} finally { globalThis.Date = RealDate; }
