import "dotenv/config";
import mongoose from "mongoose";

import app from "./src/app.js";
import connectDB from "./src/db/connect.js";

import IdempotencyKey from "./src/models/IdempotencyKey.js";

import {
    recoverInterruptedOperations
} from "./src/services/idempotencyService.js";

import {
    startBackgroundServices
} from "./src/services/backgroundService.js";


const PORT = process.env.PORT || 5000;

let stopBackground = null;


async function start() {

    // STEP 1: Connect database

    await connectDB();


    // STEP 2: Initialize indexes

    await IdempotencyKey.init();


    // STEP 3: Recover interrupted operations

    await recoverInterruptedOperations();


    // STEP 4: Start server

    const server = app.listen(PORT, () => {

        console.log(`[SERVER] Running on port ${PORT}`);

    });


    console.log(
        "Simulator Enabled:",
        process.env.ENABLE_CUSTOMER_SIMULATOR
    );

    console.log(
        "NDR Polling Enabled:",
        process.env.ENABLE_BACKGROUND
    );

    console.log(
        "Reminders Enabled:",
        process.env.ENABLE_REMINDERS ??
        process.env.ENABLE_BACKGROUND ??
        "false"
    );
 

    // STEP 5: Start background services

    if (

        process.env.ENABLE_BACKGROUND === "true" ||

        process.env.ENABLE_REMINDERS === "true" ||

        process.env.ENABLE_WRITE_RECOVERY === "true"

    ) {

        stopBackground = startBackgroundServices();

    }


    // STEP 6: Graceful shutdown

    let shuttingDown = false;

    const shutdown = async (signal) => {

        if (shuttingDown) {
            return;
        }

        shuttingDown = true;

        console.log(`[SERVER] ${signal} received, closing...`);

        if (typeof stopBackground === "function") {

            stopBackground();

        }

        server.close(async () => {

            await mongoose.connection.close();

            process.exit(0);

        });

    };


    process.on("SIGINT", () => shutdown("SIGINT"));

    process.on("SIGTERM", () => shutdown("SIGTERM"));

}


start().catch((err) => {

    console.error("[BOOT_FAIL]", err.name);

    process.exit(1);

});