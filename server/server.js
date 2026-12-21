import "dotenv/config";
import mongoose from "mongoose";
import app from "./src/app.js";
import  connectDB  from "./src/db/connect.js";
// import { startReminderPoller } from "./src/services/reminderPoller.js";

const PORT = process.env.PORT || 5000;
let stopPoller = null;

async function start() {
  await connectDB(process.env.MONGO_URI);
  console.log("[DB] Connected");

  const server = app.listen(PORT, () => {
    console.log(`[SERVER] Running on port ${PORT}`);
  });

  if (typeof startReminderPoller === "function") {
    stopPoller = startReminderPoller();
  }

  const shutdown = async (signal) => {
    console.log(`[SERVER] ${signal} received, closing...`);
    if (typeof stopPoller === "function") stopPoller();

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
