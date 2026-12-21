import express from "express";
import cors from "cors";
// import evalRoutes from "./routes/eval.routes.js";
// import opsRoutes from "./routes/ops.routes.js";

const app = express();

app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    evalHooksEnabled: process.env.ENABLE_EVAL_HOOKS === "true",
  });
});

// app.use("/api/eval", evalRoutes);
// app.use("/api/ops", opsRoutes);

app.use((req, res) => {
  res.status(404).json({ error: "Route not found" });
});

app.use((err, req, res, next) => {
  const status = err.status || 500;
  console.error("[ERROR]", err.message);
  res.status(status).json({ error: err.message || "Internal server error" });
});

export default app;
