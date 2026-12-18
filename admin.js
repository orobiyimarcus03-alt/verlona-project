import { ADMIN_EMAIL } from "./auth.js";
import { getSupabaseClient } from "./supabase-client.js";

const loginView = document.getElementById("adminLogin");
const dashboardView = document.getElementById("adminDashboard");
const loginForm = document.getElementById("adminLoginForm");
const emailInput = document.getElementById("adminEmail");
const passwordInput = document.getElementById("adminPassword");
const loginButton = document.getElementById("adminLoginButton");
const authStatus = document.getElementById("adminAuthStatus");
const logoutButton = document.getElementById("adminLogoutButton");
const searchForm = document.getElementById("bookingSearchForm");
const searchInput = document.getElementById("bookingSearch");
const bookingRows = document.getElementById("adminBookingRows");
const emptyBookingState = document.getElementById("bookingEmptyState");
const emptyGuestState = document.getElementById("guestEmptyState");
const bookingDialog = document.getElementById("bookingDialog");
const bookingEditForm = document.getElementById("bookingEditForm");
const bookingEditStatus = document.getElementById("bookingEditStatus");
const menuToggle = document.getElementById("adminMenuToggle");
const dashboardShell = document.getElementById("adminDashboard");
const notificationToggle = document.getElementById("notificationToggle");
const toast = document.getElementById("adminToast");
const roomTypeForm = document.getElementById("roomTypeForm");
const roomUnitForm = document.getElementById("roomUnitForm");
const roomTypeStatus = document.getElementById("roomTypeStatus");
const roomUnitStatus = document.getElementById("roomUnitStatus");
const guestManagementStatus = document.getElementById("guestManagementStatus");
const adminUnreadBadge = document.getElementById("adminUnreadBadge");

let currency = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0
});

let supabase;
let toastTimeout;
let liveRefreshTimeout;
let roomTypes = [];
let adminUserId;
let bookings = [];
let currentSettings = {};
let bookingPage = 1;
let activities = [];
let activePage = "dashboard";
const pageSize = 20;
const adminPages = {
    dashboard: "Dashboard",
    bookings: "Bookings",
    rooms: "Rooms",
    customers: "Customers",
    payments: "Payments",
    analytics: "Analytics",
    notifications: "Notifications",
    activity: "Activity Logs",
    settings: "Settings"
};

emailInput.value = ADMIN_EMAIL;

function showAuthStatus(message, isError = false) {
    authStatus.textContent = message;
    authStatus.classList.toggle("is-error", isError);
}

function showToast(message, isError = false) {
    window.clearTimeout(toastTimeout);
    toast.textContent = message;
    toast.classList.toggle("is-error", isError);
    toast.hidden = false;
    toastTimeout = window.setTimeout(() => {
        toast.hidden = true;
    }, 4000);
}

async function refreshAdminUnreadMessages() {
    if (!adminUnreadBadge) {
        return;
    }

    const { data, error } = await supabase.rpc("get_velona_support_unread_counts");
    if (error) {
        throw error;
    }
    const unreadCount = (data ?? []).reduce((total, row) => total + Number(row.unread_count || 0), 0);
    adminUnreadBadge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
    adminUnreadBadge.hidden = unreadCount === 0;
    adminUnreadBadge.setAttribute("aria-label", `${unreadCount} unread guest messages`);
}

function setFormStatus(element, message, isError = false) {
    element.textContent = message;
    element.classList.toggle("is-error", isError);
}

function mapAuthError(error) {
    if (error?.message?.toLowerCase().includes("invalid login credentials")) {
        return "The email or password is incorrect.";
    }
    if (error?.message?.toLowerCase().includes("email not confirmed")) {
        return "Confirm the administrator email address before signing in.";
    }
    return error instanceof Error ? error.message : "Admin sign-in failed. Please try again.";
}

async function signOutAfterRejectedAccess() {
    const { error } = await supabase.auth.signOut();
    if (error) {
        console.error("Could not clear the rejected admin session.", error);
    }
}

async function showAdminDashboard(user) {
    if (!user || user.email?.trim().toLowerCase() !== ADMIN_EMAIL) {
        await signOutAfterRejectedAccess();
        throw new Error(`Only ${ADMIN_EMAIL} can access the admin dashboard.`);
    }
    if (!user.email_confirmed_at) {
        await signOutAfterRejectedAccess();
        throw new Error("Verify the administrator email address before signing in.");
    }

    const { data: isAdmin, error } = await supabase.rpc("is_velona_admin");
    if (error) {
        await signOutAfterRejectedAccess();
        throw new Error(`The server could not verify admin permissions: ${error.message}`);
    }
    if (isAdmin !== true) {
        await signOutAfterRejectedAccess();
        throw new Error("This verified account is not authorized as the Velona administrator.");
    }

    adminUserId = user.id;
    const emailName = user.email.split("@")[0];
    document.getElementById("adminGreetingName").textContent =
        emailName.toLowerCase().startsWith("orobiyi")
            ? "Orobiyi"
            : emailName.split(/[._-]/)[0] || "Administrator";
    loginView.hidden = true;
    dashboardView.hidden = false;
    showAdminPage(new URLSearchParams(window.location.search).get("page"));
    const { error: activityError } = await supabase.rpc("record_velona_admin_activity", {
        p_action: "admin_login",
        p_description: "Administrator signed in to the dashboard."
    });
    if (activityError) {
        console.error("Could not record admin login activity.", activityError);
        showToast(activityError.message || "Could not record the login activity.", true);
    }
    await loadAdminData(true);
    if (currentSettings.notifications?.checkins !== false) {
        try {
            await notifyUpcomingCheckIns();
        } catch (reminderError) {
            console.error("Could not check upcoming guest arrivals.", reminderError);
            showToast(reminderError.message || "Could not check tomorrow's check-ins.", true);
        }
    }
    try {
        await refreshAdminUnreadMessages();
    } catch (error) {
        console.error("Could not load unread guest message notifications.", error);
        showToast(error.message || "Unread guest message notifications could not be loaded.", true);
    }
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            refreshAdminUnreadMessages().catch((error) => {
                console.error("Could not refresh unread guest message notifications.", error);
            });
        }
    });
    subscribeToAdminChanges();
}

function showAdminPage(page) {
    activePage = Object.hasOwn(adminPages, page) ? page : "dashboard";
    document.querySelectorAll("[data-admin-page]").forEach((section) => {
        section.hidden = section.dataset.adminPage !== activePage;
    });
    document.querySelectorAll("[data-admin-nav]").forEach((link) => {
        const selected = link.dataset.adminNav === activePage;
        link.classList.toggle("is-active", selected);
        if (selected) {
            link.setAttribute("aria-current", "page");
        } else {
            link.removeAttribute("aria-current");
        }
    });
    document.getElementById("adminBreadcrumbCurrent").textContent = adminPages[activePage];
    document.title = `${adminPages[activePage]} | Admin | Velona Hotel`;
    searchForm.hidden = activePage !== "bookings";
}

