import mongoose from "mongoose";
import dns from "node:dns";

const useCustomDns = process.env.MONGO_USE_PUBLIC_DNS !== "false";
if (useCustomDns && process.env.MONGO_URI?.startsWith("mongodb+srv://")) {
  dns.setServers(["8.8.8.8", "8.8.4.4"]);
}
 
const connectDB = async () => {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error("MONGO_URI is missing in environment");
  } 

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 20000,
    });
    console.log("[DB] Connected");
  } catch (error) {
    console.error("[DB] Connection error:", error.message);
    throw error;
  }
};

export default connectDB;
   