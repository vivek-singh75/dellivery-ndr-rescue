import axios from "axios";


const api = axios.create({

    baseURL:
        import.meta.env.VITE_API_BASE_URL ||
        "http://localhost:5000",

    timeout: 120000

});



export const demoMode = false;


let askedForToken = false;


// ==================== OPS AUTH ====================

function getOpsToken() {

    let token = sessionStorage.getItem("opsToken");



    if (!token && !askedForToken) {

        askedForToken = true;

        token = window.prompt("Enter operator access token");


        if (token) {

            sessionStorage.setItem("opsToken", token);

        }

    }


    if (!token) {

        throw new Error("Operator access token required");

    }

    return token;

}


function opsHeaders() {

    return {

        Authorization: `Bearer ${getOpsToken()}`

    };

}


function customerHeaders() {

    const token = sessionStorage.getItem("opsToken");

    return token

        ? { Authorization: `Bearer ${token}` }

        : {};

}


// ==================== ERROR HANDLING ====================

async function request(config) {

    try {

        const response = await api(config);

        return response.data;

    } catch (error) {

        if (

            error.response?.status === 401 &&

            config.url.startsWith("/api/ops")

        ) {

            sessionStorage.removeItem("opsToken");
            askedForToken = false;

        }


        throw new Error(

            error.response?.data?.message ||

            error.message

        );

    }

}


// ==================== GET ALL CONVERSATIONS ====================

export async function listConversations() {

    return request({

        method: "GET",

        url: "/api/ops/conversations",

        headers: opsHeaders()

    });

}


// ==================== GET METRICS ====================

export async function getMetrics() {

    return request({

        method: "GET",

        url: "/api/ops/metrics",

        headers: opsHeaders()

    });

}


// ==================== GET OPS CONVERSATION ====================

export async function getOpsConversation(id) {

    return request({

        method: "GET",

        url: `/api/ops/conversations/${id}`,

        headers: opsHeaders()

    });

}


// ==================== CUSTOMER GET CONVERSATION ====================

export async function getConversation(id) {

    return request({

        method: "GET",

        url: `/api/customer/conversations/${encodeURIComponent(id)}`,

        headers: customerHeaders()

    });

}


// ==================== HUMAN TAKEOVER ====================

export async function takeover(id, owner) {

    return request({

        method: "POST",

        url: `/api/ops/conversations/${id}/takeover`,

        headers: opsHeaders(),

        data: { owner }

    });

}


// ==================== OPERATOR MESSAGE ====================

export async function sendOpsMessage(id, text, clientMessageId) {

    return request({

        method: "POST",

        url: `/api/ops/conversations/${id}/messages`,

        headers: opsHeaders(),

        data: { text, clientMessageId }

    });

}


// ==================== CUSTOMER MESSAGE ====================

export async function sendCustomerMessage(id, text, clientMessageId) {

    return request({

        method: "POST",

        url: `/api/customer/conversations/${encodeURIComponent(id)}/messages`,

        headers: customerHeaders(),

        data: { text, clientMessageId }

    });

}

export async function getSimulatorInbox(token) {

    return request({

        method: "GET",

        url: "/api/simulator/inbox",

        headers: {

            Authorization: `Bearer ${token}`

        }

    });

}