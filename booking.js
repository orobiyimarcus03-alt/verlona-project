import { getCurrentUser, getAuthErrorMessage, isAdminEmail, monitorForcedSignOut } from "./auth.js";
import { getSupabaseClient } from "./supabase-client.js";

const form = document.getElementById("bookingForm");
const roomSelect = document.getElementById("roomSelect");
const checkIn = document.getElementById("checkIn");
const checkOut = document.getElementById("checkOut");
const guests = document.getElementById("guests");
const nightsInput = document.getElementById("nights");
const paymentMethod = document.getElementById("paymentMethod");
const paymentInstructions = document.getElementById("paymentInstructions");
const paymentInstructionsTitle = document.getElementById("paymentInstructionsTitle");
const paymentInstructionsText = document.getElementById("paymentInstructionsText");
const bankTransferDetails = document.getElementById("bankTransferDetails");
const transferAmount = document.getElementById("transferAmount");
const submitButton = document.getElementById("bookingSubmit");
const status = document.getElementById("bookingStatus");
const availabilityStatus = document.getElementById("bookingAvailability");
const image = document.getElementById("bookingRoomImage");
const photoThumbs = document.getElementById("bookingPhotoThumbs");
const currency = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0
});

const defaultPhotos = ["asset/room-1.jpg"];
const roomsById = new Map();
let supabase;
let signedInUser;
let availableCount = 0;
let availabilityRequest = 0;
let isRestricted = false;

const dateValue = (date) => [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
].join("-");

function nightsBetween(start, end) {
    const [startYear, startMonth, startDay] = start.split("-").map(Number);
    const [endYear, endMonth, endDay] = end.split("-").map(Number);
    return (Date.UTC(endYear, endMonth - 1, endDay) - Date.UTC(startYear, startMonth - 1, startDay)) / 86400000;
}

function dateAfterNights(dateString, nights) {
    const date = new Date(`${dateString}T12:00:00`);
    date.setDate(date.getDate() + nights);
    return dateValue(date);
}

function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("is-error", isError);
}

function selectedRoom() {
    return roomsById.get(roomSelect.value);
}

function renderPhotos(room) {
    const photos = room?.photo_urls?.length ? room.photo_urls : defaultPhotos;
    photoThumbs.replaceChildren();

    image.src = photos[0];
    image.alt = room ? `${room.name} at Velona Hotel` : "Selected hotel room";
    image.onerror = () => {
        image.onerror = null;
        image.src = defaultPhotos[0];
    };

    photos.slice(0, 4).forEach((photo, index) => {
        const button = document.createElement("button");
        button.className = `booking-gallery__thumb${index === 0 ? " is-active" : ""}`;
        button.type = "button";
        button.setAttribute("aria-label", `Show room photo ${index + 1}`);
        button.setAttribute("aria-pressed", String(index === 0));
        const thumbnail = document.createElement("img");
        thumbnail.src = photo;
        thumbnail.alt = "";
        button.append(thumbnail);
        button.addEventListener("click", () => {
            image.src = photo;
            image.alt = `${room?.name ?? "Room"} photo ${index + 1}`;
            photoThumbs.querySelectorAll("button").forEach((item, itemIndex) => {
                item.classList.toggle("is-active", itemIndex === index);
                item.setAttribute("aria-pressed", String(itemIndex === index));
            });
        });
        photoThumbs.append(button);
    });
}

function updateRoomDetails() {
    const room = selectedRoom();
    document.getElementById("bookingRoomName").textContent = room?.name ?? "Choose a room";
    document.getElementById("bookingRoomDescription").textContent =
        room
            ? `${room.description} Accommodates up to ${room.capacity} ${Number(room.capacity) === 1 ? "guest" : "guests"}.`
            : "Select a room to see its current details and rate.";
    document.getElementById("bookingRoomRate").textContent =
        room ? currency.format(room.price) : currency.format(0);
    updateGuestOptions(room);
    renderPhotos(room);
    updateEstimate();
    refreshAvailability();
}

function updateGuestOptions(room) {
    const capacity = Math.max(1, Math.min(20, Number(room?.capacity) || 6));
    const selectedCount = Number(guests.value) || 2;
    guests.replaceChildren(...Array.from({ length: capacity }, (_, index) => {
        const count = index + 1;
        return new Option(`${count} ${count === 1 ? "guest" : "guests"}`, String(count));
    }));
    guests.value = String(Math.min(selectedCount, capacity));
}

