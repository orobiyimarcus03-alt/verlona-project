import { getSupabaseClient } from "./supabase-client.js";
import { getAuthErrorMessage, getCurrentUser, logout, monitorForcedSignOut } from "./auth.js";

const catalog = document.getElementById("roomChoices");
const status = document.getElementById("roomCatalogStatus");
const currency = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0
});

function makeRoomCard(room, index) {
    const card = document.createElement("article");
    card.className = "room-card";

    const imagePanel = document.createElement("div");
    imagePanel.className = "room-card__image";
    const image = document.createElement("img");
    image.src = room.photo_urls?.[0] || "asset/room-1.jpg";
    image.alt = `${room.name} at Velona Hotel`;
    image.loading = "lazy";
    image.decoding = "async";
    const label = document.createElement("span");
    label.className = "room-card__label";
    label.textContent = `ROOM ${String(index + 1).padStart(2, "0")}`;
    imagePanel.append(image, label);

    const content = document.createElement("div");
    content.className = "room-card__content";
    const collection = document.createElement("p");
    collection.className = "room-card__type";
    collection.textContent = (room.category || "Room").toUpperCase();
    const heading = document.createElement("h2");
    heading.textContent = room.name;
    const description = document.createElement("p");
    description.textContent = room.description;
    const price = document.createElement("p");
    price.className = "room-card__price";
    const priceLabel = document.createElement("span");
    priceLabel.textContent = "From";
    price.append(priceLabel, ` ${currency.format(room.price)} `);
    const perNight = document.createElement("span");
    perNight.textContent = "/ night";
    price.append(perNight);

    const inventory = document.createElement("p");
    inventory.className = "room-card__price";
    inventory.textContent = room.unit_count
        ? `${room.unit_count} ${room.unit_count === 1 ? "room" : "rooms"} in inventory`
        : "No physical rooms available yet";

    const bookingLink = document.createElement("a");
    bookingLink.className = "room-card__link room-card__book";
    bookingLink.href = `booking.html?room_type=${encodeURIComponent(room.id)}`;
    bookingLink.textContent = room.unit_count ? "Check dates and book" : "Currently unavailable";
    if (!room.unit_count) {
        bookingLink.setAttribute("aria-disabled", "true");
        bookingLink.removeAttribute("href");
    }

    content.append(collection, heading, description, price, inventory, bookingLink);
    card.append(imagePanel, content);
    return card;
}

async function loadRooms() {
    try {
        const supabase = await getSupabaseClient();
        const { data, error } = await supabase.rpc("get_velona_room_catalog");
        if (error) {
            throw error;
        }

        catalog.replaceChildren();
        if (!data?.length) {
            status.textContent = "No room types are listed yet. Please check back soon.";
            return;
        }

        data.forEach((room, index) => catalog.append(makeRoomCard(room, index)));
        status.textContent = "";
    } catch (error) {
        console.error("Could not load the room catalog.", error);
        status.textContent = "Rooms could not be loaded. Please try again later.";
    }
}

function renderProfileAvatar(avatar, user) {
    avatar.replaceChildren();
    if (user.profilePicture) {
        avatar.classList.remove("profile__avatar--initials");
        avatar.classList.add("profile__avatar--photo");
        const image = new Image();
        image.src = user.profilePicture;
        image.alt = "";
        avatar.append(image);
        return;
    }

    avatar.classList.remove("profile__avatar--photo");
    avatar.classList.add("profile__avatar--initials");
    avatar.textContent = user.fullName
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part.charAt(0).toUpperCase())
        .join("");
}

async function loadProfile() {
    const signInLink = document.getElementById("roomProfileSignIn");
    const profileMenu = document.getElementById("roomProfileMenu");
    const message = document.getElementById("roomProfileMessage");
    const signOutButton = document.getElementById("roomProfileSignOut");

    document.addEventListener("click", (event) => {
        if (profileMenu.open && !profileMenu.contains(event.target)) {
            profileMenu.open = false;
        }
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && profileMenu.open) {
            profileMenu.open = false;
            profileMenu.querySelector("summary").focus();
        }
    });

    try {
        const user = await getCurrentUser();
        signInLink.hidden = Boolean(user);
        profileMenu.hidden = !user;
        if (!user) {
            return;
        }

        document.getElementById("roomProfileName").textContent = user.fullName;
        document.getElementById("roomProfileEmail").textContent = user.email;
        document.getElementById("roomProfilePanelName").textContent = user.fullName;
        document.getElementById("roomProfilePanelEmail").textContent = user.email;
        renderProfileAvatar(document.getElementById("roomProfileAvatar"), user);
        renderProfileAvatar(document.getElementById("roomProfilePanelAvatar"), user);
        monitorForcedSignOut(() => window.location.replace("welcome.html"));

        signOutButton.addEventListener("click", async () => {
            signOutButton.disabled = true;
            try {
                await logout();
                window.location.replace("welcome.html");
            } catch (error) {
                console.error("Could not sign out from the room page.", error);
                message.textContent = getAuthErrorMessage(error);
                signOutButton.disabled = false;
            }
        });
    } catch (error) {
        console.error("Could not load the room page profile.", error);
        signInLink.lastElementChild.textContent = "Account unavailable";
        message.textContent = getAuthErrorMessage(error);
    }
}

loadRooms();
loadProfile();