function navigateAdminPage(page) {
    const activePageName = Object.hasOwn(adminPages, page) ? page : "dashboard";
    const url = new URL(window.location.href);
    url.search = `?page=${encodeURIComponent(activePageName)}`;
    if (url.href !== window.location.href) {
        window.history.pushState(null, "", url);
    }
    showAdminPage(activePageName);
}

document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
        return;
    }

    const link = event.target.closest("a[href]");
    if (
        !link
        || event.defaultPrevented
        || event.button !== 0
        || event.metaKey
        || event.ctrlKey
        || event.shiftKey
        || event.altKey
    ) {
        return;
    }

    const destination = new URL(link.href, window.location.href);
    if (
        destination.origin !== window.location.origin
        || destination.pathname !== window.location.pathname
        || !destination.searchParams.has("page")
    ) {
        return;
    }

    event.preventDefault();
    navigateAdminPage(destination.searchParams.get("page"));
});

window.addEventListener("popstate", () => {
    showAdminPage(new URLSearchParams(window.location.search).get("page"));
});

async function loadAdminSummary() {
    const { data, error } = await supabase.rpc("get_velona_admin_summary");
    if (error) {
        throw error;
    }

    const summary = Array.isArray(data) ? data[0] : data;
    document.getElementById("statTotalBookings").textContent = summary.total_bookings;
    document.getElementById("statTotalRevenue").textContent = currency.format(summary.total_revenue);
    document.getElementById("statAvailableRooms").textContent = summary.available_rooms;
    document.getElementById("statOccupiedRooms").textContent = summary.occupied_rooms;
}

function createCell(text) {
    const cell = document.createElement("td");
    cell.textContent = text;
    return cell;
}

function formatDate(value) {
    const format = currentSettings.dateFormat || "en-NG";
    return new Date(`${value}T12:00:00`).toLocaleDateString(format, {
        timeZone: currentSettings.timezone || "Africa/Lagos"
    });
}

async function loadBookings() {
    const pageLength = 1000;
    const loaded = [];
    for (let offset = 0; ; offset += pageLength) {
        const { data, error } = await supabase
            .from("bookings")
            .select("id,guest_id,guest_name,guest_email,guest_phone,check_in,check_out,guest_count,price_per_night,total_price,payment_method,payment_status,status,created_at,updated_at,room:hotel_rooms!bookings_room_id_fkey(id,room_number,room_type:room_types(name,category))")
            .order("created_at", { ascending: false })
            .range(offset, offset + pageLength - 1);
        if (error) {
            throw error;
        }
        loaded.push(...(data ?? []));
        if (!data || data.length < pageLength) {
            break;
        }
    }
    bookings = loaded;
    renderBookings();
    renderRecentBookings();
    renderPayments();
    renderRoomAvailability();
}

function filterBookings() {
    bookingPage = 1;
    renderBookings();
}

function filteredBookings() {
    const queries = [
        searchInput.value,
        document.getElementById("bookingSearchFilter").value
    ].map((query) => query.trim().toLowerCase()).filter(Boolean);
    const statusFilter = document.getElementById("bookingStatusFilter").value;
    const paymentFilter = document.getElementById("paymentStatusFilter").value;
    const dateFilter = document.getElementById("bookingDateFilter").value;
    const sort = document.getElementById("bookingSort").value;
    const matches = bookings.filter((booking) => {
        const searchText = [
            booking.id, booking.guest_name, booking.guest_email, booking.guest_phone,
            booking.room?.room_number, booking.room?.room_type?.name,
            booking.room?.room_type?.category, booking.status, booking.payment_status
        ].join(" ").toLowerCase();
        return queries.every((query) => searchText.includes(query))
            && (!statusFilter || booking.status === statusFilter)
            && (!paymentFilter || booking.payment_status === paymentFilter)
            && (!dateFilter || booking.check_in === dateFilter);
    });
    const sorters = {
        created_desc: (a, b) => b.created_at.localeCompare(a.created_at),
        checkin_asc: (a, b) => a.check_in.localeCompare(b.check_in),
        checkin_desc: (a, b) => b.check_in.localeCompare(a.check_in),
        guest_asc: (a, b) => a.guest_name.localeCompare(b.guest_name),
        price_desc: (a, b) => Number(b.total_price) - Number(a.total_price),
        price_asc: (a, b) => Number(a.total_price) - Number(b.total_price)
    };
    return matches.sort(sorters[sort] || sorters.created_desc);
}

function renderBookings() {
    const results = filteredBookings();
    const pageCount = Math.max(1, Math.ceil(results.length / pageSize));
    bookingPage = Math.min(bookingPage, pageCount);
    const start = (bookingPage - 1) * pageSize;
    const currentPageBookings = results.slice(start, start + pageSize);
    bookingRows.replaceChildren();
    currentPageBookings.forEach((booking) => {
        const row = document.createElement("tr");
        const idCell = createCell(booking.id.slice(0, 8).toUpperCase());
        idCell.title = booking.id;
        row.append(idCell);

        const guestCell = createCell(booking.guest_name);
        row.append(guestCell);

        const contactCell = createCell(booking.guest_email);
        const phone = document.createElement("small");
        phone.textContent = booking.guest_phone || "No phone recorded";
        contactCell.append(phone);
        row.append(contactCell);

        const roomCell = createCell(
            `${booking.room?.room_number ? `Room ${booking.room.room_number} · ` : ""}${booking.room?.room_type?.name ?? "Unavailable"}`
        );
        const category = document.createElement("small");
        category.textContent = booking.room?.room_type?.category ?? "Room";
        roomCell.append(category);
        row.append(roomCell);
        row.append(createCell(formatDate(booking.check_in)));
        row.append(createCell(formatDate(booking.check_out)));
        row.append(createCell(String(Math.max(0, Math.round(
            (new Date(`${booking.check_out}T12:00:00`) - new Date(`${booking.check_in}T12:00:00`)) / 86400000
        )))));
        row.append(createCell(currency.format(booking.price_per_night)));
        row.append(createCell(currency.format(booking.total_price)));
        row.append(createCell(booking.payment_method));
        const paymentCell = createCell(booking.payment_status.replaceAll("_", " "));
        paymentCell.className = `is-${booking.payment_status}`;
        row.append(paymentCell);
        const statusCell = createCell(booking.status.replaceAll("_", " "));
        statusCell.className = `is-${booking.status}`;
        row.append(statusCell);

        const actionCell = document.createElement("td");
        const actionWrap = document.createElement("div");
        actionWrap.className = "admin-table__actions";
        const editButton = document.createElement("button");
        editButton.className = "admin-inline-button";
        editButton.type = "button";
        editButton.textContent = "View / edit";
        editButton.addEventListener("click", () => openBookingEditor(booking));
        actionWrap.append(editButton);
        if (booking.status !== "cancelled" && booking.status !== "checked_out") {
            const cancelButton = document.createElement("button");
            cancelButton.className = "admin-inline-button";
            cancelButton.type = "button";
            cancelButton.textContent = "Cancel";
            cancelButton.addEventListener("click", () => cancelBooking(booking, cancelButton));
            actionWrap.append(cancelButton);
        }
        actionCell.append(actionWrap);
        row.append(actionCell);
        bookingRows.append(row);
    });

    emptyBookingState.hidden = results.length > 0;
    emptyBookingState.textContent = bookings.length
        ? "No bookings match the selected filters."
        : "No bookings yet.";
    document.getElementById("bookingPageStatus").textContent = `Page ${bookingPage} of ${pageCount}`;
    document.getElementById("bookingPreviousPage").disabled = bookingPage <= 1;
    document.getElementById("bookingNextPage").disabled = bookingPage >= pageCount;
}

