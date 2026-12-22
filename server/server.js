
import "dotenv/config";
import mongoose from "mongoose";

import app from "./src/app.js";
import connectDB from "./src/db/connect.js";

import IdempotencyKey from "./src/models/IdempotencyKey.js";

import {
  recoverInterruptedOperations
} from "./src/services/idempotencyService.js";

// import { startReminderPoller } from "./src/services/reminderPoller.js";


const PORT = process.env.PORT || 5000;

let stopPoller = null;


async function start() {

  // STEP 1: Connect database

  await connectDB();


  // STEP 2: Initialize idempotency indexes

  await IdempotencyKey.init();


  // STEP 3: Recover interrupted operations

  await recoverInterruptedOperations();


  // STEP 4: Start server

  const server = app.listen(PORT, () => {

    console.log(`[SERVER] Running on port ${PORT}`);

  });


  // STEP 5: Start reminder poller (later)

  if (typeof startReminderPoller === "function") {

    stopPoller = startReminderPoller();

  }


  // STEP 6: Graceful shutdown

  const shutdown = async (signal) => {

    console.log(`[SERVER] ${signal} received, closing...`);

    if (typeof stopPoller === "function") {

      stopPoller();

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

  console.error("[BOOT_FAIL]", err.message);

  process.exit(1);

});
