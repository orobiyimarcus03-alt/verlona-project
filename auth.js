import { getSupabaseClient } from "./supabase-client.js";

export const ADMIN_EMAIL = "orobiyimarcus03@gmail.com";

export function isAdminEmail(email) {
    return typeof email === "string" && email.trim().toLowerCase() === ADMIN_EMAIL;
}

export async function register({ fullName, email, phone, password, emailRedirectTo }) {
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedName = fullName.trim();
    if (!normalizedName) {
        throw new Error("Please enter your name.");
    }
    if (isAdminEmail(normalizedEmail)) {
        throw new Error("Use the secure administrator sign-in page for this email.");
    }
    if (password.length < 8) {
        throw new Error("Choose a password with at least eight characters.");
    }

    const supabase = await getSupabaseClient();
    const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
            data: { full_name: normalizedName, phone: phone.trim() },
            emailRedirectTo
        }
    });
    if (error) {
        throw error;
    }
    if (!data.user) {
        throw new Error("The customer account could not be created.");
    }

    return { needsEmailConfirmation: !data.session };
}

export async function login(email, password) {
    const normalizedEmail = email.trim().toLowerCase();
    if (isAdminEmail(normalizedEmail)) {
        throw new Error("Use the secure administrator sign-in page for this email.");
    }

    const supabase = await getSupabaseClient();
    const { error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password
    });
    if (error) {
        throw error;
    }
    return getCurrentUser();
}

export async function getCurrentUser() {
    const supabase = await getSupabaseClient();
    const { data, error } = await supabase.auth.getSession();
    if (error) {
        throw error;
    }
    const authUser = data.session?.user;
    if (!authUser) {
        return null;
    }

    const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("full_name, phone, avatar_url, is_blocked, forced_logout_at")
        .eq("id", authUser.id)
        .maybeSingle();
    if (profileError) {
        throw profileError;
    }

    const logoutKey = `velona-forced-logout:${authUser.id}`;
    const forcedLogoutAt = profile?.forced_logout_at;
    if (forcedLogoutAt) {
        const lastSeen = window.localStorage.getItem(logoutKey);
        if (!lastSeen) {
            window.localStorage.setItem(logoutKey, forcedLogoutAt);
        } else if (Date.parse(forcedLogoutAt) > Date.parse(lastSeen)) {
            window.localStorage.setItem(logoutKey, forcedLogoutAt);
            await supabase.auth.signOut();
            return null;
        }
    }

    return {
        uid: authUser.id,
        fullName: profile?.full_name || authUser.user_metadata?.full_name || authUser.email,
        email: authUser.email,
        phone: profile?.phone || authUser.user_metadata?.phone || "",
        profilePicture: profile?.avatar_url || "",
        isBlocked: profile?.is_blocked === true
    };
}

export function waitForAuthState() {
    return getCurrentUser();
}

export async function updateProfilePicture(profilePicture) {
    if (
        typeof profilePicture !== "string"
        || !profilePicture.startsWith("data:image/jpeg;base64,")
        || profilePicture.length > 1000000
    ) {
        throw new Error("The selected profile photo is invalid or too large.");
    }

    const supabase = await getSupabaseClient();
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError) {
        throw authError;
    }
    if (!authData.user) {
        throw new Error("Sign in before updating your profile photo.");
    }

    const imageBlob = await (await fetch(profilePicture)).blob();
    const path = `${authData.user.id}/avatar-${Date.now()}.jpg`;
    const { error: uploadError } = await supabase.storage
        .from("velona-profile-photos")
        .upload(path, imageBlob, { contentType: "image/jpeg", upsert: true });
    if (uploadError) {
        throw uploadError;
    }

    const { data: publicUrl } = supabase.storage.from("velona-profile-photos").getPublicUrl(path);
    const { error: profileError } = await supabase
        .from("profiles")
        .update({ avatar_url: publicUrl.publicUrl })
        .eq("id", authData.user.id);
    if (profileError) {
        throw profileError;
    }
}

export async function deleteCurrentAccount() {
    const supabase = await getSupabaseClient();
    const { error } = await supabase.rpc("delete_velona_customer_account");
    if (error) {
        throw error;
    }
    await supabase.auth.signOut();
}

export async function logout() {
    const supabase = await getSupabaseClient();
    const { error } = await supabase.auth.signOut();
    if (error) {
        throw error;
    }
}

export function monitorForcedSignOut(onSignedOut) {
    const intervalId = window.setInterval(async () => {
        try {
            const user = await getCurrentUser();
            if (!user) {
                window.clearInterval(intervalId);
                onSignedOut();
            }
        } catch (error) {
            console.error("Could not verify the active session.", error);
        }
    }, 10000);
    return intervalId;
}

export function getAuthErrorMessage(error) {
    if (
        error instanceof Error
        && /email rate limit exceeded|over_email_send_rate_limit/i.test(
            `${error.message} ${error.code || ""}`
        )
    ) {
        return "We couldn't send a confirmation email right now because the email service reached its limit. Please wait and try again later.";
    }

    return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