function renderPayments() {
    const body = document.getElementById("adminPaymentRows");
    const empty = document.getElementById("paymentEmptyState");
    const query = document.getElementById("paymentSearch").value.trim().toLowerCase();
    const statusFilter = document.getElementById("paymentPageStatusFilter").value;
    const filtered = bookings.filter((booking) => {
        const searchable = `${booking.id} ${booking.guest_name} ${booking.guest_email}`.toLowerCase();
        return (!query || searchable.includes(query))
            && (!statusFilter || booking.payment_status === statusFilter);
    });
    body.replaceChildren();
    filtered.forEach((booking) => {
        const row = document.createElement("tr");
        const id = createCell(booking.id.slice(0, 8).toUpperCase());
        id.title = booking.id;
        row.append(id, createCell(`${booking.guest_name} · ${booking.guest_email}`));
        row.append(createCell(currency.format(booking.total_price)));
        row.append(createCell(booking.payment_method));
        const paymentStatus = createCell(booking.payment_status.replaceAll("_", " "));
        paymentStatus.className = `is-${booking.payment_status}`;
        row.append(paymentStatus);
        row.append(createCell(formatDate((booking.updated_at || booking.created_at).slice(0, 10))));
        const actionCell = document.createElement("td");
        const edit = document.createElement("button");
        edit.className = "admin-inline-button";
        edit.type = "button";
        edit.textContent = "Update";
        edit.addEventListener("click", () => openBookingEditor(booking));
        actionCell.append(edit);
        row.append(actionCell);
        body.append(row);
    });
    empty.hidden = filtered.length > 0;
    empty.textContent = bookings.length ? "No payment records match these filters." : "No payment records yet.";
}

function renderRoomAvailability() {
    const list = document.getElementById("adminRoomAvailability");
    list.replaceChildren();
    if (!roomTypes.length) {
        const empty = document.createElement("p");
        empty.className = "admin-booking-empty";
        empty.textContent = "No room inventory is configured.";
        list.append(empty);
        return;
    }
    const todayDate = new Date();
    const today = [
        todayDate.getFullYear(),
        String(todayDate.getMonth() + 1).padStart(2, "0"),
        String(todayDate.getDate()).padStart(2, "0")
    ].join("-");
    const occupiedIds = new Set(bookings
        .filter((booking) => ["pending", "confirmed", "checked_in"].includes(booking.status)
            && booking.check_in <= today && booking.check_out > today)
        .map((booking) => booking.room?.id)
        .filter(Boolean));
    roomTypes.slice(0, 6).forEach((type) => {
        const units = (type.hotel_rooms ?? []).filter((unit) => unit.is_active);
        const available = units.filter((unit) => !occupiedIds.has(unit.id)).length;
        const item = document.createElement("div");
        item.className = "admin-room-availability__item";
        const name = document.createElement("strong");
        name.textContent = type.name;
        const count = document.createElement("span");
        count.textContent = `${available} of ${units.length} available today`;
        item.append(name, count);
        list.append(item);
    });
}

function renderRecentBookings() {
    const container = document.getElementById("adminRecentBookings");
    container.replaceChildren();
    const recent = [...bookings]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 5);
    if (!recent.length) {
        const empty = document.createElement("p");
        empty.className = "admin-booking-empty";
        empty.textContent = "No bookings yet.";
        container.append(empty);
        return;
    }
    recent.forEach((booking) => {
        const item = document.createElement("article");
        item.className = "admin-recent-booking";
        const guest = document.createElement("strong");
        guest.textContent = booking.guest_name;
        const detail = document.createElement("span");
        detail.textContent = `${booking.room?.room_type?.name ?? "Room"} · ${formatDate(booking.check_in)}`;
        const status = document.createElement("span");
        status.className = `admin-status-badge is-${booking.status}`;
        status.textContent = booking.status.replaceAll("_", " ");
        item.append(guest, detail, status);
        container.append(item);
    });
}

async function cancelBooking(booking, button) {
    if (!window.confirm(`Cancel booking ${booking.id.slice(0, 8)} for ${booking.guest_name}?`)) {
        return;
    }
    button.disabled = true;
    try {
        const { error } = await supabase.rpc("admin_set_velona_booking_status", {
            p_booking_id: booking.id,
            p_status: "cancelled"
        });
        if (error) {
            throw error;
        }
        showToast("Booking cancelled; the room is available for those dates.");
        await loadAdminData();
    } catch (error) {
        console.error("Could not cancel booking.", error);
        showToast(error.message || "Could not cancel this booking.", true);
        button.disabled = false;
    }
}

function openBookingEditor(booking) {
    document.getElementById("editBookingId").value = booking.id;
    document.getElementById("editGuestName").value = booking.guest_name;
    document.getElementById("editGuestEmail").value = booking.guest_email;
    document.getElementById("editGuestPhone").value = booking.guest_phone || "";
    document.getElementById("editCheckIn").value = booking.check_in;
    document.getElementById("editCheckOut").value = booking.check_out;
    document.getElementById("editGuestCount").value = booking.guest_count;
    document.getElementById("editBookingStatus").value = booking.status;
    document.getElementById("editPaymentMethod").value = booking.payment_method;
    document.getElementById("editPaymentStatus").value = booking.payment_status;
    const roomSelect = document.getElementById("editRoomId");
    roomSelect.replaceChildren();
    roomTypes.forEach((type) => (type.hotel_rooms ?? []).forEach((unit) => {
        const option = new Option(
            `${unit.room_number} · ${type.name}${unit.is_active ? "" : " · unavailable"}`,
            unit.id
        );
        option.disabled = !unit.is_active;
        option.selected = unit.id === booking.room?.id;
        roomSelect.append(option);
    }));
    setFormStatus(bookingEditStatus, "");
    bookingDialog.showModal();
}

