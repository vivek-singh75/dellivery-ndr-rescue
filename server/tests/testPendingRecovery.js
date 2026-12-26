import "dotenv/config";
import assert from "node:assert/strict";
import http from "node:http";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";

import connectDB from "../src/db/connect.js";

import Conversation from "../src/models/Conversation.js";
import Message from "../src/models/Message.js";
import TimelineEvent from "../src/models/TimelineEvent.js";
import IdempotencyKey from "../src/models/IdempotencyKey.js";

import {

    generateHash,
    getOrCreateKey,
    claimOperation,
    markUnknown,
    getOperation

} from "../src/services/idempotencyService.js";


// ==================== CONFIGURATION ====================

const testId = randomUUID();

const apiKey = `test-recovery-${testId}`;

const tenantId = generateHash(apiKey);

const createdIds = [];

const operationIds = [];

const scenarios = new Map();

const recoveryDelay = Number(

    process.env.WRITE_RECOVERY_DELAY_MS || 60000

);

let deliveryDate;


// ==================== MOCK TMS ====================

const mockTms = http.createServer(async (req, res) => {

    const scenario = scenarios.get(req.url);


    if (!scenario || req.method !== "POST") {

        res.writeHead(404);

        return res.end();

    }


    let body = "";

    for await (const chunk of req) {

        body += chunk.toString();

    }


    const key = req.headers["idempotency-key"];

    scenario.requests++;

    scenario.keys.push(key);


    // Simulate continuous TMS failure

    if (scenario.fail) {

        res.writeHead(500, {

            "Content-Type": "application/json"

        });

        return res.end(JSON.stringify({

            message: "Simulated TMS failure"

        }));

    }


    // Simulate TMS idempotency

    if (!scenario.savedKeys.has(key)) {

        scenario.savedKeys.add(key);

        scenario.actualWrites++;

    }


    res.writeHead(200, {

        "Content-Type": "application/json"

    });

    res.end(JSON.stringify({

        success: true

    }));

});


// ==================== CREATE PENDING CONVERSATION ====================

async function createPendingConversation({

    fail = false,

    optOut = false,

    intent = "REATTEMPT"

} = {}) {


    const awb = `TEST-${randomUUID()}`;

    const operationId = randomUUID();

    operationIds.push(operationId);


    const payload = intent === "OPT_OUT"

        ? {}

        : {

            date: deliveryDate,

            slot: "morning",

            note: "Pending recovery test"

        };


    const endpoint = intent === "OPT_OUT"

        ? `/v1/shipments/${awb}/opt-out`

        : `/v1/shipments/${awb}/reattempt`;


    // Create persistent idempotency operation

    const operation = await getOrCreateKey({

        apiKey,

        operationId,

        awb,

        endpoint,

        payload

    });


    await claimOperation(operation.key);

    await markUnknown(operation.key);


    const scenario = {

        fail,

        requests: 0,

        keys: [],

        actualWrites: fail ? 0 : 1,

        savedKeys: new Set(

            fail ? [] : [operation.key]

        )

    };


    scenarios.set(endpoint, scenario);


    // Store previously approved conversation

    const conversation = await Conversation.create({

        tenantId,

        awb,

        ndrId: randomUUID(),

        customerToken: randomUUID(),

        brand: `TEST_RECOVERY_${testId}`,

        failureReason: "CUSTOMER_NOT_REACHABLE",

        language: "en",

        status: "EXECUTING",

        optOut,

        humanTakeover: false,

        activeIntent: intent,

        writeBackStatus: "PENDING",

        pendingAction: {

            operationId,

            intent,

            payload,

            createdAt: new Date()

        },

        metrics: {

            firstContactAt: new Date()

        }

    });


    createdIds.push(conversation._id);


    return {

        conversation,

        operation,

        scenario

    };

}


// ==================== RUN TESTS ====================

