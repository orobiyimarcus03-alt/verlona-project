import { getCurrentUser, isAdminEmail, monitorForcedSignOut } from "./auth.js";
import { getSupabaseClient } from "./supabase-client.js";

const inbox = document.getElementById("adminInbox");
const conversationList = document.getElementById("conversationList");
const conversationListEmpty = document.getElementById("conversationListEmpty");
const messagesList = document.getElementById("chatMessages");
const emptyMessages = document.getElementById("chatEmpty");
const status = document.getElementById("chatStatus");
const form = document.getElementById("chatForm");
const input = document.getElementById("chatInput");
const sendButton = document.getElementById("chatSend");
const chatNameGate = document.getElementById("chatNameGate");
const chatExperience = document.getElementById("chatExperience");
const chatNameForm = document.getElementById("chatNameForm");
const customerNameInput = document.getElementById("chatCustomerName");
const chatNameStatus = document.getElementById("chatNameStatus");
const chatStartButton = document.getElementById("chatStartButton");
const chatLockToggle = document.getElementById("chatLockToggle");
const chatLockNotice = document.getElementById("chatLockNotice");

let supabase;
let currentUser;
let currentConversationId;
let currentConversationLocked = false;
let isAdmin = false;
let messageChannel;
let inboxChannel;
let conversations = [];

function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("is-error", isError);
}

function showLogin() {
    const signIn = new URL("signUp.html", window.location.href);
    signIn.searchParams.set("next", "messages.html");
    window.location.replace(signIn.href);
}

function renderMessages(messages) {
    messagesList.replaceChildren();
    (messages ?? []).forEach((message) => {
        const item = document.createElement("article");
        item.className = `chat-message${message.sender_id === currentUser.uid ? " is-mine" : ""}`;
        const body = document.createElement("p");
        body.textContent = message.body;
        const details = document.createElement("small");
        details.textContent = `${message.sender_id === currentUser.uid ? "You" : "Hotel team"} · ${new Date(message.created_at).toLocaleString()}`;
        item.append(body, details);
        messagesList.append(item);
    });
    emptyMessages.hidden = Boolean(messages?.length);
    messagesList.scrollTop = messagesList.scrollHeight;
}

function updateConversationState(isLocked) {
    currentConversationLocked = isLocked;
    chatLockNotice.hidden = !isLocked || isAdmin;
    chatLockNotice.textContent = isLocked
        ? "This conversation is locked by the hotel. You can still read messages, but cannot send a reply."
        : "";
    form.hidden = isLocked && !isAdmin;
    sendButton.disabled = !currentConversationId || (isLocked && !isAdmin);
    chatLockToggle.hidden = !isAdmin || !currentConversationId;
    chatLockToggle.textContent = isLocked ? "Unlock conversation" : "Lock conversation";
    chatLockToggle.setAttribute("aria-label", isLocked ? "Unlock this conversation" : "Lock this conversation");
}

async function getUnreadCounts() {
    const { data, error } = await supabase.rpc("get_velona_support_unread_counts");
    if (error) {
        throw error;
    }
    return new Map((data ?? []).map((item) => [item.conversation_id, Number(item.unread_count)]));
}

async function markConversationRead(conversationId) {
    const { error } = await supabase.rpc("mark_velona_support_conversation_read", {
        p_conversation_id: conversationId
    });
    if (error) {
        throw error;
    }
    if (!isAdmin) {
        document.querySelectorAll("[data-support-unread]").forEach((badge) => {
            badge.textContent = "0";
            badge.hidden = true;
        });
    }
}

async function refreshConversationBadges() {
    const unreadCounts = await getUnreadCounts();
    conversationList.querySelectorAll("button[data-id]").forEach((button) => {
        const unread = button.querySelector(".conversation-unread-badge");
        const count = unreadCounts.get(button.dataset.id) ?? 0;
        unread.hidden = count === 0;
        unread.textContent = count > 99 ? "99+" : String(count);
        unread.setAttribute("aria-label", `${count} unread messages`);
    });
}

async function refreshCurrentConversationLock(conversationId) {
    const { data, error } = await supabase
        .from("support_conversations")
        .select("is_locked")
        .eq("id", conversationId)
        .single();
    if (error) {
        throw error;
    }
    if (currentConversationId === conversationId) {
        updateConversationState(Boolean(data.is_locked));
    }
}

