
import mongoose from "mongoose";

const IdempotencyKeySchema = new mongoose.Schema(
    {

        tenantId: {
            type: String,
            required: true
        },

        operationId: {
            type: String,
            required: true
        },

        key: {
            type: String,
            required: true,
            unique: true
        },

        awb: {
            type: String,
            required: true,
            index: true
        },

        endpoint: {
            type: String,
            required: true
        },

        payloadHash: {
            type: String,
            required: true
        },

        status: {
            type: String,

            enum: [
                "PENDING",
                "IN_FLIGHT",
                "COMPLETED",
                "FAILED",
                "UNKNOWN"
            ],

            default: "PENDING"
        },

        responseSnapshot: {
            type: mongoose.Schema.Types.Mixed
        }

    },

    {
        timestamps: true
    }
);


// Prevent duplicate operations within the same tenant

IdempotencyKeySchema.index(
    {
        tenantId: 1,
        operationId: 1
    },
    {
        unique: true
    }
);


export default mongoose.model(
    "IdempotencyKey",
    IdempotencyKeySchema
);