function updatePaymentInstructions() {
    const method = paymentMethod.value;
    paymentInstructions.hidden = false;
    bankTransferDetails.hidden = method !== "Bank transfer";

    if (method === "Bank transfer") {
        paymentInstructionsTitle.textContent = "Bank transfer instructions";
        paymentInstructionsText.textContent =
            "After confirming your booking, transfer the amount shown below. Include your booking reference in the transfer description and contact the hotel to confirm payment.";
        const room = selectedRoom();
        const nights = nightsBetween(checkIn.value, checkOut.value);
        transferAmount.textContent = room && checkIn.value && checkOut.value > checkIn.value
            ? currency.format(Number(room.price) * nights)
            : "Choose a room and valid dates";
        return;
    }

    if (method === "Card at hotel") {
        paymentInstructionsTitle.textContent = "Pay by card at the hotel";
        paymentInstructionsText.textContent =
            "Your booking is recorded as payment pending. Pay in person at the hotel; contact the hotel beforehand to confirm Visa or other card acceptance. Card details are not collected on this website.";
        return;
    }

    paymentInstructionsTitle.textContent = "Pay at the hotel";
    paymentInstructionsText.textContent =
        "Your booking is recorded as payment pending. Pay the displayed total at the hotel. No payment is collected on this website.";
}

function updateEstimate() {
    const room = selectedRoom();
    if (!room || !checkIn.value || !checkOut.value || checkOut.value <= checkIn.value) {
        document.getElementById("bookingEstimate").textContent = currency.format(0);
        document.getElementById("bookingNights").textContent = "Choose your dates";
        updatePaymentInstructions();
        return;
    }

    const nights = nightsBetween(checkIn.value, checkOut.value);
    document.getElementById("bookingEstimate").textContent = currency.format(room.price * nights);
    document.getElementById("bookingNights").textContent =
        `${nights} ${nights === 1 ? "night" : "nights"}`;
    updatePaymentInstructions();
}

async function refreshAvailability() {
    const request = ++availabilityRequest;
    const room = selectedRoom();
    if (!room || !checkIn.value || !checkOut.value || checkOut.value <= checkIn.value) {
        availableCount = 0;
        availabilityStatus.textContent = room ? "Choose valid dates to check availability." : "";
        submitButton.disabled = true;
        updateEstimate();
        return;
    }
    if (Number(room.unit_count) < 1) {
        availableCount = 0;
        availabilityStatus.textContent =
            "This room has no physical rooms in inventory yet. Please contact the hotel or try another room.";
        submitButton.disabled = true;
        updateEstimate();
        return;
    }

    submitButton.disabled = true;
    availabilityStatus.textContent = "Checking live availability…";
    updateEstimate();
    try {
        const { data, error } = await supabase.rpc("get_velona_room_availability", {
            p_room_type_id: room.id,
            p_check_in: checkIn.value,
            p_check_out: checkOut.value
        });
        if (error) {
            throw error;
        }
        if (request !== availabilityRequest) {
            return;
        }

        availableCount = Number(data);
        availabilityStatus.textContent = availableCount
            ? `${availableCount} ${availableCount === 1 ? "room is" : "rooms are"} available for these dates.`
            : "No rooms of this type are available for these dates.";
        submitButton.disabled = availableCount < 1 || isRestricted;
    } catch (error) {
        if (request !== availabilityRequest) {
            return;
        }
        console.error("Could not check room availability.", error);
        availableCount = 0;
        availabilityStatus.textContent = "Availability could not be checked. Please try again.";
        submitButton.disabled = true;
    }
}

