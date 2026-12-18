import { getCurrentUser } from "./auth.js";
import { getSupabaseClient } from "./supabase-client.js";

function initializeMobileNavigation() {
    const toggles = document.querySelectorAll("[data-mobile-menu-toggle]");

    toggles.forEach((toggle) => {
        const header = toggle.closest("header");
        const navigation = header?.querySelector("[data-mobile-navigation]");
        if (!header || !navigation) {
            return;
        }

        const setOpen = (isOpen) => {
            toggle.setAttribute("aria-expanded", String(isOpen));
            toggle.setAttribute("aria-label", isOpen ? "Close navigation menu" : "Open navigation menu");
            navigation.classList.toggle("is-open", isOpen);
        };

        toggle.addEventListener("click", () => {
            setOpen(toggle.getAttribute("aria-expanded") !== "true");
        });
        navigation.addEventListener("click", (event) => {
            if (event.target instanceof Element && event.target.closest("a")) {
                setOpen(false);
            }
        });
        document.addEventListener("pointerdown", (event) => {
            if (!header.contains(event.target)) {
                setOpen(false);
            }
        });
        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                setOpen(false);
                toggle.focus();
            }
        });
        window.addEventListener("resize", () => {
            if (window.innerWidth > 760) {
                setOpen(false);
            }
        });
    });
}

async function initializeUnreadNotifications() {
    const badges = [...document.querySelectorAll("[data-support-unread]")];
    if (!badges.length) {
        return;
    }

    try {
        const user = await getCurrentUser();
        if (!user) {
            return;
        }

        const supabase = await getSupabaseClient();
        let refreshInProgress = false;
        const refresh = async () => {
            if (refreshInProgress) {
                return;
            }
            refreshInProgress = true;
            try {
                const { data, error } = await supabase.rpc("get_velona_support_unread_counts");
                if (error) {
                    throw error;
                }
                const count = (data ?? []).reduce((total, row) => total + Number(row.unread_count || 0), 0);
                badges.forEach((badge) => {
                    badge.textContent = count > 99 ? "99+" : String(count);
                    badge.hidden = count === 0;
                    badge.setAttribute("aria-label", `${count} unread messages`);
                });
            } catch (error) {
                console.error("Could not refresh unread support message notifications.", error);
            } finally {
                refreshInProgress = false;
            }
        };

        await refresh();
        supabase.channel(`velona-unread-notifications-${user.uid}`)
            .on("postgres_changes", {
                event: "INSERT",
                schema: "public",
                table: "support_messages"
            }, refresh)
            .on("postgres_changes", {
                event: "UPDATE",
                schema: "public",
                table: "support_conversations"
            }, refresh)
            .subscribe((state) => {
                if (state === "CHANNEL_ERROR" || state === "TIMED_OUT") {
                    console.error("Unread support message notifications are temporarily unavailable.");
                }
            });

        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") {
                refresh();
            }
        });
    } catch (error) {
        console.error("Could not initialize unread support message notifications.", error);
    }
}

initializeMobileNavigation();
initializeUnreadNotifications();