async function saveBookingEdit(event) {
    event.preventDefault();
    const saveButton = document.getElementById("saveBookingEdit");
    saveButton.disabled = true;
    setFormStatus(bookingEditStatus, "Saving booking changes…");
    try {
        const { error } = await supabase.rpc("admin_update_velona_booking", {
            p_booking_id: document.getElementById("editBookingId").value,
            p_guest_name: document.getElementById("editGuestName").value.trim(),
            p_guest_email: document.getElementById("editGuestEmail").value.trim(),
            p_guest_phone: document.getElementById("editGuestPhone").value.trim(),
            p_room_id: document.getElementById("editRoomId").value,
            p_check_in: document.getElementById("editCheckIn").value,
            p_check_out: document.getElementById("editCheckOut").value,
            p_guest_count: Number(document.getElementById("editGuestCount").value),
            p_status: document.getElementById("editBookingStatus").value,
            p_payment_method: document.getElementById("editPaymentMethod").value,
            p_payment_status: document.getElementById("editPaymentStatus").value
        });
        if (error) {
            throw error;
        }
        setFormStatus(bookingEditStatus, "Booking saved.");
        showToast("Booking details updated.");
        await loadAdminData();
        window.setTimeout(() => bookingDialog.close(), 350);
    } catch (error) {
        console.error("Could not save booking changes.", error);
        setFormStatus(bookingEditStatus, error.message || "Could not save this booking.", true);
    } finally {
        saveButton.disabled = false;
    }
}