async function loadMessages(conversationId) {
    const { data, error } = await supabase
        .from("support_messages")
        .select("id,conversation_id,sender_id,body,created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });
    if (error) {
        throw error;
    }
    renderMessages(data);
}

async function selectConversation(conversation) {
    currentConversationId = conversation.id;
    updateConversationState(Boolean(conversation.is_locked));
    const profile = conversation.profile;
    document.getElementById("chatTitle").textContent =
        profile?.full_name || profile?.email || "Customer conversation";
    conversationList.querySelectorAll("button").forEach((button) => {
        button.classList.toggle("is-active", button.dataset.id === conversation.id);
    });
    setStatus("Connected to customer support.");
    await loadMessages(conversation.id);
    await markConversationRead(conversation.id);
    await refreshConversationBadges();

    if (messageChannel) {
        await supabase.removeChannel(messageChannel);
    }
    messageChannel = supabase.channel(`velona-chat-${conversation.id}`)
        .on("postgres_changes", {
            event: "INSERT",
            schema: "public",
            table: "support_messages",
            filter: `conversation_id=eq.${conversation.id}`
        }, async () => {
            try {
                await loadMessages(conversation.id);
                await markConversationRead(conversation.id);
            } catch (error) {
                console.error("Could not refresh chat messages.", error);
                setStatus("New messages could not be loaded. Please reload.", true);
            }
        })
        .on("postgres_changes", {
            event: "UPDATE",
            schema: "public",
            table: "support_conversations",
            filter: `id=eq.${conversation.id}`
        }, () => refreshCurrentConversationLock(conversation.id).catch((error) => {
            console.error("Could not refresh conversation lock state.", error);
            setStatus("The conversation status could not be refreshed.", true);
        }))
        .subscribe();
}

async function loadConversations() {
    const { data, error } = await supabase
        .from("support_conversations")
        .select("id,customer_id,created_at,is_locked,profile:profiles!support_conversations_customer_id_fkey(full_name,email)")
        .order("updated_at", { ascending: false });
    if (error) {
        throw error;
    }

    conversations = data ?? [];
    const unreadCounts = await getUnreadCounts();
    conversationList.replaceChildren();
    conversations.forEach((conversation) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.id = conversation.id;
        button.classList.toggle("is-active", button.dataset.id === currentConversationId);
        const name = document.createElement("strong");
        name.textContent = conversation.profile?.full_name || "Customer";
        const email = document.createElement("small");
        email.textContent = conversation.profile?.email || "Customer account";
        const unreadCount = unreadCounts.get(conversation.id) ?? 0;
        const unread = document.createElement("span");
        unread.className = "conversation-unread-badge";
        unread.hidden = unreadCount === 0;
        unread.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
        unread.setAttribute("aria-label", `${unreadCount} unread messages`);
        button.append(name, email, unread);
        button.addEventListener("click", () => selectConversation(conversation).catch((error) => {
            console.error("Could not open customer conversation.", error);
            setStatus("This conversation could not be opened.", true);
        }));
        item.append(button);
        conversationList.append(item);
    });

    conversationListEmpty.hidden = Boolean(conversations.length);
    if (currentConversationId) {
        const refreshed = conversations.find((conversation) => conversation.id === currentConversationId);
        if (refreshed) {
            document.getElementById("chatTitle").textContent =
                refreshed.profile?.full_name || refreshed.profile?.email || "Customer conversation";
            updateConversationState(Boolean(refreshed.is_locked));
        }
    } else if (conversations[0]) {
        await selectConversation(conversations[0]);
    }
}

async function startCustomerConversation() {
    const { data: conversationId, error } = await supabase.rpc("ensure_velona_support_conversation");
    if (error) {
        throw error;
    }

    currentConversationId = conversationId;
    setStatus("You are connected to the Velona Hotel support team.");
    const { data: conversation, error: conversationError } = await supabase
        .from("support_conversations")
        .select("is_locked")
        .eq("id", conversationId)
        .single();
    if (conversationError) {
        throw conversationError;
    }
    updateConversationState(Boolean(conversation.is_locked));
    await loadMessages(conversationId);
    await markConversationRead(conversationId);
    await refreshConversationBadges();
    messageChannel = supabase.channel(`velona-chat-${conversationId}`)
        .on("postgres_changes", {
            event: "INSERT",
            schema: "public",
            table: "support_messages",
            filter: `conversation_id=eq.${conversationId}`
        }, async () => {
            try {
                await loadMessages(conversationId);
                await markConversationRead(conversationId);
            } catch (error) {
                console.error("Could not refresh chat messages.", error);
                setStatus("New messages could not be loaded. Please reload.", true);
            }
        })
        .on("postgres_changes", {
            event: "UPDATE",
            schema: "public",
            table: "support_conversations",
            filter: `id=eq.${conversationId}`
        }, () => refreshCurrentConversationLock(conversationId).catch((error) => {
            console.error("Could not refresh conversation lock state.", error);
            setStatus("The conversation status could not be refreshed.", true);
        }))
        .subscribe();
}

