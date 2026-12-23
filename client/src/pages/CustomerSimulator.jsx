import { useEffect, useState } from "react";

import { Link } from "react-router-dom";

import {
    MessageCircle,
    Package,
    RefreshCw
} from "lucide-react";

import {
    getSimulatorInbox
} from "../services/api";


export default function CustomerSimulator() {

    const [conversations, setConversations] = useState([]);

    const [token, setToken] = useState(

        sessionStorage.getItem("simulatorToken") || ""

    );

    const [accessToken, setAccessToken] = useState("");

    const [loading, setLoading] = useState(false);

    const [error, setError] = useState("");


    // ================= FETCH SIMULATED MESSAGES =================

    async function fetchInbox() {

        if (!token) {

            return;

        }

        setLoading(true);


        try {

            const response = await getSimulatorInbox(token);

            setConversations(response.conversations);

            setError("");

        } catch (error) {

            setError(error.message);

        } finally {

            setLoading(false);

        }

    }


    // ================= AUTO REFRESH =================

    useEffect(() => {

        if (!token) {

            return;

        }


        fetchInbox();


        const timer = setInterval(

            fetchInbox,

            5000

        );


        return () => clearInterval(timer);

    }, [token]);


    // ================= SIMULATOR LOGIN =================

    function handleLogin(event) {

        event.preventDefault();


        if (!accessToken.trim()) {

            return;

        }


        sessionStorage.setItem(

            "simulatorToken",

            accessToken.trim()

        );


        setToken(accessToken.trim());

        setAccessToken("");

    }


    function logout() {

        sessionStorage.removeItem("simulatorToken");

        setToken("");

        setConversations([]);

        setError("");

    }


    // ================= LOGIN SCREEN =================

    if (!token) {

        return (

            <div className="min-h-screen bg-gray-100 flex items-center justify-center p-4">

                <form

                    onSubmit={handleLogin}

                    className="bg-white rounded-xl shadow-md p-6 w-full max-w-md"

                >

                    <h1 className="text-xl font-bold text-emerald-800">

                        Customer Simulator

                    </h1>


                    <p className="text-gray-500 text-sm mt-2">

                        Sandbox customer channel

                    </p>


                    <input

                        type="password"

                        placeholder="Enter simulator access token"

                        value={accessToken}

                        onChange={(event) =>

                            setAccessToken(event.target.value)

                        }

                        className="w-full border rounded-lg p-3 mt-6"

                    />


                    <button

                        type="submit"

                        className="w-full bg-emerald-700 text-white rounded-lg py-3 mt-4"

                    >

                        Open Customer Inbox

                    </button>

                </form>

            </div>

        );

    }


    // ================= CUSTOMER INBOX =================

    return (

        <main className="min-h-screen bg-gray-100 flex justify-center p-4">

            <div className="w-full max-w-xl bg-white rounded-xl shadow-lg overflow-hidden">

                {/* Header */}

                <header className="bg-emerald-800 text-white p-5">

                    <div className="flex justify-between items-center">

                        <div className="flex items-center gap-3">

                            <MessageCircle size={28} />

                            <div>

                                <h1 className="font-bold text-lg">

                                    Customer Inbox

                                </h1>

                                <p className="text-sm text-emerald-200">

                                    Simulated customer messages

                                </p>

                            </div>

                        </div>


                        <button

                            onClick={logout}

                            className="text-sm"

                        >

                            Logout

                        </button>

                    </div>

                </header>


                {/* Inbox status */}

                <div className="flex justify-between items-center border-b p-4">

                    <p className="text-sm text-gray-600">

                        Automatically checks for messages every 5 seconds

                    </p>


                    <button

                        onClick={fetchInbox}

                        disabled={loading}

                        className="text-emerald-700"

                    >

                        <RefreshCw

                            size={18}

                            className={loading ? "animate-spin" : ""}

                        />

                    </button>

                </div>


                {/* Error */}

                {error && (

                    <div className="bg-red-50 text-red-600 p-4">

                        {error}

                    </div>

                )}


                {/* Empty inbox */}

                {!conversations.length && !error && (

                    <div className="text-center py-20 px-4">

                        <MessageCircle

                            size={40}

                            className="mx-auto text-gray-400"

                        />

                        <h2 className="font-semibold mt-4">

                            No delivery messages yet

                        </h2>

                        <p className="text-sm text-gray-500 mt-2">

                            Waiting for automatic NDR outreach.

                        </p>

                    </div>

                )}


                {/* Automatically received conversations */}

                {conversations.map(conversation => (

                    <Link

                        key={conversation.id}

                        to={`/chat/${conversation.customerToken}`}

                        className="block p-4 border-b hover:bg-emerald-50"

                    >

                        <div className="flex gap-4">

                            <div className="bg-emerald-100 rounded-full p-3 h-fit">

                                <Package

                                    size={24}

                                    className="text-emerald-800"

                                />

                            </div>


                            <div className="flex-1 min-w-0">

                                <div className="flex justify-between gap-2">

                                    <h3 className="font-semibold">

                                        Dellivery Support

                                    </h3>

                                    <small className="text-gray-400">

                                        {new Date(

                                            conversation.receivedAt

                                        ).toLocaleTimeString("en-IN", {

                                            hour: "2-digit",

                                            minute: "2-digit"

                                        })}

                                    </small>

                                </div>


                                <p className="text-xs text-gray-500 mt-1">

                                    {conversation.brand} · {conversation.awb}

                                </p>


                                <p className="text-sm text-gray-700 mt-2 line-clamp-2">

                                    {conversation.text}

                                </p>


                                <span className="text-xs text-emerald-700">

                                    Open conversation

                                </span>

                            </div>

                        </div>

                    </Link>

                ))}

            </div>

        </main>

    );

}