import "dotenv/config";
import assert from "node:assert/strict";
import http from "node:http";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";

import connectDB from "../src/db/connect.js";
import IdempotencyKey from "../src/models/IdempotencyKey.js";


const operationId = randomUUID();

const awb = `TEST-${randomUUID()}`;

const receivedKeys = [];

const savedOperations = new Map();

let requestCount = 0;
let actualWrites = 0;


// ==================== MOCK TMS SERVER ====================

const mockTms = http.createServer(async (req, res) => {

    if (

        req.method !== "POST" ||

        req.url !== `/v1/shipments/${awb}/reattempt`

    ) {

        res.writeHead(404);

        return res.end();

    }


    let body = "";

    for await (const chunk of req) {

        body += chunk.toString();

    }


    const payload = JSON.parse(body);

    const key = req.headers["idempotency-key"];


    if (!key) {

        res.writeHead(400);

        return res.end("Idempotency key missing");

    }


    requestCount++;

    receivedKeys.push(key);


    // Existing operation: do not reschedule again

    if (savedOperations.has(key)) {

        console.log("[MOCK TMS] Duplicate write prevented");

        res.writeHead(200, {

            "Content-Type": "application/json"

        });

        return res.end(JSON.stringify({

            success: true,

            next_attempt: savedOperations.get(key)

        }));

    }


    // First request: execute actual write

    actualWrites++;

    savedOperations.set(key, payload);

    console.log("[MOCK TMS] Reschedule saved");


    // Simulate response lost after successful write

    console.log("[MOCK TMS] Response intentionally dropped");

    res.destroy();

});


// ==================== RUN TEST ====================

try {

    await connectDB();

    await IdempotencyKey.init();


    // Start local mock TMS

    await new Promise((resolve, reject) => {

        mockTms.once("error", reject);

        mockTms.listen(0, "127.0.0.1", resolve);

    });


    const port = mockTms.address().port;


    // Use local TMS instead of actual sandbox

    process.env.TMS_BASE_URL = `http://127.0.0.1:${port}`;


    // Import TMS service after changing the URL

    const {

        safeScheduleReattempt

    } = await import("../src/services/tmsWriteService.js");


    const {

        getTodayDate

    } = await import("../src/services/validationService.js");


    // Select valid delivery date

    const deliveryDate = new Date(

        `${getTodayDate()}T00:00:00Z`

    );


    deliveryDate.setUTCDate(deliveryDate.getUTCDate() + 1);

    if (deliveryDate.getUTCDay() === 0) {

        deliveryDate.setUTCDate(

            deliveryDate.getUTCDate() + 1

        );

    }


    const payload = {

        operationId,

        awb,

        date: deliveryDate.toISOString().slice(0, 10),

        slot: "morning",

        note: "Lost response test",

        apiKey: "test-mock-tenant"

    };


    // ==================== TEST 1 ====================

    const result = await safeScheduleReattempt(payload);


    assert.equal(result.success, true);

    assert.equal(result.status, "COMPLETED");

    console.log("Lost Response Recovery: PASSED");


    // ==================== TEST 2 ====================

    assert.equal(requestCount, 2);

    console.log("Automatic Retry: PASSED");


    // ==================== TEST 3 ====================

    assert.equal(

        receivedKeys[0],

        receivedKeys[1]

    );

    console.log("Same Idempotency Key: PASSED");


    // ==================== TEST 4 ====================

    assert.equal(actualWrites, 1);

    console.log("Single TMS Write: PASSED");


    // ==================== TEST 5 ====================

    const duplicate = await safeScheduleReattempt(payload);

    assert.equal(duplicate.success, true);

    assert.equal(duplicate.duplicate, true);

    assert.equal(requestCount, 2);

    assert.equal(actualWrites, 1);

    console.log("Persistent Duplicate Protection: PASSED");


    // ==================== FINAL RESULT ====================

    console.log("\n========== FINAL RESULT ==========");

    console.log("HTTP Requests:", requestCount);

    console.log("Actual Reschedules:", actualWrites);

    console.log("All Lost Response Tests Passed: true");


} catch (error) {

    console.error("Test Failed:", error.stack || error.message);

    process.exitCode = 1;

} finally {

    // Remove only this test's operation

    await IdempotencyKey.deleteMany({

        awb,

        operationId

    });


    // Close mock server

    if (mockTms.listening) {

        await new Promise(resolve => {

            mockTms.close(resolve);

        });

    }


    await mongoose.disconnect();

}