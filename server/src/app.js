import express from "express";
import cors from "cors";

import evalRoutes from "./routes/evalRoutes.js";

import channelRoutes from "./routes/channelRoutes.js";


const app = express();


app.use(cors({

    origin: (
        process.env.FRONTEND_URL || "http://localhost:5173"
    ).split(",").map(url => url.trim())

}));


app.use(express.json({ limit: "1mb" }));


// ==================== HEALTH ====================

app.get("/health", (req, res) => {

    res.json({

        ok: true,

        evalHooksEnabled: process.env.ENABLE_EVAL === "true"

    });

});


// ==================== ROUTES ====================

app.use("/api/eval", evalRoutes);

app.use("/api", channelRoutes);


// ==================== NOT FOUND ====================

app.use((req, res) => {

    res.status(404).json({

        error: "Route not found"

    });

});


// ==================== ERROR HANDLER ====================

app.use((err, req, res, next) => {

    console.error("[ERROR]", err.name);

    res.status(500).json({

        message: "Internal server error"

    });

});


export default app;