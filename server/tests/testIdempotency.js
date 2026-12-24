import "dotenv/config";
import mongoose from "mongoose";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import connectDB from "../src/db/connect.js";

import IdempotencyKey from "../src/models/IdempotencyKey.js";

import {

    getOrCreateKey,
    claimOperation,
    markCompleted,
    getOperation

} from "../src/services/idempotencyService.js";


const apiKey = process.env.TMS_API_KEY;

const operationId = randomUUID();

let testKey = null;


const input = {

    apiKey,

    operationId,

    awb: `TEST_${randomUUID()}`,

    endpoint: "/test/reattempt",

    payload: {

        slot: "morning"

    }

};


try {

    await connectDB();

    await IdempotencyKey.init();


    // ================= SAME OPERATION =================

    const first = await getOrCreateKey(input);

    testKey = first.key;


    const second = await getOrCreateKey(input);


    assert.equal(first.key, second.key);


    console.log("Persistent Idempotency Key: PASSED");


    // ================= CONCURRENT CLAIM =================

    const claims = await Promise.all([

        claimOperation(first.key),

        claimOperation(first.key)

    ]);


    assert.equal(

        claims.filter(Boolean).length,

        1

    );


    console.log("Concurrent Claim Protection: PASSED");


    // ================= COMPLETE OPERATION =================

    await markCompleted(first.key);


    const completed = await getOperation(

        operationId,

        apiKey

    );


    assert.equal(completed.status, "COMPLETED");


    console.log("Operation Completion: PASSED");


    // ================= DUPLICATE EXECUTION =================

    const duplicate = await claimOperation(first.key);


    assert.equal(Boolean(duplicate), false);


    console.log("Duplicate Execution Protection: PASSED");


    // ================= PAYLOAD MISMATCH =================

    await assert.rejects(() =>

        getOrCreateKey({

            ...input,

            payload: {

                slot: "evening"

            }

        })

    );


    console.log("Payload Protection: PASSED");


    console.log("\nAll Idempotency Tests Passed: true");


} catch (error) {

    console.log("Test Failed:", error.message);

    process.exitCode = 1;


} finally {

    if (testKey) {

        await IdempotencyKey.deleteOne({

            key: testKey

        });

    }


    await mongoose.connection.close();

}