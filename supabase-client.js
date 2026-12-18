import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./supabase-config.js";

let clientPromise;

async function loadSupabaseModule() {
    try {
        return await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
    } catch (primaryError) {
        try {
            return await import("https://esm.sh/@supabase/supabase-js@2");
        } catch (fallbackError) {
            throw new AggregateError(
                [primaryError, fallbackError],
                "Could not load the Supabase client. Check your internet connection and try again."
            );
        }
    }
}

export function getSupabaseClient() {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
        return Promise.reject(new Error("Supabase is not configured in supabase-config.js."));
    }

    if (!clientPromise) {
        clientPromise = loadSupabaseModule()
            .then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
                auth: {
                    persistSession: true,
                    autoRefreshToken: true,
                    detectSessionInUrl: true
                }
            }))
            .catch((error) => {
                clientPromise = undefined;
                throw error;
            });
    }

    return clientPromise;
}