function exportBookingsCsv() {
    const rows = filteredBookings();
    if (!rows.length) {
        showToast("There are no matching bookings to export.", true);
        return;
    }
    const headers = [
        "Booking ID", "Guest", "Email", "Phone", "Room number", "Room category",
        "Check-in", "Check-out", "Nights", "Price per night", "Total price",
        "Payment method", "Payment status", "Booking status"
    ];
    const csvEscape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const content = [headers, ...rows.map((booking) => [
        booking.id, booking.guest_name, booking.guest_email, booking.guest_phone,
        booking.room?.room_number, booking.room?.room_type?.category,
        booking.check_in, booking.check_out,
        Math.round((new Date(`${booking.check_out}T12:00:00`) - new Date(`${booking.check_in}T12:00:00`)) / 86400000),
        booking.price_per_night, booking.total_price, booking.payment_method,
        booking.payment_status, booking.status
    ])].map((row) => row.map(csvEscape).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `velona-bookings-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
}

async function loadAnalytics() {
    const period = document.getElementById("analyticsPeriod").value;
    const { data, error } = await supabase.rpc("get_velona_admin_analytics", {
        p_period: period
    });
    if (error) {
        throw error;
    }

    const values = data ?? [];
    const renderChart = (chart, metric, describe) => {
        chart.replaceChildren();
        const maximum = Math.max(1, ...values.map((item) => Number(item[metric])));
        values.forEach((item) => {
            const column = document.createElement("div");
            column.className = "admin-chart-column";
            const bar = document.createElement("div");
            bar.className = "admin-chart-bar";
            bar.style.height = `${Math.max(3, (Number(item[metric]) / maximum) * 100)}%`;
            bar.title = describe(item);
            bar.setAttribute("aria-label", bar.title);
            const label = document.createElement("span");
            label.textContent = item.period_label;
            label.title = item.period_label;
            column.append(bar, label);
            chart.append(column);
        });
    };
    renderChart(
        document.getElementById("adminAnalytics"),
        "booking_count",
        (item) => `${item.booking_count} bookings · ${currency.format(item.collected_revenue)} collected`
    );
    renderChart(
        document.getElementById("dashboardRevenueChart"),
        "collected_revenue",
        (item) => `${currency.format(item.collected_revenue)} collected`
    );
    const totalBookings = values.reduce((total, item) => total + Number(item.booking_count), 0);
    const revenue = values.reduce((total, item) => total + Number(item.collected_revenue), 0);
    document.getElementById("adminAnalyticsSummary").textContent =
        `${totalBookings} bookings · ${currency.format(revenue)} collected in the selected ${period} view.`;
    document.getElementById("dashboardRevenueSummary").textContent =
        `${currency.format(revenue)} collected over the last 12 ${period === "weekly" ? "weeks" : "months"}.`;
}

async function loadActivity() {
    const { data, error } = await supabase
        .from("admin_activity_logs")
        .select("actor_email,action,description,created_at")
        .order("created_at", { ascending: false })
        .limit(30);
    if (error) {
        throw error;
    }
    activities = data ?? [];
    renderActivityList(document.getElementById("adminActivityList"), activities, "No activity recorded yet.");
    renderActivityList(
        document.getElementById("adminRecentActivities"),
        activities.slice(0, 5),
        "No activity recorded yet."
    );
    const notifications = activities.filter((activity) =>
        ["booking_created", "booking_cancelled", "payment_updated"].includes(activity.action)
    );
    renderActivityList(
        document.getElementById("adminNotificationsList"),
        notifications,
        "No booking or payment notifications yet."
    );
}

function renderActivityList(list, entries, emptyMessage) {
    list.replaceChildren();
    if (!entries.length) {
        const empty = document.createElement("p");
        empty.className = "admin-booking-empty";
        empty.textContent = emptyMessage;
        list.append(empty);
        return;
    }
    entries.forEach((activity) => {
        const item = document.createElement("article");
        item.className = "admin-activity-item";
        const description = document.createElement("strong");
        description.textContent = activity.description;
        const detail = document.createElement("span");
        const time = new Date(activity.created_at).toLocaleString(
            currentSettings.dateFormat || "en-NG",
            { timeZone: currentSettings.timezone || "Africa/Lagos" }
        );
        detail.textContent = `${activity.actor_email} · ${time}`;
        item.append(description, detail);
        list.append(item);
    });
}

async function notifyUpcomingCheckIns() {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowDate = [
        tomorrow.getFullYear(),
        String(tomorrow.getMonth() + 1).padStart(2, "0"),
        String(tomorrow.getDate()).padStart(2, "0")
    ].join("-");
    const { count, error } = await supabase
        .from("bookings")
        .select("id", { count: "exact", head: true })
        .eq("check_in", tomorrowDate)
        .in("status", ["pending", "confirmed"]);
    if (error) {
        throw error;
    }
    if (count) {
        showToast(`${count} guest check-in${count === 1 ? "" : "s"} scheduled for tomorrow.`);
    }
}

function applyPreferences() {
    const requestedTheme = currentSettings.theme || "dark";
    const isLight = requestedTheme === "light"
        || (requestedTheme === "system" && window.matchMedia("(prefers-color-scheme: light)").matches);
    document.documentElement.dataset.theme = isLight ? "light" : "dark";
    document.documentElement.classList.toggle("admin-high-contrast", currentSettings.highContrast === true);
    document.documentElement.classList.toggle("admin-reduced-motion", currentSettings.reducedMotion === true);
    document.documentElement.style.setProperty(
        "--admin-font-scale",
        `${Number(currentSettings.fontScale || 100) / 100}`
    );
    const currencyCode = "NGN";
    currency = new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: currencyCode,
        maximumFractionDigits: 0
    });
    document.getElementById("themePreview").textContent =
        `Theme preview · ${isLight ? "Light" : "Dark"} · Velona Hotel`;
    const notifications = currentSettings.notifications || {};
    document.getElementById("notifyBookings").checked = notifications.bookings !== false;
    document.getElementById("notifyCancellations").checked = notifications.cancellations !== false;
    document.getElementById("notifyPayments").checked = notifications.payments !== false;
    document.getElementById("notifyCheckins").checked = notifications.checkins !== false;
    document.getElementById("emailNotifications").checked = notifications.email === true;
    document.getElementById("themePreference").value = requestedTheme;
    document.getElementById("fontScale").value = String(currentSettings.fontScale || 100);
    document.getElementById("highContrast").checked = currentSettings.highContrast === true;
    document.getElementById("reducedMotion").checked = currentSettings.reducedMotion === true;
    document.getElementById("languagePreference").value = currentSettings.language || "en";
    document.getElementById("timezonePreference").value = currentSettings.timezone || "Africa/Lagos";
    document.getElementById("dateFormatPreference").value = currentSettings.dateFormat || "en-NG";
    document.getElementById("currencyPreference").value = currentSettings.currency || "NGN";
}

async function saveSettings(statusElement, settings) {
    const updated = { ...currentSettings, ...settings };
    const { error } = await supabase.from("admin_settings").upsert({
        admin_id: adminUserId,
        settings: updated,
        updated_at: new Date().toISOString()
    });
    if (error) {
        throw error;
    }
    currentSettings = updated;
    applyPreferences();
    if (statusElement) {
        setFormStatus(statusElement, "Settings saved to your admin account.");
    }
}

async function loadSettings() {
    const { data, error } = await supabase
        .from("admin_settings")
        .select("settings")
        .eq("admin_id", adminUserId)
        .maybeSingle();
    if (error) {
        throw error;
    }
    currentSettings = data?.settings ?? {};
    applyPreferences();

    const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("full_name,email,phone,avatar_url")
        .eq("id", adminUserId)
        .single();
    if (profileError) {
        throw profileError;
    }
    document.getElementById("adminProfileName").value = profile.full_name || "";
    document.getElementById("adminProfileEmail").value = profile.email;
    document.getElementById("adminProfilePhone").value = profile.phone || "";
    const avatar = document.querySelector(".admin-user__avatar");
    avatar.textContent = (profile.full_name || "Admin").split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
    avatar.title = profile.full_name || "Administrator";
    avatar.dataset.avatarUrl = profile.avatar_url || "";
    if (profile.avatar_url) {
        avatar.style.backgroundImage = `url("${profile.avatar_url}")`;
        avatar.textContent = "";
    }
}

async function loadAdminData(includeSettings = false) {
    try {
        if (includeSettings || activePage === "settings") {
            try {
                await loadSettings();
            } catch (settingsError) {
                console.error("Could not load admin settings.", settingsError);
                showToast(settingsError.message || "Could not load admin settings.", true);
            }
        }
        if (["dashboard", "bookings", "customers", "payments"].includes(activePage)) {
            const sharedLoads = [loadBookings()];
            if (["dashboard", "bookings", "payments"].includes(activePage)) {
                sharedLoads.push(loadRoomTypes());
            }
            await Promise.all(sharedLoads);
        }

        const pageLoads = {
            dashboard: [loadAdminSummary(), loadAnalytics(), loadActivity()],
            bookings: [],
            rooms: [loadRoomTypes()],
            customers: [loadGuests()],
            payments: [],
            analytics: [loadAnalytics()],
            notifications: [loadActivity()],
            activity: [loadActivity()],
            settings: []
        };
        await Promise.all(pageLoads[activePage] || []);
    } catch (error) {
        console.error("Could not load admin data.", error);
        showToast(error.message || "Could not load hotel management data.", true);
    }
}

async function saveAdminProfile(event) {
    event.preventDefault();
    const submit = event.currentTarget.querySelector('button[type="submit"]');
    const status = document.getElementById("adminProfileStatus");
    submit.disabled = true;
    setFormStatus(status, "Saving profile…");
    try {
        let avatarUrl = document.querySelector(".admin-user__avatar").dataset.avatarUrl || "";
        const file = document.getElementById("adminProfilePhoto").files[0];
        if (file) {
            if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
                throw new Error("Choose a JPG, PNG, or WebP profile photo no larger than 2 MB.");
            }
            const extension = file.type.split("/")[1].replace("jpeg", "jpg");
            const path = `${adminUserId}/admin-avatar-${Date.now()}.${extension}`;
            const { error: uploadError } = await supabase.storage
                .from("velona-profile-photos")
                .upload(path, file, { contentType: file.type, upsert: true });
            if (uploadError) {
                throw uploadError;
            }
            avatarUrl = supabase.storage.from("velona-profile-photos").getPublicUrl(path).data.publicUrl;
        }
        const { error } = await supabase.rpc("admin_update_velona_profile", {
            p_full_name: document.getElementById("adminProfileName").value.trim(),
            p_phone: document.getElementById("adminProfilePhone").value.trim(),
            p_avatar_url: avatarUrl
        });
        if (error) {
            throw error;
        }
        const avatar = document.querySelector(".admin-user__avatar");
        avatar.dataset.avatarUrl = avatarUrl;
        avatar.style.backgroundImage = avatarUrl ? `url("${avatarUrl}")` : "";
        avatar.textContent = avatarUrl ? "" : document.getElementById("adminProfileName").value.trim().split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
        setFormStatus(status, "Administrator profile saved.");
        await loadActivity();
    } catch (error) {
        console.error("Could not save admin profile.", error);
        setFormStatus(status, error.message || "Could not save this profile.", true);
    } finally {
        submit.disabled = false;
    }
}

function updateRoomTypeSelect() {
    const select = document.getElementById("unitRoomType");
    const selected = select.value;
    select.replaceChildren(new Option("Choose a room type", ""));
    roomTypes.forEach((room) => {
        const option = new Option(room.name, room.id);
        option.disabled = !room.is_active;
        select.append(option);
    });
    if (roomTypes.some((room) => room.id === selected)) {
        select.value = selected;
    }
}

function makeRoomRecord(room) {
    const card = document.createElement("article");
    card.className = "admin-room-record";
    const info = document.createElement("div");
    const heading = document.createElement("h3");
    heading.textContent = room.name;
    const details = document.createElement("p");
    details.textContent = `${room.category} · ${currency.format(room.price)} / night · Up to ${room.capacity} guests · ${room.is_active ? "Bookable" : "Hidden from guests"}`;
    const description = document.createElement("p");
    description.textContent = room.description;
    info.append(heading, details, description);

    const units = document.createElement("div");
    units.className = "admin-room-record__units";
    (room.hotel_rooms ?? []).forEach((unit) => {
        const badge = document.createElement("span");
        badge.className = `admin-room-unit${unit.is_active ? "" : " is-inactive"}`;
        badge.textContent = `Room ${unit.room_number}${unit.is_active ? "" : " · unavailable"}`;
        const toggle = document.createElement("button");
        toggle.className = "admin-inline-button";
        toggle.type = "button";
        toggle.textContent = unit.is_active ? "Mark unavailable" : "Mark available";
        toggle.addEventListener("click", () => toggleRoomUnit(unit));
        units.append(badge, toggle);
    });
    if (!(room.hotel_rooms ?? []).length) {
        const noUnits = document.createElement("p");
        noUnits.textContent = "No physical rooms added yet. Customers cannot book this type until you add inventory.";
        units.append(noUnits);
    }
    info.append(units);

    const actions = document.createElement("div");
    actions.className = "admin-room-record__actions";
    const edit = document.createElement("button");
    edit.className = "admin-inline-button";
    edit.type = "button";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => editRoomType(room));
    const toggleType = document.createElement("button");
    toggleType.className = "admin-inline-button";
    toggleType.type = "button";
    toggleType.textContent = room.is_active ? "Hide type" : "Publish type";
    toggleType.addEventListener("click", () => toggleRoomType(room));
    actions.append(edit, toggleType);
    card.append(info, actions);
    return card;
}

async function loadRoomTypes() {
    const { data, error } = await supabase
        .from("room_types")
        .select("id,name,category,description,price,capacity,photo_urls,is_active,hotel_rooms(id,room_number,is_active)")
        .order("name");
    if (error) {
        throw error;
    }

    roomTypes = data ?? [];
    updateRoomTypeSelect();
    const roomList = document.getElementById("adminRoomTypes");
    roomList.replaceChildren();
    if (!roomTypes.length) {
        const empty = document.createElement("p");
        empty.className = "admin-booking-empty";
        empty.textContent = "No room types have been created.";
        roomList.append(empty);
        renderRoomAvailability();
        return;
    }
    roomTypes.forEach((room) => roomList.append(makeRoomRecord(room)));
    renderRoomAvailability();
}

async function toggleRoomUnit(unit) {
    try {
        const { error } = await supabase
            .from("hotel_rooms")
            .update({ is_active: !unit.is_active })
            .eq("id", unit.id);
        if (error) {
            throw error;
        }
        await loadRoomTypes();
        showToast(`Room ${unit.room_number} marked ${unit.is_active ? "unavailable" : "available"}.`);
    } catch (error) {
        console.error("Could not update the room inventory.", error);
        showToast(error.message || "Could not update this room.", true);
    }
}

async function toggleRoomType(room) {
    try {
        const { error } = await supabase
            .from("room_types")
            .update({ is_active: !room.is_active })
            .eq("id", room.id);
        if (error) {
            throw error;
        }
        await Promise.all([loadRoomTypes(), loadAdminSummary()]);
        showToast(`${room.name} ${room.is_active ? "hidden from" : "published to"} guests.`);
    } catch (error) {
        console.error("Could not update the room type.", error);
        showToast(error.message || "Could not update this room type.", true);
    }
}

function editRoomType(room) {
    document.getElementById("roomTypeId").value = room.id;
    document.getElementById("roomTypeName").value = room.name;
    document.getElementById("roomTypeCategory").value = room.category || "Room";
    document.getElementById("roomTypeDescription").value = room.description;
    document.getElementById("roomTypePrice").value = room.price;
    document.getElementById("roomTypeCapacity").value = room.capacity;
    document.getElementById("roomTypeActive").checked = room.is_active;
    document.getElementById("roomTypeFormTitle").textContent = `Edit ${room.name}`;
    document.getElementById("cancelRoomEdit").hidden = false;
    const photoCount = room.photo_urls?.length ?? 0;
    setFormStatus(roomTypeStatus, photoCount ? `${photoCount} current photo${photoCount === 1 ? "" : "s"}; choose files only to replace them.` : "No photos uploaded yet.");
    roomTypeForm.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function uploadRoomPhotos(files, roomTypeId) {
    if (files.length > 4) {
        throw new Error("Choose no more than four room photos.");
    }

    const urls = [];
    for (const file of files) {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
            throw new Error("Room photos must be JPG, PNG, or WebP images no larger than 8 MB each.");
        }
        const extension = file.type.split("/")[1].replace("jpeg", "jpg");
        const path = `${roomTypeId}/${crypto.randomUUID()}.${extension}`;
        const { error } = await supabase.storage
            .from("velona-room-photos")
            .upload(path, file, { contentType: file.type, upsert: false });
        if (error) {
            throw error;
        }
        const { data } = supabase.storage.from("velona-room-photos").getPublicUrl(path);
        urls.push(data.publicUrl);
    }
    return urls;
}

roomTypeForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = roomTypeForm.querySelector('button[type="submit"]');
    saveButton.disabled = true;
    setFormStatus(roomTypeStatus, "Saving room details…");

    try {
        const formData = new FormData(roomTypeForm);
        const id = formData.get("roomTypeId");
        const existing = roomTypes.find((room) => room.id === id);
        const photos = [...document.getElementById("roomTypePhotos").files];
        const roomData = {
            name: formData.get("name").trim(),
            category: formData.get("category").trim(),
            description: formData.get("description").trim(),
            price: Number(formData.get("price")),
            capacity: Number(formData.get("capacity")),
            is_active: document.getElementById("roomTypeActive").checked,
            photo_urls: existing?.photo_urls ?? [],
            updated_at: new Date().toISOString()
        };
        if (!roomData.category || !Number.isFinite(roomData.price) || roomData.price < 0) {
            throw new Error("Enter a room category and a valid room price.");
        }
        if (photos.length) {
            roomData.photo_urls = await uploadRoomPhotos(photos, id || crypto.randomUUID());
        }

        let query;
        if (id) {
            query = supabase.from("room_types").update(roomData).eq("id", id);
        } else {
            query = supabase.from("room_types").insert(roomData);
        }
        const { error } = await query;
        if (error) {
            throw error;
        }
        roomTypeForm.reset();
        document.getElementById("roomTypeId").value = "";
        document.getElementById("roomTypeCapacity").value = "2";
        document.getElementById("roomTypeActive").checked = true;
        document.getElementById("roomTypeFormTitle").textContent = "Add room type";
        document.getElementById("cancelRoomEdit").hidden = true;
        await Promise.all([loadRoomTypes(), loadAdminSummary()]);
        setFormStatus(roomTypeStatus, "Room type saved.");
    } catch (error) {
        console.error("Could not save the room type.", error);
        setFormStatus(roomTypeStatus, error.message || "Could not save this room type.", true);
    } finally {
        saveButton.disabled = false;
    }
});

document.getElementById("cancelRoomEdit").addEventListener("click", () => {
    roomTypeForm.reset();
    document.getElementById("roomTypeId").value = "";
    document.getElementById("roomTypeCapacity").value = "2";
    document.getElementById("roomTypeActive").checked = true;
    document.getElementById("roomTypeFormTitle").textContent = "Add room type";
    document.getElementById("cancelRoomEdit").hidden = true;
    setFormStatus(roomTypeStatus, "");
});

roomUnitForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = roomUnitForm.querySelector('button[type="submit"]');
    saveButton.disabled = true;
    setFormStatus(roomUnitStatus, "Adding room…");
    try {
        const formData = new FormData(roomUnitForm);
        const { error } = await supabase.from("hotel_rooms").insert({
            room_type_id: formData.get("roomType"),
            room_number: formData.get("roomNumber").trim()
        });
        if (error) {
            throw error;
        }
        roomUnitForm.reset();
        setFormStatus(roomUnitStatus, "Physical room added to inventory.");
        await Promise.all([loadRoomTypes(), loadAdminSummary()]);
    } catch (error) {
        console.error("Could not add the physical room.", error);
        setFormStatus(roomUnitStatus, error.message || "Could not add this room.", true);
    } finally {
        saveButton.disabled = false;
    }
});

async function loadGuests() {
    const { data, error } = await supabase
        .from("profiles")
        .select("id,email,full_name,phone,is_blocked,forced_logout_at,created_at")
        .neq("email", ADMIN_EMAIL)
        .order("created_at", { ascending: false });
    if (error) {
        throw error;
    }

    const guestRows = document.getElementById("adminGuestRows");
    guestRows.replaceChildren();
    (data ?? []).forEach((guest) => {
        const row = document.createElement("tr");
        row.append(
            createCell(guest.full_name || "Guest"),
            createCell(guest.email),
            createCell(guest.phone || "Not provided")
        );
        row.append(createCell(formatDate(guest.created_at.slice(0, 10))));
        const history = bookings.filter((booking) =>
            booking.guest_id === guest.id || booking.guest_email.toLowerCase() === guest.email.toLowerCase()
        );
        row.append(createCell(String(history.length)));
        const latestCheckIn = history
            .map((booking) => booking.check_in)
            .sort()
            .at(-1);
        row.append(createCell(latestCheckIn ? formatDate(latestCheckIn) : "No bookings"));
        const access = document.createElement("td");
        access.className = "admin-table__actions";
        const restrictionButton = document.createElement("button");
        restrictionButton.className = "admin-inline-button";
        restrictionButton.type = "button";
        restrictionButton.textContent = guest.is_blocked ? "Restore access" : "Restrict";
        restrictionButton.addEventListener("click", async () => {
            const action = guest.is_blocked ? "restore" : "restrict";
            if (!window.confirm(`${action === "restrict" ? "Restrict" : "Restore access for"} ${guest.email}?`)) {
                return;
            }
            restrictionButton.disabled = true;
            setFormStatus(guestManagementStatus, `${action === "restrict" ? "Restricting" : "Restoring"} customer…`);
            try {
                const { error: blockError } = await supabase.rpc("admin_set_velona_customer_blocked", {
                    p_customer_id: guest.id,
                    p_is_blocked: !guest.is_blocked
                });
                if (blockError) {
                    throw blockError;
                }
                setFormStatus(guestManagementStatus, guest.is_blocked ? "Customer access restored." : "Customer restricted from new bookings and chat.");
                await loadGuests();
            } catch (error) {
                console.error("Could not update customer access.", error);
                setFormStatus(guestManagementStatus, error.message || "Could not update customer access.", true);
                restrictionButton.disabled = false;
            }
        });
        const signOutButton = document.createElement("button");
        signOutButton.className = "admin-secondary-button";
        signOutButton.type = "button";
        signOutButton.textContent = "Sign out";
        signOutButton.addEventListener("click", async () => {
            if (!window.confirm(`Sign out ${guest.email} from their current sessions?`)) {
                return;
            }
            signOutButton.disabled = true;
            setFormStatus(guestManagementStatus, `Signing out ${guest.email}…`);
            try {
                const { error: signOutError } = await supabase.rpc("admin_sign_out_velona_customer", {
                    p_customer_id: guest.id
                });
                if (signOutError) {
                    throw signOutError;
                }
                setFormStatus(guestManagementStatus, `${guest.email} has been signed out.`);
                await loadGuests();
            } catch (error) {
                console.error("Could not sign out customer.", error);
                setFormStatus(guestManagementStatus, error.message || "Could not sign out the customer.", true);
                signOutButton.disabled = false;
            }
        });
        access.append(restrictionButton, signOutButton);
        row.append(access);
        if (guest.is_blocked) {
            row.classList.add("is-restricted");
        }
        guestRows.append(row);
    });
    emptyGuestState.hidden = Boolean(data?.length);
}

function subscribeToAdminChanges() {
    supabase.channel("velona-admin-live")
        .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, (payload) => {
            const notifications = currentSettings.notifications || {};
            if (payload.eventType === "INSERT" && notifications.bookings !== false) {
                showToast("A new room booking was received.");
            } else if (
                payload.eventType === "UPDATE"
                && payload.old.status !== "cancelled"
                && payload.new.status === "cancelled"
                && notifications.cancellations !== false
            ) {
                showToast("A guest booking was cancelled.");
            } else if (
                payload.eventType === "UPDATE"
                && payload.old.payment_status !== payload.new.payment_status
                && notifications.payments !== false
            ) {
                showToast("A booking payment status changed.");
            }
            scheduleRefresh();
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "room_types" }, () => scheduleRefresh())
        .on("postgres_changes", { event: "*", schema: "public", table: "hotel_rooms" }, () => scheduleRefresh())
        .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, () => scheduleRefresh())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "admin_activity_logs" }, () => {
            loadActivity().catch((error) => {
                console.error("Could not refresh activity history.", error);
            });
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "admin_settings" }, () => {
            loadSettings().catch((error) => {
                console.error("Could not refresh admin settings.", error);
                showToast(error.message || "Could not refresh admin settings.", true);
            });
        })
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "support_messages" }, (payload) => {
            refreshAdminUnreadMessages().catch((error) => {
                console.error("Could not refresh unread guest message notifications.", error);
                showToast(error.message || "Unread guest message notifications could not be refreshed.", true);
            });
            if (payload.new.sender_id !== adminUserId) {
                showToast("A customer sent you a message. Open Messages to reply.");
            }
        })
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "support_conversations" }, () => {
            refreshAdminUnreadMessages().catch((error) => {
                console.error("Could not refresh unread guest message notifications.", error);
            });
        })
        .subscribe((state) => {
            if (state === "CHANNEL_ERROR" || state === "TIMED_OUT") {
                showToast("Live updates are unavailable. Reload the page to refresh.", true);
            }
        });
}

function scheduleRefresh() {
    window.clearTimeout(liveRefreshTimeout);
    liveRefreshTimeout = window.setTimeout(() => loadAdminData(), 250);
}

async function initializeAdminAuth() {
    try {
        supabase = await getSupabaseClient();
        const { data, error } = await supabase.auth.getSession();
        if (error) {
            throw error;
        }
        if (data.session) {
            await showAdminDashboard(data.session.user);
            return;
        }

        loginButton.disabled = false;
        showAuthStatus(`Sign in with the verified ${ADMIN_EMAIL} account.`);
    } catch (error) {
        console.error("Could not initialize secure admin sign-in.", error);
        loginButton.disabled = false;
        showAuthStatus(mapAuthError(error), true);
    }
}

loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!supabase) {
        showAuthStatus("Admin sign-in is not configured yet.", true);
        return;
    }

    const email = emailInput.value.trim().toLowerCase();
    if (email !== ADMIN_EMAIL) {
        showAuthStatus(`Only ${ADMIN_EMAIL} can sign in as the administrator.`, true);
        return;
    }

    loginButton.disabled = true;
    showAuthStatus("Verifying your administrator account...");
    try {
        const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password: passwordInput.value
        });
        if (error) {
            throw error;
        }

        await showAdminDashboard(data.user);
        passwordInput.value = "";
    } catch (error) {
        console.error("Administrator sign-in was rejected.", error);
        showAuthStatus(mapAuthError(error), true);
    } finally {
        loginButton.disabled = false;
    }
});

logoutButton.addEventListener("click", async () => {
    logoutButton.disabled = true;
    try {
        const { error } = await supabase.auth.signOut();
        if (error) {
            throw error;
        }
        window.location.replace("welcome.html");
    } catch (error) {
        console.error("Could not sign out of the admin dashboard.", error);
        showToast(mapAuthError(error), true);
    } finally {
        logoutButton.disabled = false;
    }
});

searchForm.addEventListener("submit", (event) => event.preventDefault());
searchInput.addEventListener("input", filterBookings);

menuToggle.addEventListener("click", () => {
    const isOpen = dashboardShell.classList.toggle("is-menu-open");
    menuToggle.setAttribute("aria-expanded", String(isOpen));
    menuToggle.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
});

document.querySelectorAll(".admin-navigation a").forEach((link) => {
    link.addEventListener("click", () => {
        dashboardShell.classList.remove("is-menu-open");
        menuToggle.setAttribute("aria-expanded", "false");
        menuToggle.setAttribute("aria-label", "Open navigation");
    });
});

notificationToggle.addEventListener("click", () => {
    navigateAdminPage("notifications");
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && dashboardShell.classList.contains("is-menu-open")) {
        dashboardShell.classList.remove("is-menu-open");
        menuToggle.setAttribute("aria-expanded", "false");
        menuToggle.setAttribute("aria-label", "Open navigation");
        menuToggle.focus();
    }
});

[
    "bookingSearch",
    "bookingSearchFilter",
    "bookingStatusFilter",
    "paymentStatusFilter",
    "bookingDateFilter",
    "bookingSort"
].forEach((id) => {
    const control = document.getElementById(id);
    control.addEventListener(id.includes("Search") ? "input" : "change", filterBookings);
});

document.getElementById("bookingPreviousPage").addEventListener("click", () => {
    bookingPage = Math.max(1, bookingPage - 1);
    renderBookings();
});
document.getElementById("bookingNextPage").addEventListener("click", () => {
    bookingPage += 1;
    renderBookings();
});
document.getElementById("exportBookings").addEventListener("click", exportBookingsCsv);
document.getElementById("paymentSearch").addEventListener("input", renderPayments);
document.getElementById("paymentPageStatusFilter").addEventListener("change", renderPayments);
bookingEditForm.addEventListener("submit", saveBookingEdit);
document.getElementById("closeBookingDialog").addEventListener("click", () => bookingDialog.close());
document.getElementById("analyticsPeriod").addEventListener("change", () => {
    loadAnalytics().catch((error) => {
        console.error("Could not load booking analytics.", error);
        showToast(error.message || "Could not load analytics.", true);
    });
});

document.getElementById("preferencesForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("preferencesStatus");
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    setFormStatus(status, "Saving preferences…");
    try {
        await saveSettings(status, {
            theme: document.getElementById("themePreference").value,
            fontScale: Number(document.getElementById("fontScale").value),
            highContrast: document.getElementById("highContrast").checked,
            reducedMotion: document.getElementById("reducedMotion").checked,
            notifications: {
                bookings: document.getElementById("notifyBookings").checked,
                cancellations: document.getElementById("notifyCancellations").checked,
                payments: document.getElementById("notifyPayments").checked,
                checkins: document.getElementById("notifyCheckins").checked,
                email: document.getElementById("emailNotifications").checked
            }
        });
    } catch (error) {
        console.error("Could not save dashboard preferences.", error);
        setFormStatus(status, error.message || "Could not save preferences.", true);
    } finally {
        button.disabled = false;
    }
});

document.getElementById("themePreference").addEventListener("change", (event) => {
    const preference = event.currentTarget.value;
    const previewIsLight = preference === "light"
        || (preference === "system" && window.matchMedia("(prefers-color-scheme: light)").matches);
    document.documentElement.dataset.theme = previewIsLight ? "light" : "dark";
    document.getElementById("themePreview").textContent =
        `Theme preview · ${previewIsLight ? "Light" : "Dark"} · Velona Hotel`;
});

window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
    if (currentSettings.theme === "system") {
        applyPreferences();
    }
});

document.getElementById("generalSettingsForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("generalSettingsStatus");
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    setFormStatus(status, "Saving general settings…");
    try {
        await saveSettings(status, {
            language: document.getElementById("languagePreference").value,
            timezone: document.getElementById("timezonePreference").value,
            dateFormat: document.getElementById("dateFormatPreference").value,
            currency: document.getElementById("currencyPreference").value
        });
        await Promise.all([loadAdminSummary(), loadBookings(), loadAnalytics(), loadActivity()]);
    } catch (error) {
        console.error("Could not save general settings.", error);
        setFormStatus(status, error.message || "Could not save general settings.", true);
    } finally {
        button.disabled = false;
    }
});

document.getElementById("adminProfileForm").addEventListener("submit", saveAdminProfile);

document.getElementById("adminPasswordForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("adminPasswordStatus");
    const button = event.currentTarget.querySelector('button[type="submit"]');
    const newPassword = document.getElementById("adminNewPassword").value;
    button.disabled = true;
    try {
        if (newPassword !== document.getElementById("adminConfirmPassword").value) {
            throw new Error("The new passwords do not match.");
        }
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) {
            throw error;
        }
        event.currentTarget.reset();
        setFormStatus(status, "Password updated successfully.");
    } catch (error) {
        console.error("Could not change the admin password.", error);
        setFormStatus(status, error.message || "Could not change the password.", true);
    } finally {
        button.disabled = false;
    }
});

document.getElementById("signOutAllSessions").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const status = document.getElementById("adminPasswordStatus");
    button.disabled = true;
    try {
        const { error } = await supabase.auth.signOut({ scope: "global" });
        if (error) {
            throw error;
        }
        window.location.replace("welcome.html");
    } catch (error) {
        console.error("Could not terminate all admin sessions.", error);
        setFormStatus(status, error.message || "Could not sign out all sessions.", true);
        button.disabled = false;
    }
});

initializeAdminAuth();
