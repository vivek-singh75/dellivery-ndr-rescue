import assert from "node:assert/strict";

import {
    buildSystemPrompt,
    getBrandPolicy,
    isBrandActionAllowed
} from "../src/agent/agentPrompt.js";


const config = {

    brand: "Wakefit",

    tone: "friendly",

    allowedActions: [
        "RESCHEDULE_SLOT",
        "ADDRESS_UPDATE"
    ],

    languages: ["en", "hinglish"],

    nativeScriptPreferred: false

};


assert.equal(
    isBrandActionAllowed("REATTEMPT", config),
    true
);

assert.equal(
    isBrandActionAllowed("ADDRESS_UPDATE", config),
    true
);

assert.equal(
    isBrandActionAllowed("PREPAID", config),
    false
);

assert.equal(
    isBrandActionAllowed("RTO", config),
    false
);

assert.equal(
    isBrandActionAllowed("OPT_OUT", config),
    true
);


const prompt = buildSystemPrompt({

    reasonCode: "COD_NOT_READY",

    language: "HINGLISH",

    brandConfig: config

});


assert.ok(prompt.includes("REATTEMPT, ADDRESS_UPDATE"));

console.log(getBrandPolicy(config));

console.log("All Brand Policy Tests Passed");