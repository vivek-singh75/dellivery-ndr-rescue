import "dotenv/config";

import assert from "node:assert/strict";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";

import connectDB from "../src/db/connect.js";


// Disable real TMS access for this test.

process.env.TMS_BASE_URL = "http://127.0.0.1:1";


const { default: BrandConfig, getBrandConfig } =
    await import("../src/models/BrandConfig.js");

const { default: Conversation } =
    await import("../src/models/Conversation.js");

const { default: TimelineEvent } =
    await import("../src/models/TimelineEvent.js");

const { getTenantId } =
    await import("../src/services/conversationService.js");

const { startConversation, processCustomerMessage } =
    await import("../src/agent/agentService.js");

const { createConversationState, STATUS } =
    await import("../src/agent/conversationState.js");

const { executeApprovedAction } =
    await import("../src/agent/actionExecutor.js");

const { isBrandActionAllowed } =
    await import("../src/agent/agentPrompt.js");


const id = randomUUID();

const brand = `TEST_BRAND_${id}`;

const awb = `TEST_AWB_${id}`;

const apiKey = `test-key-${id}`;

let conversation = null;

let configDocument = null;

let aiCalls = 0;


async function mockAI() {

    aiCalls++;

    throw new Error("Unexpected AI call");

}


try {

    await connectDB();


    // TEST 1: Save brand configuration.

    configDocument = await BrandConfig.create({

        brand,

        tone: "friendly",

        allowedActions: ["RESCHEDULE_SLOT"],

        languages: ["en"],

        nativeScriptPreferred: false

    });


    const config = await getBrandConfig(brand);

    assert.ok(config);

    assert.equal(config.tone, "friendly");

    console.log("Brand Configuration Loading: PASSED");



    // TEST 2: Allowed and restricted actions.

    assert.equal(

        isBrandActionAllowed("REATTEMPT", config),

        true

    );

    assert.equal(

        isBrandActionAllowed("PREPAID", config),

        false

    );

    assert.equal(

        isBrandActionAllowed("ADDRESS_UPDATE", config),

        false

    );

    console.log("Action Permissions: PASSED");



    // TEST 3: STOP always allowed.

    assert.equal(

        isBrandActionAllowed("OPT_OUT", config),

        true

    );

    console.log("Opt-out Protection: PASSED");



    // TEST 4: Unsupported language.

    const languageResult = await startConversation({

        awb,

        reasonCode: "CUSTOMER_NOT_REACHABLE",

        language: "ta",

        brandConfig: config,

        generate: mockAI

    });


    assert.equal(

        languageResult.state.status,

        STATUS.HUMAN_HANDOFF

    );

    console.log("Language Restriction: PASSED");



    // TEST 5: Restricted address collection.

    const state = createConversationState({

        awb,

        reasonCode: "ADDRESS_ISSUE",

        language: "en"

    });


    state.brandConfig = config;

    state.activeIntent = "ADDRESS_UPDATE";

    state.status = STATUS.COLLECTING_DETAILS;


    const addressResult = await processCustomerMessage({

        state,

        text: "Flat 302, Shanti Apartments",

        apiKey,

        generate: mockAI

    });


    assert.equal(

        addressResult.state.status,

        STATUS.HUMAN_HANDOFF

    );

    assert.equal(addressResult.action, null);

    console.log("Restricted Address Collection: PASSED");



    // TEST 6: Restricted TMS action.

    const action = {

        operationId: randomUUID(),

        intent: "PREPAID",

        payload: {},

        createdAt: new Date()

    };


    conversation = await Conversation.create({

        tenantId: getTenantId(apiKey),

        awb,

        brand,

        ndrId: `TEST_NDR_${id}`,

        customerToken: randomUUID(),

        failureReason: "COD_NOT_READY",

        language: "en",

        status: "EXECUTING",

        pendingAction: action

    });


    const result = await executeApprovedAction({

        conversationId: String(conversation._id),

        approvedAction: action,

        apiKey

    });


    assert.equal(result.success, false);

    assert.equal(result.status, "BLOCKED");

    assert.equal(

        result.reason,

        "BRAND_ACTION_NOT_ALLOWED"

    );

    console.log("Restricted TMS Write-back: BLOCKED");



    // TEST 7: Verify database status.

    const updated = await Conversation.findById(

        conversation._id

    );


    assert.equal(updated.status, "HUMAN_HANDOFF");

    assert.equal(updated.writeBackStatus, "SKIPPED");

    assert.equal(updated.pendingAction, null);

    console.log("Human Handoff: PASSED");



    // TEST 8: Verify timeline.

    const events = await TimelineEvent.find({

        conversationId: conversation._id

    });


    assert.ok(

        events.some(event =>
            event.type === "HUMAN_HANDOFF"
        )

    );

    assert.ok(

        !events.some(event =>

            event.type === "TMS_WRITEBACK_ATTEMPT"

        )

    );

    console.log("Timeline Verification: PASSED");



    // TEST 9: Verify default configuration.

    const defaultConfig = await getBrandConfig(

        `UNKNOWN_BRAND_${id}`

    );

    assert.equal(defaultConfig, null);

    assert.equal(

        isBrandActionAllowed("PREPAID", defaultConfig),

        true

    );

    console.log("Default Brand Policy: PASSED");


    assert.equal(aiCalls, 0);


    console.log("\n========== FINAL RESULT ==========");

    console.log("AI Calls:", aiCalls);

    console.log("All Brand Integration Tests Passed: true");


} catch (error) {

    console.error("Test Failed:", error.message);

    process.exitCode = 1;

} finally {

    // Delete temporary test records only.

    if (conversation) {

        await TimelineEvent.deleteMany({

            conversationId: conversation._id

        });

        await Conversation.deleteOne({

            _id: conversation._id

        });

    }


    if (configDocument) {

        await BrandConfig.deleteOne({

            _id: configDocument._id

        });

    }


    await mongoose.disconnect();

}