try {

    await connectDB();

    await IdempotencyKey.init();


    await new Promise((resolve, reject) => {

        mockTms.once("error", reject);

        mockTms.listen(0, "127.0.0.1", resolve);

    });


    process.env.TMS_BASE_URL =

        `http://127.0.0.1:${mockTms.address().port}`;


    const {

        recoverPendingWritesOnce

    } = await import(

        "../src/services/conversationOrchestrator.js"

    );


    const {

        getTodayDate

    } = await import(

        "../src/services/validationService.js"

    );


    // Select valid delivery date

    const date = new Date(

        `${getTodayDate()}T00:00:00Z`

    );


    date.setUTCDate(date.getUTCDate() + 1);

    if (date.getUTCDay() === 0) {

        date.setUTCDate(date.getUTCDate() + 1);

    }


    deliveryDate = date.toISOString().slice(0, 10);


    // Advance test time without waiting for recovery delay

    function recover(conversationId) {

        return recoverPendingWritesOnce({

            apiKey,

            conversationId,

            now: new Date(

                Date.now() + recoveryDelay + 1000

            )

        });

    }


    // ==================== TEST 1: SUCCESSFUL RECOVERY ====================

    const successful = await createPendingConversation();


    const result = await recover(

        successful.conversation._id

    );


    assert.equal(result.recovered, 1);


    const resolved = await Conversation.findById(

        successful.conversation._id

    );


    assert.equal(resolved.status, "RESOLVED");

    assert.equal(resolved.writeBackStatus, "SYNCED");

    assert.equal(resolved.pendingAction, null);

    assert.equal(resolved.outcome.type, "RESCHEDULE_SLOT");

    console.log("Successful Pending Recovery: PASSED");


    // ==================== TEST 2: SAME KEY ====================

    assert.equal(

        successful.scenario.keys[0],

        successful.operation.key

    );

    assert.equal(successful.scenario.actualWrites, 1);


    const completed = await getOperation(

        successful.operation.operationId,

        apiKey

    );

    assert.equal(completed.status, "COMPLETED");

    console.log("Persistent Idempotency Key: PASSED");


    // ==================== TEST 3: CUSTOMER NOTIFICATION ====================

    const messages = await Message.find({

        conversationId: resolved._id,

        sender: "agent"

    });


    assert.equal(messages.length, 1);

    assert.ok(messages[0].text.includes("scheduled"));

    console.log("Recovery Success Notification: PASSED");


    // ==================== TEST 4: NO EXTRA RETRY ====================

    const previousRequests = successful.scenario.requests;


    await recover(resolved._id);


    assert.equal(

        successful.scenario.requests,

        previousRequests

    );

    console.log("Completed Operation Protection: PASSED");


    // ==================== TEST 5: CONTINUOUS FAILURE ====================

    const failing = await createPendingConversation({

        fail: true

    });


    const firstAttempt = await recover(

        failing.conversation._id

    );


    assert.equal(firstAttempt.pending, 1);


    const stillPending = await Conversation.findById(

        failing.conversation._id

    );


    assert.equal(stillPending.status, "EXECUTING");

    assert.equal(stillPending.writeBackStatus, "PENDING");

    assert.equal(

        stillPending.pendingAction.recoveryAttempts,

        1

    );

    console.log("Uncertain Write Protection: PASSED");


    // ==================== TEST 6: MAXIMUM RETRIES ====================

    const secondAttempt = await recover(

        failing.conversation._id

    );


    assert.equal(secondAttempt.handedOff, 1);


    const handedOff = await Conversation.findById(

        failing.conversation._id

    );


    assert.equal(handedOff.status, "HUMAN_HANDOFF");

    assert.equal(handedOff.humanTakeover, true);

    assert.equal(handedOff.writeBackStatus, "PENDING");


    // Original pending operation must not be removed

    assert.equal(

        handedOff.pendingAction.operationId,

        failing.operation.operationId

    );


    assert.equal(

        handedOff.pendingAction.recoveryAttempts,

        2

    );


    assert.ok(

        failing.scenario.keys.every(

            key => key === failing.operation.key

        )

    );


    const failedRequests = failing.scenario.requests;


    await recover(handedOff._id);


    assert.equal(

        failing.scenario.requests,

        failedRequests

    );

    console.log("Bounded Recovery And Handoff: PASSED");


    // ==================== TEST 7: STOP PROTECTION ====================

    const optedOut = await createPendingConversation({

        optOut: true

    });


    await recover(optedOut.conversation._id);


    assert.equal(optedOut.scenario.requests, 0);

    console.log("Opt-out Reschedule Protection: PASSED");


    // ==================== TEST 8: OPT-OUT WRITE RECOVERY ====================

    const pendingStop = await createPendingConversation({

        intent: "OPT_OUT",

        optOut: true

    });


    const stopResult = await recover(

        pendingStop.conversation._id

    );


    assert.equal(stopResult.recovered, 1);


    const stopped = await Conversation.findById(

        pendingStop.conversation._id

    );


    assert.equal(stopped.status, "OPTED_OUT");

    assert.equal(stopped.optOut, true);

    assert.equal(stopped.writeBackStatus, "SYNCED");


    const stopMessages = await Message.countDocuments({

        conversationId: stopped._id

    });


    assert.equal(stopMessages, 0);

    console.log("Silent Opt-out Recovery: PASSED");


    // ==================== TEST 9: TIMELINE ====================

    const timeline = await TimelineEvent.find({

        conversationId: resolved._id

    });


    const eventTypes = timeline.map(event => event.type);


    assert.ok(eventTypes.includes("TMS_WRITEBACK_RETRY"));

    assert.ok(eventTypes.includes("TMS_WRITEBACK_SUCCESS"));

    assert.ok(eventTypes.includes("CONVERSATION_RESOLVED"));

    console.log("Recovery Timeline Verification: PASSED");


    // ==================== FINAL RESULTS ====================

    console.log("\n========== FINAL RESULT ==========");

    console.log("Total Tests: 9");

    console.log("All Pending Recovery Tests Passed: true");


} catch (error) {

    console.error("Test Failed:", error.stack || error.message);

    process.exitCode = 1;

} finally {


    // ==================== CLEANUP ====================

    if (mongoose.connection.readyState === 1) {

        await Message.deleteMany({

            conversationId: {

                $in: createdIds

            }

        });


        await TimelineEvent.deleteMany({

            conversationId: {

                $in: createdIds

            }

        });


        await Conversation.deleteMany({

            _id: {

                $in: createdIds

            }

        });


        await IdempotencyKey.deleteMany({

            tenantId,

            operationId: {

                $in: operationIds

            }

        });

    }


    if (mockTms.listening) {

        await new Promise(resolve => {

            mockTms.close(resolve);

        });

    } 


    await mongoose.disconnect();

}