async function initializeBooking() {
    try {
        signedInUser = await getCurrentUser();
        if (!signedInUser) {
            const next = new URL("booking.html", window.location.href);
            next.search = window.location.search;
            const signIn = new URL("signUp.html", window.location.href);
            signIn.searchParams.set("next", `${next.pathname.split("/").pop()}${next.search}`);
            window.location.replace(signIn.href);
            return;
        }
        if (isAdminEmail(signedInUser.email)) {
            window.location.replace("admin.html");
            return;
        }
        monitorForcedSignOut(() => window.location.replace("welcome.html"));

        isRestricted = signedInUser.isBlocked;
        supabase = await getSupabaseClient();
        document.getElementById("guestName").value = signedInUser.fullName;
        document.getElementById("guestEmail").value = signedInUser.email;
        document.getElementById("guestPhone").value = signedInUser.phone;
        if (isRestricted) {
            setStatus("Your account is restricted from booking. Please contact the hotel.", true);
        }

        const today = new Date();
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);
        const todayValue = dateValue(today);
        checkIn.min = todayValue;
        checkOut.min = dateValue(tomorrow);
        checkIn.value = todayValue;
        checkOut.value = dateValue(tomorrow);

        const { data, error } = await supabase.rpc("get_velona_room_catalog");
        if (error) {
            throw error;
        }
        roomsById.clear();
        roomSelect.replaceChildren(new Option("Choose a room type", ""));
        (data ?? []).forEach((room) => {
            roomsById.set(room.id, room);
            const inventoryLabel = Number(room.unit_count) > 0 ? "" : " — no rooms available yet";
            const option = new Option(
                `${room.name} — ${currency.format(Number(room.price))} / night${inventoryLabel}`,
                room.id
            );
            roomSelect.append(option);
        });

        const searchParams = new URLSearchParams(window.location.search);
        const requestedRoomId = searchParams.get("room_type");
        const requestedRoomName = searchParams.get("room")?.trim().toLocaleLowerCase();
        const requestedRoom = requestedRoomId
            ? roomsById.get(requestedRoomId)
            : [...roomsById.values()].find((room) =>
                room.name.trim().toLocaleLowerCase() === requestedRoomName
            );
        if (requestedRoom) {
            roomSelect.value = requestedRoom.id;
        }
        updateRoomDetails();
        window.setInterval(() => {
            if (!document.hidden) {
                refreshAvailability();
            }
        }, 15000);
    } catch (error) {
        console.error("Could not prepare the booking page.", error);
        setStatus(getAuthErrorMessage(error), true);
        submitButton.disabled = true;
    }
}

checkIn.addEventListener("change", () => {
    if (!checkIn.value) {
        checkOut.value = "";
        checkOut.min = "";
    } else {
        checkOut.min = dateAfterNights(checkIn.value, 1);
        const nights = Math.max(1, Number(nightsInput.value) || 1);
        checkOut.value = dateAfterNights(checkIn.value, nights);
    }
    updateEstimate();
    refreshAvailability();
});

checkOut.addEventListener("change", () => {
    if (checkIn.value && checkOut.value > checkIn.value) {
        nightsInput.value = String(nightsBetween(checkIn.value, checkOut.value));
    }
    updateEstimate();
    refreshAvailability();
});

nightsInput.addEventListener("input", () => {
    const nights = Number(nightsInput.value);
    if (checkIn.value && Number.isInteger(nights) && nights >= 1) {
        checkOut.value = dateAfterNights(checkIn.value, nights);
    }
    updateEstimate();
    refreshAvailability();
});

roomSelect.addEventListener("change", updateRoomDetails);
paymentMethod.addEventListener("change", updatePaymentInstructions);
checkOut.addEventListener("input", () => checkOut.setCustomValidity(""));

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    checkOut.setCustomValidity(
        checkOut.value <= checkIn.value ? "Check-out must be after check-in." : ""
    );
    if (!form.reportValidity() || !selectedRoom() || availableCount < 1 || isRestricted) {
        return;
    }

    submitButton.disabled = true;
    setStatus("Confirming your booking and assigning a room…");
    try {
        const guestPhone = document.getElementById("guestPhone").value.trim();
        const { error: profileError } = await supabase
            .from("profiles")
            .update({ phone: guestPhone })
            .eq("id", signedInUser.uid);
        if (profileError) {
            throw profileError;
        }

        const { data, error } = await supabase.rpc("create_velona_booking", {
            p_room_type_id: selectedRoom().id,
            p_check_in: checkIn.value,
            p_check_out: checkOut.value,
            p_guest_count: Number(guests.value),
            p_payment_method: document.getElementById("paymentMethod").value
        });
        if (error) {
            throw error;
        }

        const booking = Array.isArray(data) ? data[0] : data;
        const paymentMessage = paymentMethod.value === "Bank transfer"
            ? "Payment is pending. Transfer to the OPay account shown above and include this booking reference."
            : "Payment is pending. Pay at the hotel using your selected method.";
        setStatus(
            `Booking confirmed! Room ${booking.assigned_room_number} is assigned to you. `
            + `Reference ${booking.booking_id}. Total: ${currency.format(Number(booking.total_price))}. `
            + paymentMessage
        );
        await refreshAvailability();
    } catch (error) {
        console.error("Could not confirm the room booking.", error);
        setStatus(getAuthErrorMessage(error), true);
        await refreshAvailability();
    }
});

initializeBooking();
