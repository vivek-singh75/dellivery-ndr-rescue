import {
    Check,
    CircleAlert,
    Clock3
} from "lucide-react";

import {
    statusNames,
    reasonNames
} from "../services/demoData";


// ==================== FORMAT TIME ====================

export function formatTime(date) {

    if (!date || Number.isNaN(new Date(date).getTime())) {

        return "—";

    }

    return new Date(date).toLocaleTimeString("en-IN", {

        hour: "2-digit",

        minute: "2-digit",

        timeZone: "Asia/Kolkata"

    });

}


// ==================== RELATIVE TIME ====================

export function relative(date) {

    if (!date || Number.isNaN(new Date(date).getTime())) {

        return "—";

    }

    const minutes = Math.max(

        0,

        Math.floor((Date.now() - new Date(date)) / 60000)

    );


    if (minutes < 1) {

        return "Just now";

    }

    if (minutes < 60) {

        return `${minutes}m ago`;

    }


    const hours = Math.floor(minutes / 60);

    const remainingMinutes = minutes % 60;


    return `${hours}h ${
        remainingMinutes ? `${remainingMinutes}m ` : ""
    }ago`;

}


// ==================== STATUS BADGE ====================

export function Status({ value = "UNKNOWN" }) {

    const status = value || "UNKNOWN";

    return (

        <span className={`status status-${status.toLowerCase()}`}>

            <i />

            {statusNames[status] || status}

        </span>

    );

}


// ==================== FAILURE REASON ====================

export function Reason({ value }) {

    return reasonNames[value] || value || "Unknown";

}


// ==================== CUSTOMER AVATAR ====================

export function Avatar({

    name = "Customer",

    size = "normal"

}) {

    const initials = (name?.trim() || "Customer")

        .split(/\s+/)

        .slice(0, 2)

        .map(word => word[0])

        .join("")

        .toUpperCase();


    return (

        <span className={

            `avatar ${size === "small" ? "avatar-small" : ""}`

        }>

            {initials}

        </span>

    );

}


// ==================== CHAT MESSAGES ====================

export function Messages({

    messages = [],

    customerView = false

}) {

    return (

        <div className={

            `message-list ${customerView ? "customer-messages" : ""}`

        }>

            {messages.map((message, index) => {

                const key = message.id || message._id || index;


                if (message.role === "system") {

                    return (

                        <div

                            key={key}

                            className="system-message"

                        >

                            <CircleAlert size={13} />

                            {message.text}

                        </div>

                    );

                }


                const isCustomer = message.role === "customer";


                const right = customerView

                    ? isCustomer

                    : !isCustomer;


                const sender = isCustomer

                    ? "Customer"

                    : message.role === "operator" ||
                      message.role === "human_ops"

                        ? "NDR desk"

                        : "Dellivery assistant";


                return (

                    <div

                        key={key}

                        className={`message-row ${
                            right ? "message-right" : ""
                        }`}

                    >

                        <div className="message-column">

                            <div className="message-sender">

                                {sender}

                            </div>


                            <div className="bubble">

                                {message.text}


                                <div className="message-time">

                                    {message.deliveryStatus === "sending"
                                        ? "Sending..."
                                        : message.deliveryStatus === "unconfirmed"
                                            ? "Not confirmed"
                                            : formatTime(message.createdAt)}
                                    {message.deliveryStatus === "sending" && <Clock3 size={13} />}

                                </div>

                            </div>

                        </div>

                    </div>

                );

            })}

        </div>

    );

}


// ==================== SHIPMENT TIMELINE ====================

export function Timeline({ items = [] }) {

    return (

        <div className="timeline">

            {[...items].reverse().map((event, index) => {

                const success = [

                    "TMS_WRITEBACK_SUCCESS",

                    "CONVERSATION_RESOLVED"

                ].includes(event.type);


                return (

                    <div

                        className="timeline-item"

                        key={event.id || event._id || index}

                    >

                        <span className="timeline-dot">

                            {success

                                ? <Check size={14} />

                                : <Clock3 size={13} />

                            }

                        </span>


                        <div>

                            <strong>

                                {event.type}

                            </strong>


                            <p>

                                {event.text}

                            </p>


                            <small>

                                {event.createdAt

                                    ? new Date(
                                        event.createdAt
                                    ).toLocaleString("en-IN", {

                                        timeZone: "Asia/Kolkata"

                                    })

                                    : "—"

                                }

                            </small>

                        </div>

                    </div>

                );

            })}


            {!items.length && (

                <p className="muted">

                    No events yet.

                </p>

            )}

        </div>

    );

}