import "dotenv/config";
import assert from "node:assert/strict";

import {
    createAddressState,
    looksLikeAddressDetails,
    collectAddressField
} from "../src/agent/addressCollector.js";

import {
    validateAddress,
    hasHouseNumber
} from "../src/services/validationService.js";

import {
    createConversationState,
    STATUS
} from "../src/agent/conversationState.js";

import {
    processCustomerMessage
} from "../src/agent/agentService.js";

import ValidationError from "../src/errors/ValidationError.js";


assert.equal(looksLikeAddressDetails("11 bje raat ko"), false);
assert.equal(looksLikeAddressDetails("11 bje raat ka krdo tab"), false);
assert.equal(looksLikeAddressDetails("11 Shanti Nagar"), true);
assert.equal(looksLikeAddressDetails("11 bje raat ko, house 302"), true);
assert.equal(looksLikeAddressDetails("11 bje raat ko pincode 226010"), true);
console.log("Clock expression is not address PII; actual addresses remain protected: PASSED");

const cases = [

    {
        language: "English",
        city: "Bengaluru",
        text: "The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038",
        pincode: "560038"
    },

    {
        language: "Hinglish",
        city: "Lucknow",
        text: "Address galat hai. Flat 302, Shanti Apartments, Sector 21, Reliance Fresh ke paas, pincode 226010",
        pincode: "226010"
    },

    {
        language: "Hindi",
        city: "Lucknow",
        text: "मकान १२, शांति नगर, SBI ATM के पास, पिन कोड २२६०१०",
        pincode: "226010"
    },

    {
        language: "Tamil",
        city: "Chennai",
        text: "வீட்டு எண் ௧௨, அண்ணா தெரு, SBI ATM அருகில், அஞ்சல் குறியீடு ௬௦௦௦௦௧",
        pincode: "600001"
    }

];


// ================= ADDRESS EXTRACTION =================

for (const test of cases) {

    const result = collectAddressField(

        createAddressState(),

        test.text,

        {
            defaultCity: test.city
        }

    );

    assert.equal(result.complete, true);

    assert.equal(result.address.pincode, test.pincode);

    assert.equal(validateAddress(result.address), true);

    console.log(`${test.language} Address: PASSED`);

}


// ================= HOUSE NUMBER =================

assert.equal(hasHouseNumber("560038"), false);

assert.equal(hasHouseNumber("Sector 21"), false);

assert.equal(hasHouseNumber("Flat 302"), true);

console.log("House Number Validation: PASSED");


// ================= SEQUENTIAL COLLECTION =================

let address = createAddressState();


for (const input of [

    "Flat 302, Shanti Apartments",

    "SBI ATM",

    "Bengaluru",

    "560038"

]) {

    address = collectAddressField(address, input).address;

}


assert.equal(validateAddress(address), true);

console.log("Sequential Address Collection: PASSED");


// ================= AGENT TEST =================

let aiCalls = 0;


async function mockAI() {

    aiCalls++;

    throw new Error("Unexpected AI call");

}


async function mockPincode(pincode) {

    if (pincode === "999999") {

        throw new ValidationError("Pincode not serviceable");

    }

    return true;

}


let state = createConversationState({

    awb: "TEST001",

    reasonCode: "ADDRESS_ISSUE",

    language: "en"

});


async function send(text) {

    const result = await processCustomerMessage({

        state,

        text,

        shipment: {
            address: {
                city: "Bengaluru"
            }
        },

        generate: mockAI,

        checkServiceability: mockPincode

    });


    state = result.state;


    return result;

}


// Invalid pincode

await send(

    "Flat 302, Shanti Apartments, near SBI ATM, pincode 999999"

);


assert.equal(state.status, STATUS.COLLECTING_DETAILS);

assert.equal(state.collectedData.address.pincode, null);

console.log("Invalid Pincode Rejection: PASSED");


// Correct pincode

await send("560038");


assert.equal(state.status, STATUS.AWAITING_CONFIRMATION);

assert.equal(state.pendingAction.payload.pincode, "560038");

console.log("Corrected Pincode: PASSED");


// Confirm action

let result = await send("Yes, correct");


assert.equal(state.status, STATUS.EXECUTING);

assert.equal(result.action.intent, "ADDRESS_UPDATE");

console.log("Customer Confirmation: PASSED");


// Duplicate confirmation

result = await send("Yes");

assert.equal(result.action, null);

console.log("Duplicate Protection: PASSED");


// PII protection

assert.equal(

    JSON.stringify(state.history).includes("Flat 302"),

    false

);

console.log("PII Protection: PASSED");


// AI usage

assert.equal(aiCalls, 0);

console.log("Total AI Calls:", aiCalls);

console.log("\nAll Address Tests Passed: true");