async function initializeChat() {
    try {
        currentUser = await getCurrentUser();
        if (!currentUser) {
            showLogin();
            return;
        }
        monitorForcedSignOut(() => window.location.replace("welcome.html"));
        supabase = await getSupabaseClient();

        if (isAdminEmail(currentUser.email)) {
            isAdmin = true;
            chatExperience.hidden = false;
            inbox.hidden = false;
            document.getElementById("adminDashboardLink").hidden = false;
            document.getElementById("chatEyebrow").textContent = "ADMIN INBOX";
            document.getElementById("chatTitle").textContent = "Select a customer conversation";
            document.getElementById("chatEmpty").textContent = "Select a customer to read and reply to their messages.";
            input.placeholder = "Reply to the customer…";
            sendButton.disabled = true;
            await loadConversations();
            inboxChannel = supabase.channel("velona-support-inbox")
                .on("postgres_changes", { event: "*", schema: "public", table: "support_conversations" }, () => {
                    loadConversations().catch((error) => {
                        console.error("Could not refresh customer conversations.", error);
                        setStatus("The inbox could not be refreshed.", true);
                    });
                })
                .on("postgres_changes", { event: "INSERT", schema: "public", table: "support_messages" }, () => {
                    loadConversations().catch((error) => {
                        console.error("Could not refresh customer conversations.", error);
                        setStatus("The inbox could not be refreshed.", true);
                    });
                })
                .subscribe();
            return;
        }

        if (currentUser.isBlocked) {
            chatExperience.hidden = false;
            form.hidden = true;
            setStatus("Your account is restricted from chat. Please contact the hotel by email.", true);
            return;
        }
        chatNameGate.hidden = false;
        customerNameInput.focus();
    } catch (error) {
        console.error("Could not open customer support chat.", error);
        chatExperience.hidden = false;
        setStatus(error.message || "Chat could not be loaded. Please try again later.", true);
        sendButton.disabled = true;
    }
}

customerNameInput.addEventListener("input", () => customerNameInput.setCustomValidity(""));

chatNameForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const customerName = customerNameInput.value.trim();
    customerNameInput.setCustomValidity(customerName ? "" : "Enter your name.");
    if (!chatNameForm.reportValidity()) {
        return;
    }

    chatStartButton.disabled = true;
    chatNameStatus.textContent = "Connecting you to the hotel…";
    chatNameStatus.classList.remove("is-error");
    try {
        const { error } = await supabase
            .from("profiles")
            .update({ full_name: customerName })
            .eq("id", currentUser.uid);
        if (error) {
            throw error;
        }
        currentUser.fullName = customerName;
        await startCustomerConversation();
        chatNameGate.hidden = true;
        chatExperience.hidden = false;
        form.hidden = currentConversationLocked && !isAdmin;
    } catch (error) {
        console.error("Could not start customer support chat.", error);
        chatNameStatus.textContent = error.message || "Could not start the chat. Please try again.";
        chatNameStatus.classList.add("is-error");
    } finally {
        chatStartButton.disabled = false;
    }
});

chatLockToggle.addEventListener("click", async () => {
    if (!isAdmin || !currentConversationId) {
        return;
    }

    chatLockToggle.disabled = true;
    try {
        const { error } = await supabase.rpc("set_velona_support_conversation_locked", {
            p_conversation_id: currentConversationId,
            p_is_locked: !currentConversationLocked
        });
        if (error) {
            throw error;
        }
        currentConversationLocked = !currentConversationLocked;
        updateConversationState(currentConversationLocked);
        setStatus(currentConversationLocked ? "Conversation locked. The customer can still read messages." : "Conversation unlocked.");
    } catch (error) {
        console.error("Could not update conversation lock.", error);
        setStatus(error.message || "The conversation lock could not be updated.", true);
        chatLockToggle.disabled = false;
        return;
    }

    try {
        await loadConversations();
    } catch (error) {
        console.error("Conversation lock changed, but the inbox could not be refreshed.", error);
        setStatus("The lock was changed, but the inbox could not be refreshed. Reload the page.", true);
    } finally {
        chatLockToggle.disabled = false;
    }
});

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = input.value.trim();
    if (!body || !currentConversationId || !currentUser) {
        return;
    }

    sendButton.disabled = true;
    setStatus("Sending message…");
    try {
        const { error } = await supabase.rpc("send_velona_support_message", {
            p_conversation_id: currentConversationId,
            p_body: body
        });
        if (error) {
            throw error;
        }
        input.value = "";
        setStatus("Message sent.");
        await loadMessages(currentConversationId);
    } catch (error) {
        console.error("Could not send chat message.", error);
        setStatus(error.message || "Your message could not be sent.", true);
    } finally {
        sendButton.disabled = currentConversationLocked && !isAdmin;
    }
});

initializeChat();
