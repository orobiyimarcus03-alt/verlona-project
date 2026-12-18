-- Run once in the Supabase SQL Editor. Enable email confirmation in Auth settings.
-- The verified admin is identified by email; never expose a service_role key.

CREATE OR REPLACE FUNCTION public.is_velona_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM auth.users AS users
        WHERE users.id = (SELECT auth.uid())
          AND lower(users.email) = 'orobiyimarcus03@gmail.com'
          AND users.email_confirmed_at IS NOT NULL
    );
$function$;

REVOKE ALL ON FUNCTION public.is_velona_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_velona_admin() TO authenticated;

CREATE TABLE IF NOT EXISTS public.profiles (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email text NOT NULL UNIQUE,
    full_name text NOT NULL DEFAULT '',
    phone text NOT NULL DEFAULT '',
    avatar_url text NOT NULL DEFAULT '',
    is_blocked boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.room_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL UNIQUE,
    category text NOT NULL DEFAULT 'Room',
    description text NOT NULL DEFAULT '',
    price numeric(12, 2) NOT NULL CHECK (price >= 0),
    capacity integer NOT NULL DEFAULT 2 CHECK (capacity BETWEEN 1 AND 20),
    photo_urls text[] NOT NULL DEFAULT ARRAY[]::text[],
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hotel_rooms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    room_type_id uuid NOT NULL REFERENCES public.room_types(id) ON DELETE RESTRICT,
    room_number text NOT NULL UNIQUE,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bookings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    guest_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    room_id uuid NOT NULL REFERENCES public.hotel_rooms(id) ON DELETE RESTRICT,
    guest_name text NOT NULL,
    guest_email text NOT NULL,
    guest_phone text NOT NULL DEFAULT '',
    check_in date NOT NULL,
    check_out date NOT NULL,
    guest_count integer NOT NULL CHECK (guest_count BETWEEN 1 AND 20),
    price_per_night numeric(12, 2) NOT NULL CHECK (price_per_night >= 0),
    total_price numeric(12, 2) NOT NULL CHECK (total_price >= 0),
    payment_method text NOT NULL DEFAULT 'Pay at hotel',
    payment_status text NOT NULL DEFAULT 'pending',
    status text NOT NULL DEFAULT 'confirmed'
        CHECK (status IN ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (check_out > check_in)
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS forced_logout_at timestamptz;
ALTER TABLE public.room_types ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'Room';
ALTER TABLE public.room_types ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS guest_phone text NOT NULL DEFAULT '';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'Pay at hotel';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_status_allowed_check;
UPDATE public.bookings SET status = 'checked_out' WHERE status = 'completed';
ALTER TABLE public.bookings
    ADD CONSTRAINT bookings_status_allowed_check
    CHECK (status IN ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled'));
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_payment_status_check;
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_payment_status_allowed_check;
ALTER TABLE public.bookings
    ADD CONSTRAINT bookings_payment_status_allowed_check
    CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded'));
ALTER TABLE public.bookings REPLICA IDENTITY FULL;

CREATE INDEX IF NOT EXISTS bookings_room_dates_idx
    ON public.bookings (room_id, check_in, check_out)
    WHERE status IN ('pending', 'confirmed', 'checked_in');
CREATE INDEX IF NOT EXISTS bookings_guest_created_idx
    ON public.bookings (guest_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.support_conversations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    is_locked boolean NOT NULL DEFAULT false,
    locked_at timestamptz,
    locked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    customer_last_read_at timestamptz NOT NULL DEFAULT now(),
    admin_last_read_at timestamptz
);

ALTER TABLE public.support_conversations ADD COLUMN IF NOT EXISTS is_locked boolean NOT NULL DEFAULT false;
ALTER TABLE public.support_conversations ADD COLUMN IF NOT EXISTS locked_at timestamptz;
ALTER TABLE public.support_conversations ADD COLUMN IF NOT EXISTS locked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.support_conversations ADD COLUMN IF NOT EXISTS customer_last_read_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.support_conversations ADD COLUMN IF NOT EXISTS admin_last_read_at timestamptz;

CREATE TABLE IF NOT EXISTS public.support_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL REFERENCES public.support_conversations(id) ON DELETE CASCADE,
    sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_settings (
    admin_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    settings jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_activity_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    actor_email text NOT NULL DEFAULT 'System',
    action text NOT NULL,
    description text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_activity_created_idx
    ON public.admin_activity_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS support_messages_conversation_created_idx
    ON public.support_messages (conversation_id, created_at);

CREATE OR REPLACE FUNCTION public.touch_velona_conversation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    UPDATE public.support_conversations
    SET updated_at = now()
    WHERE id = NEW.conversation_id;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_velona_support_message_created ON public.support_messages;
CREATE TRIGGER on_velona_support_message_created
    AFTER INSERT ON public.support_messages
    FOR EACH ROW EXECUTE FUNCTION public.touch_velona_conversation();

CREATE OR REPLACE FUNCTION public.handle_velona_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    INSERT INTO public.profiles (id, email, full_name, phone)
    VALUES (
        NEW.id,
        lower(NEW.email),
        coalesce(NEW.raw_user_meta_data ->> 'full_name', ''),
        coalesce(NEW.raw_user_meta_data ->> 'phone', '')
    )
    ON CONFLICT (id) DO UPDATE
        SET email = excluded.email;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_velona_auth_user_created ON auth.users;
CREATE TRIGGER on_velona_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_velona_new_user();

INSERT INTO public.profiles (id, email, full_name)
SELECT id, lower(email), coalesce(raw_user_meta_data ->> 'full_name', '')
FROM auth.users
WHERE email IS NOT NULL
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_velona_customer_blocked()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT coalesce((
        SELECT profiles.is_blocked
        FROM public.profiles AS profiles
        WHERE profiles.id = (SELECT auth.uid())
    ), false);
$function$;

REVOKE ALL ON FUNCTION public.is_velona_customer_blocked() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_velona_customer_blocked() TO authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hotel_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_activity_logs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_velona_message_allowed(p_body text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
    SELECT char_length(btrim(coalesce(p_body, ''))) BETWEEN 1 AND 4000
       AND NOT (
           btrim(p_body) ~* '(^|[^[:alnum:]])(i|we|you|they|he|she)[[:space:]]+(will|''ll|should|must|am[[:space:]]+going[[:space:]]+to|are[[:space:]]+going[[:space:]]+to|want[[:space:]]+to|wants[[:space:]]+to)[[:space:]]+(kill|murder|shoot|stab|hurt|harm|attack|beat|bomb|assault|strangle|choke|poison|burn|break)([^[:alnum:]]|$)'
           OR btrim(p_body) ~* '(^|[^[:alnum:]])(i|we|you|they|he|she)''ll[[:space:]]+(kill|murder|shoot|stab|hurt|harm|attack|beat|bomb|assault|strangle|choke|poison|burn|break)([^[:alnum:]]|$)'
           OR btrim(p_body) ~* '(^|[^[:alnum:]])(i|we|you|they|he|she)''(m|re)[[:space:]]+going[[:space:]]+to[[:space:]]+(kill|murder|shoot|stab|hurt|harm|attack|beat|bomb|assault|strangle|choke|poison|burn|break)([^[:alnum:]]|$)'
           OR btrim(p_body) ~* '(^|[^[:alnum:]])(kill|murder|shoot|stab|hurt|harm|attack|beat|bomb|assault|strangle|choke|poison|burn|break)[[:space:]]+(you|me|him|her|them|yourself|myself|your[[:space:]]+(neck|bones|arm|leg))([^[:alnum:]]|$)'
           OR btrim(p_body) ~* '(^|[^[:alnum:]])(i|we|you|they|he|she)[[:space:]]+(hope|wish|want|deserve)[[:space:]]+(you|me|him|her|them)?[[:space:]]+(to[[:space:]]+)?(die|dead|were[[:space:]]+dead|be[[:space:]]+dead|get[[:space:]]+(shot|hurt|killed))([^[:alnum:]]|$)'
           OR btrim(p_body) ~* '(^|[^[:alnum:]])(death[[:space:]]+threat|go[[:space:]]+kill[[:space:]]+yourself)([^[:alnum:]]|$)'
       );
$function$;

DROP POLICY IF EXISTS profiles_read_self_or_admin ON public.profiles;
CREATE POLICY profiles_read_self_or_admin ON public.profiles
    FOR SELECT TO authenticated
    USING (id = (SELECT auth.uid()) OR (SELECT public.is_velona_admin()));

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
    FOR UPDATE TO authenticated
    USING (id = (SELECT auth.uid()) AND NOT (SELECT public.is_velona_admin()))
    WITH CHECK (id = (SELECT auth.uid()) AND NOT (SELECT public.is_velona_admin()));

REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT UPDATE (full_name, phone, avatar_url) ON public.profiles TO authenticated;
GRANT SELECT ON public.profiles TO authenticated;

DROP POLICY IF EXISTS admin_settings_admin_only ON public.admin_settings;
CREATE POLICY admin_settings_admin_only ON public.admin_settings
    FOR ALL TO authenticated
    USING ((SELECT public.is_velona_admin()) AND admin_id = (SELECT auth.uid()))
    WITH CHECK ((SELECT public.is_velona_admin()) AND admin_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS admin_activity_admin_read ON public.admin_activity_logs;
CREATE POLICY admin_activity_admin_read ON public.admin_activity_logs
    FOR SELECT TO authenticated
    USING ((SELECT public.is_velona_admin()));

DROP POLICY IF EXISTS room_types_public_read ON public.room_types;
CREATE POLICY room_types_public_read ON public.room_types
    FOR SELECT TO anon, authenticated
    USING (is_active OR (SELECT public.is_velona_admin()));

DROP POLICY IF EXISTS room_types_admin_manage ON public.room_types;
CREATE POLICY room_types_admin_manage ON public.room_types
    FOR ALL TO authenticated
    USING ((SELECT public.is_velona_admin()))
    WITH CHECK ((SELECT public.is_velona_admin()));

DROP POLICY IF EXISTS hotel_rooms_admin_manage ON public.hotel_rooms;
CREATE POLICY hotel_rooms_admin_manage ON public.hotel_rooms
    FOR ALL TO authenticated
    USING ((SELECT public.is_velona_admin()))
    WITH CHECK ((SELECT public.is_velona_admin()));

DROP POLICY IF EXISTS bookings_read_guest_or_admin ON public.bookings;
CREATE POLICY bookings_read_guest_or_admin ON public.bookings
    FOR SELECT TO authenticated
    USING (guest_id = (SELECT auth.uid()) OR (SELECT public.is_velona_admin()));

DROP POLICY IF EXISTS conversations_read_guest_or_admin ON public.support_conversations;
CREATE POLICY conversations_read_guest_or_admin ON public.support_conversations
    FOR SELECT TO authenticated
    USING (customer_id = (SELECT auth.uid()) OR (SELECT public.is_velona_admin()));

DROP POLICY IF EXISTS conversations_create_self ON public.support_conversations;
CREATE POLICY conversations_create_self ON public.support_conversations
    FOR INSERT TO authenticated
    WITH CHECK (
        customer_id = (SELECT auth.uid())
        AND NOT (SELECT public.is_velona_customer_blocked())
    );

DROP POLICY IF EXISTS support_messages_read_participant ON public.support_messages;
CREATE POLICY support_messages_read_participant ON public.support_messages
    FOR SELECT TO authenticated
    USING (
        (SELECT public.is_velona_admin())
        OR EXISTS (
            SELECT 1
            FROM public.support_conversations AS conversations
            WHERE conversations.id = support_messages.conversation_id
              AND conversations.customer_id = (SELECT auth.uid())
        )
    );

DROP POLICY IF EXISTS support_messages_send_participant ON public.support_messages;
CREATE POLICY support_messages_send_participant ON public.support_messages
    FOR INSERT TO authenticated
    WITH CHECK (
        sender_id = (SELECT auth.uid())
        AND public.is_velona_message_allowed(body)
        AND (
            (SELECT public.is_velona_admin())
            OR (
                NOT (SELECT public.is_velona_customer_blocked())
                AND EXISTS (
                    SELECT 1
                    FROM public.support_conversations AS conversations
                    WHERE conversations.id = support_messages.conversation_id
                      AND conversations.customer_id = (SELECT auth.uid())
                      AND NOT conversations.is_locked
                )
            )
        )
    );

GRANT SELECT ON public.room_types TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.room_types TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hotel_rooms TO authenticated;
GRANT SELECT ON public.bookings TO authenticated;
GRANT SELECT, INSERT ON public.support_conversations TO authenticated;
GRANT SELECT ON public.support_messages TO authenticated;
REVOKE INSERT ON public.support_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.admin_settings TO authenticated;
GRANT SELECT ON public.admin_activity_logs TO authenticated;

DROP FUNCTION IF EXISTS public.get_velona_room_catalog();
CREATE OR REPLACE FUNCTION public.get_velona_room_catalog()
RETURNS TABLE (
    id uuid,
    name text,
    category text,
    description text,
    price numeric,
    capacity integer,
    photo_urls text[],
    unit_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT types.id, types.name, types.category, types.description, types.price,
           types.capacity, types.photo_urls, count(rooms.id)
    FROM public.room_types AS types
    LEFT JOIN public.hotel_rooms AS rooms
        ON rooms.room_type_id = types.id AND rooms.is_active
    WHERE types.is_active
    GROUP BY types.id
    ORDER BY types.name;
$function$;

DROP FUNCTION IF EXISTS public.get_velona_admin_summary();
CREATE OR REPLACE FUNCTION public.get_velona_admin_summary()
RETURNS TABLE (
    total_bookings bigint,
    total_revenue numeric,
    available_rooms bigint,
    occupied_rooms bigint,
    pending_bookings bigint,
    cancelled_bookings bigint,
    total_guests bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    IF NOT (SELECT public.is_velona_admin()) THEN
        RAISE EXCEPTION 'Only the verified administrator can view the hotel summary.';
    END IF;

    RETURN QUERY
    SELECT
        (SELECT count(*) FROM public.bookings),
        coalesce((
            SELECT sum(bookings.total_price)
            FROM public.bookings AS bookings
            WHERE bookings.payment_status = 'paid'
        ), 0)::numeric,
        (
            SELECT count(*)
            FROM public.hotel_rooms AS rooms
            JOIN public.room_types AS types ON types.id = rooms.room_type_id
            WHERE rooms.is_active
              AND types.is_active
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.bookings AS bookings
                  WHERE bookings.room_id = rooms.id
                    AND bookings.status IN ('pending', 'confirmed', 'checked_in')
                    AND bookings.check_in <= current_date
                    AND bookings.check_out > current_date
              )
        ),
        (
            SELECT count(DISTINCT bookings.room_id)
            FROM public.bookings AS bookings
            WHERE bookings.status = 'checked_in'
              AND bookings.check_in <= current_date
              AND bookings.check_out > current_date
        ),
        (SELECT count(*) FROM public.bookings WHERE status = 'pending'),
        (SELECT count(*) FROM public.bookings WHERE status = 'cancelled'),
        (SELECT count(*) FROM public.profiles WHERE lower(email) <> 'orobiyimarcus03@gmail.com');
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_velona_admin_analytics(p_period text)
RETURNS TABLE (
    period_start date,
    period_label text,
    booking_count bigint,
    collected_revenue numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    IF NOT (SELECT public.is_velona_admin()) THEN
        RAISE EXCEPTION 'Only the verified administrator can view booking analytics.';
    END IF;
    IF p_period NOT IN ('weekly', 'monthly') THEN
        RAISE EXCEPTION 'Choose weekly or monthly analytics.';
    END IF;

    RETURN QUERY
    WITH periods AS (
        SELECT (date_trunc('week', now()) - make_interval(weeks => 11 - item))::date AS starts_at
        FROM generate_series(0, 11) AS item
        WHERE p_period = 'weekly'
        UNION ALL
        SELECT (date_trunc('month', now()) - make_interval(months => 11 - item))::date AS starts_at
        FROM generate_series(0, 11) AS item
        WHERE p_period = 'monthly'
    )
    SELECT
        periods.starts_at,
        CASE WHEN p_period = 'weekly'
            THEN to_char(periods.starts_at, 'Mon DD')
            ELSE to_char(periods.starts_at, 'Mon YYYY')
        END,
        count(bookings.id),
        coalesce(sum(bookings.total_price) FILTER (WHERE bookings.payment_status = 'paid'), 0)::numeric
    FROM periods
    LEFT JOIN public.bookings AS bookings
        ON bookings.created_at >= periods.starts_at::timestamptz
       AND bookings.created_at < (periods.starts_at + CASE
            WHEN p_period = 'weekly' THEN interval '1 week'
            ELSE interval '1 month'
       END)::timestamptz
    GROUP BY periods.starts_at
    ORDER BY periods.starts_at;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_velona_room_availability(
    p_room_type_id uuid,
    p_check_in date,
    p_check_out date
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    available_count integer;
BEGIN
    IF p_check_in < current_date OR p_check_out <= p_check_in THEN
        RAISE EXCEPTION 'Choose a valid check-in and check-out date.';
    END IF;

    SELECT count(*)::integer
    INTO available_count
    FROM public.hotel_rooms AS rooms
    WHERE rooms.room_type_id = p_room_type_id
      AND rooms.is_active
      AND EXISTS (
          SELECT 1 FROM public.room_types AS types
          WHERE types.id = rooms.room_type_id AND types.is_active
      )
      AND NOT EXISTS (
          SELECT 1
          FROM public.bookings AS bookings
          WHERE bookings.room_id = rooms.id
            AND bookings.status IN ('pending', 'confirmed', 'checked_in')
            AND bookings.check_in < p_check_out
            AND bookings.check_out > p_check_in
      );

    RETURN available_count;
END;
$function$;

DROP FUNCTION IF EXISTS public.create_velona_booking(uuid, date, date, integer);
CREATE OR REPLACE FUNCTION public.create_velona_booking(
    p_room_type_id uuid,
    p_check_in date,
    p_check_out date,
    p_guest_count integer,
    p_payment_method text
)
RETURNS TABLE (
    booking_id uuid,
    assigned_room_number text,
    room_type_name text,
    check_in date,
    check_out date,
    price_per_night numeric,
    total_price numeric,
    booking_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    current_user_id uuid := (SELECT auth.uid());
    guest_record record;
    type_record record;
    room_record record;
    new_booking_id uuid;
    nights integer;
BEGIN
    IF current_user_id IS NULL THEN
        RAISE EXCEPTION 'Sign in before booking a room.';
    END IF;
    IF (SELECT public.is_velona_customer_blocked()) THEN
        RAISE EXCEPTION 'Your account is restricted from making bookings. Contact the hotel.';
    END IF;
    IF p_check_in < current_date OR p_check_out <= p_check_in THEN
        RAISE EXCEPTION 'Choose valid booking dates.';
    END IF;

    SELECT profiles.full_name, profiles.email, profiles.phone
    INTO guest_record
    FROM public.profiles AS profiles
    WHERE profiles.id = current_user_id;
    IF guest_record.email IS NULL THEN
        RAISE EXCEPTION 'Your customer profile is not ready. Sign out and sign in again.';
    END IF;

    SELECT types.id, types.name, types.price, types.capacity
    INTO type_record
    FROM public.room_types AS types
    WHERE types.id = p_room_type_id AND types.is_active;
    IF type_record.id IS NULL THEN
        RAISE EXCEPTION 'This room type is not available.';
    END IF;
    IF p_guest_count < 1 OR p_guest_count > type_record.capacity THEN
        RAISE EXCEPTION 'This room type cannot accommodate that number of guests.';
    END IF;
    IF p_payment_method NOT IN ('Pay at hotel', 'Bank transfer', 'Card at hotel') THEN
        RAISE EXCEPTION 'Choose a supported payment method.';
    END IF;

    SELECT rooms.id, rooms.room_number
    INTO room_record
    FROM public.hotel_rooms AS rooms
    WHERE rooms.room_type_id = type_record.id
      AND rooms.is_active
      AND NOT EXISTS (
          SELECT 1
          FROM public.bookings AS bookings
          WHERE bookings.room_id = rooms.id
            AND bookings.status IN ('pending', 'confirmed', 'checked_in')
            AND bookings.check_in < p_check_out
            AND bookings.check_out > p_check_in
      )
    ORDER BY rooms.room_number
    LIMIT 1
    FOR UPDATE OF rooms SKIP LOCKED;

    IF room_record.id IS NULL THEN
        RAISE EXCEPTION 'No rooms of this type are available for those dates.';
    END IF;

    nights := p_check_out - p_check_in;
    INSERT INTO public.bookings (
        guest_id, room_id, guest_name, guest_email, guest_phone,
        check_in, check_out, guest_count, price_per_night, total_price, payment_method
    )
    VALUES (
        current_user_id, room_record.id,
        coalesce(nullif(guest_record.full_name, ''), guest_record.email),
        guest_record.email,
        coalesce(guest_record.phone, ''),
        p_check_in, p_check_out, p_guest_count,
        type_record.price, type_record.price * nights, p_payment_method
    )
    RETURNING id INTO new_booking_id;

    RETURN QUERY
    SELECT new_booking_id, room_record.room_number, type_record.name,
           p_check_in, p_check_out, type_record.price,
           type_record.price * nights, 'confirmed'::text;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_velona_booking_status(
    p_booking_id uuid,
    p_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    IF NOT (SELECT public.is_velona_admin()) THEN
        RAISE EXCEPTION 'Only the verified administrator can update bookings.';
    END IF;
    IF p_status NOT IN ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled') THEN
        RAISE EXCEPTION 'Choose a valid booking status.';
    END IF;

    PERFORM rooms.id
    FROM public.hotel_rooms AS rooms
    JOIN public.bookings AS bookings ON bookings.room_id = rooms.id
    WHERE bookings.id = p_booking_id
    FOR UPDATE OF rooms;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Booking not found.';
    END IF;
    IF p_status IN ('pending', 'confirmed', 'checked_in') AND EXISTS (
        SELECT 1
        FROM public.bookings AS target
        WHERE target.id = p_booking_id
          AND EXISTS (
              SELECT 1
              FROM public.bookings AS other_booking
              WHERE other_booking.room_id = target.room_id
                AND other_booking.id <> target.id
                AND other_booking.status IN ('pending', 'confirmed', 'checked_in')
                AND other_booking.check_in < target.check_out
                AND other_booking.check_out > target.check_in
          )
    ) THEN
        RAISE EXCEPTION 'This room is already assigned during the booking dates.';
    END IF;

    UPDATE public.bookings
    SET status = p_status, updated_at = now()
    WHERE id = p_booking_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Booking not found.';
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_update_velona_booking(
    p_booking_id uuid,
    p_guest_name text,
    p_guest_email text,
    p_guest_phone text,
    p_room_id uuid,
    p_check_in date,
    p_check_out date,
    p_guest_count integer,
    p_status text,
    p_payment_method text,
    p_payment_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    target_room record;
    nights integer;
BEGIN
    IF NOT (SELECT public.is_velona_admin()) THEN
        RAISE EXCEPTION 'Only the verified administrator can edit bookings.';
    END IF;
    IF nullif(trim(p_guest_name), '') IS NULL
       OR nullif(trim(p_guest_email), '') IS NULL
       OR position('@' IN p_guest_email) < 2
       OR p_check_in < current_date
       OR p_check_out <= p_check_in
       OR p_guest_count < 1
       OR p_status NOT IN ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled')
       OR p_payment_method NOT IN ('Pay at hotel', 'Bank transfer', 'Card at hotel')
       OR p_payment_status NOT IN ('pending', 'paid', 'failed', 'refunded') THEN
        RAISE EXCEPTION 'Check the guest, dates, guests, booking status, and payment details.';
    END IF;

    SELECT rooms.id, rooms.is_active, types.id AS type_id, types.name,
           types.price, types.capacity, types.is_active AS type_active
    INTO target_room
    FROM public.hotel_rooms AS rooms
    JOIN public.room_types AS types ON types.id = rooms.room_type_id
    WHERE rooms.id = p_room_id
    FOR UPDATE OF rooms;
    IF target_room.id IS NULL OR NOT target_room.is_active OR NOT target_room.type_active THEN
        RAISE EXCEPTION 'Choose an active room from an active room type.';
    END IF;
    IF p_guest_count > target_room.capacity THEN
        RAISE EXCEPTION 'The selected room cannot accommodate that number of guests.';
    END IF;

    IF p_status IN ('pending', 'confirmed', 'checked_in') AND EXISTS (
        SELECT 1
        FROM public.bookings AS bookings
        WHERE bookings.room_id = p_room_id
          AND bookings.id <> p_booking_id
          AND bookings.status IN ('pending', 'confirmed', 'checked_in')
          AND bookings.check_in < p_check_out
          AND bookings.check_out > p_check_in
    ) THEN
        RAISE EXCEPTION 'That room is already assigned during the selected dates.';
    END IF;

    nights := p_check_out - p_check_in;
    UPDATE public.bookings
    SET guest_name = trim(p_guest_name),
        guest_email = lower(trim(p_guest_email)),
        guest_phone = trim(coalesce(p_guest_phone, '')),
        room_id = p_room_id,
        check_in = p_check_in,
        check_out = p_check_out,
        guest_count = p_guest_count,
        price_per_night = target_room.price,
        total_price = target_room.price * nights,
        status = p_status,
        payment_method = p_payment_method,
        payment_status = p_payment_status,
        updated_at = now()
    WHERE id = p_booking_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Booking not found.';
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_velona_customer_blocked(
    p_customer_id uuid,
    p_is_blocked boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    IF NOT (SELECT public.is_velona_admin()) THEN
        RAISE EXCEPTION 'Only the verified administrator can restrict customers.';
    END IF;

    UPDATE public.profiles
    SET is_blocked = p_is_blocked
    WHERE id = p_customer_id
      AND lower(email) <> 'orobiyimarcus03@gmail.com';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer not found or cannot be restricted.';
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_sign_out_velona_customer(
    p_customer_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    customer_email text;
BEGIN
    IF NOT (SELECT public.is_velona_admin()) THEN
        RAISE EXCEPTION 'Only the verified administrator can sign out customers.';
    END IF;

    UPDATE public.profiles
    SET forced_logout_at = now()
    WHERE id = p_customer_id
      AND lower(email) <> 'orobiyimarcus03@gmail.com'
    RETURNING email INTO customer_email;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer not found or cannot be signed out.';
    END IF;

    PERFORM public.record_velona_admin_activity(
        'customer_signed_out',
        'Administrator requested sign-out for customer ' || customer_email || '.'
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.write_velona_activity(
    p_actor_id uuid,
    p_actor_email text,
    p_action text,
    p_description text
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
    INSERT INTO public.admin_activity_logs (actor_id, actor_email, action, description)
    VALUES (p_actor_id, coalesce(nullif(p_actor_email, ''), 'System'), p_action, p_description);
$function$;

CREATE OR REPLACE FUNCTION public.audit_velona_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    actor_email text;
    actor_id uuid;
    action_name text;
    message text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        actor_id := NEW.guest_id;
        actor_email := NEW.guest_email;
        action_name := 'booking_created';
        message := format('New booking %s for room %s.', NEW.id, NEW.room_id);
    ELSE
        actor_id := (SELECT auth.uid());
        SELECT profiles.email INTO actor_email
        FROM public.profiles AS profiles
        WHERE profiles.id = actor_id;
        IF OLD.status IS DISTINCT FROM NEW.status THEN
            action_name := CASE WHEN NEW.status = 'cancelled' THEN 'booking_cancelled' ELSE 'booking_updated' END;
            message := format('Booking %s status changed to %s.', NEW.id, NEW.status);
        ELSIF OLD.payment_status IS DISTINCT FROM NEW.payment_status
           OR OLD.payment_method IS DISTINCT FROM NEW.payment_method THEN
            action_name := 'payment_updated';
            message := format('Payment details updated for booking %s.', NEW.id);
        ELSE
            action_name := 'booking_updated';
            message := format('Booking %s details updated.', NEW.id);
        END IF;
    END IF;

    PERFORM public.write_velona_activity(actor_id, actor_email, action_name, message);
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_velona_booking_audit ON public.bookings;
CREATE TRIGGER on_velona_booking_audit
    AFTER INSERT OR UPDATE ON public.bookings
    FOR EACH ROW EXECUTE FUNCTION public.audit_velona_booking();

CREATE OR REPLACE FUNCTION public.audit_velona_room_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    actor_id uuid := (SELECT auth.uid());
    actor_email text;
    room_label text;
    action_name text;
BEGIN
    SELECT profiles.email INTO actor_email
    FROM public.profiles AS profiles
    WHERE profiles.id = actor_id;

    IF TG_TABLE_NAME = 'room_types' THEN
        room_label := NEW.name;
        action_name := CASE WHEN TG_OP = 'INSERT' THEN 'room_added' ELSE 'room_updated' END;
    ELSE
        room_label := format('Room %s', NEW.room_number);
        action_name := CASE WHEN TG_OP = 'INSERT' THEN 'room_added' ELSE 'room_updated' END;
    END IF;
    PERFORM public.write_velona_activity(
        actor_id,
        actor_email,
        action_name,
        format('%s %s.', room_label, CASE WHEN action_name = 'room_added' THEN 'added' ELSE 'updated' END)
    );
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_velona_room_type_audit ON public.room_types;
CREATE TRIGGER on_velona_room_type_audit
    AFTER INSERT OR UPDATE ON public.room_types
    FOR EACH ROW EXECUTE FUNCTION public.audit_velona_room_change();

DROP TRIGGER IF EXISTS on_velona_room_unit_audit ON public.hotel_rooms;
CREATE TRIGGER on_velona_room_unit_audit
    AFTER INSERT OR UPDATE ON public.hotel_rooms
    FOR EACH ROW EXECUTE FUNCTION public.audit_velona_room_change();

CREATE OR REPLACE FUNCTION public.audit_velona_admin_settings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    actor_email text;
BEGIN
    SELECT profiles.email INTO actor_email
    FROM public.profiles AS profiles
    WHERE profiles.id = NEW.admin_id;
    PERFORM public.write_velona_activity(NEW.admin_id, actor_email, 'settings_changed', 'Administrator settings were saved.');
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_velona_admin_settings_audit ON public.admin_settings;
CREATE TRIGGER on_velona_admin_settings_audit
    AFTER INSERT OR UPDATE ON public.admin_settings
    FOR EACH ROW EXECUTE FUNCTION public.audit_velona_admin_settings();

CREATE OR REPLACE FUNCTION public.admin_update_velona_profile(
    p_full_name text,
    p_phone text,
    p_avatar_url text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    actor_id uuid := (SELECT auth.uid());
    actor_email text;
BEGIN
    IF NOT (SELECT public.is_velona_admin()) THEN
        RAISE EXCEPTION 'Only the verified administrator can edit this profile.';
    END IF;
    IF nullif(trim(p_full_name), '') IS NULL THEN
        RAISE EXCEPTION 'Enter an administrator name.';
    END IF;
    UPDATE public.profiles
    SET full_name = trim(p_full_name),
        phone = trim(coalesce(p_phone, '')),
        avatar_url = coalesce(p_avatar_url, '')
    WHERE id = actor_id;
    SELECT profiles.email INTO actor_email
    FROM public.profiles AS profiles
    WHERE profiles.id = actor_id;
    PERFORM public.write_velona_activity(actor_id, actor_email, 'profile_updated', 'Administrator profile details were updated.');
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_velona_admin_activity(
    p_action text,
    p_description text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    actor_id uuid := (SELECT auth.uid());
    actor_email text;
BEGIN
    IF NOT (SELECT public.is_velona_admin()) THEN
        RAISE EXCEPTION 'Only the verified administrator can record admin activity.';
    END IF;
    IF p_action NOT IN ('admin_login') THEN
        RAISE EXCEPTION 'This activity type is recorded by the hotel system.';
    END IF;
    SELECT profiles.email INTO actor_email
    FROM public.profiles AS profiles
    WHERE profiles.id = actor_id;
    PERFORM public.write_velona_activity(actor_id, actor_email, p_action, left(p_description, 500));
END;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_velona_support_conversation()
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    conversation_id uuid;
BEGIN
    IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'Sign in to contact the hotel.';
    END IF;
    IF (SELECT public.is_velona_customer_blocked()) THEN
        RAISE EXCEPTION 'Your account is restricted from chat. Contact the hotel.';
    END IF;

    INSERT INTO public.support_conversations (customer_id)
    VALUES ((SELECT auth.uid()))
    ON CONFLICT (customer_id) DO UPDATE
        SET customer_id = excluded.customer_id
    RETURNING id INTO conversation_id;

    RETURN conversation_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.send_velona_support_message(
    p_conversation_id uuid,
    p_body text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    actor_id uuid := (SELECT auth.uid());
    actor_is_admin boolean := (SELECT public.is_velona_admin());
    conversation_locked boolean;
    new_message_id uuid;
BEGIN
    IF actor_id IS NULL THEN
        RAISE EXCEPTION 'Sign in to send a message.';
    END IF;
    IF NOT public.is_velona_message_allowed(p_body) THEN
        RAISE EXCEPTION 'This message could not be sent. Please keep messages respectful and do not threaten or encourage physical violence.';
    END IF;
    IF NOT actor_is_admin AND (SELECT public.is_velona_customer_blocked()) THEN
        RAISE EXCEPTION 'Your account is restricted from chat. Contact the hotel.';
    END IF;

    SELECT conversations.is_locked
    INTO conversation_locked
    FROM public.support_conversations AS conversations
    WHERE conversations.id = p_conversation_id
      AND (actor_is_admin OR conversations.customer_id = actor_id)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Support conversation not found.';
    END IF;
    IF conversation_locked AND NOT actor_is_admin THEN
        RAISE EXCEPTION 'This conversation is locked. You can still read messages, but cannot send a reply.';
    END IF;

    INSERT INTO public.support_messages (conversation_id, sender_id, body)
    VALUES (p_conversation_id, actor_id, btrim(p_body))
    RETURNING id INTO new_message_id;

    RETURN new_message_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_velona_support_conversation_locked(
    p_conversation_id uuid,
    p_is_locked boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    actor_id uuid := (SELECT auth.uid());
BEGIN
    IF actor_id IS NULL OR NOT (SELECT public.is_velona_admin()) THEN
        RAISE EXCEPTION 'Only the verified administrator can lock or unlock a conversation.';
    END IF;

    UPDATE public.support_conversations AS conversations
    SET is_locked = p_is_locked,
        locked_at = CASE WHEN p_is_locked THEN clock_timestamp() ELSE NULL END,
        locked_by = CASE WHEN p_is_locked THEN actor_id ELSE NULL END
    WHERE conversations.id = p_conversation_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Support conversation not found.';
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_velona_support_conversation_read(
    p_conversation_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    actor_id uuid := (SELECT auth.uid());
    actor_is_admin boolean := (SELECT public.is_velona_admin());
BEGIN
    IF actor_id IS NULL THEN
        RAISE EXCEPTION 'Sign in to mark messages as read.';
    END IF;

    IF actor_is_admin THEN
        UPDATE public.support_conversations AS conversations
        SET admin_last_read_at = clock_timestamp()
        WHERE conversations.id = p_conversation_id;
    ELSE
        UPDATE public.support_conversations AS conversations
        SET customer_last_read_at = clock_timestamp()
        WHERE conversations.id = p_conversation_id
          AND conversations.customer_id = actor_id;
    END IF;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Support conversation not found.';
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_velona_support_unread_counts()
RETURNS TABLE (conversation_id uuid, unread_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    actor_id uuid := (SELECT auth.uid());
    actor_is_admin boolean := (SELECT public.is_velona_admin());
BEGIN
    IF actor_id IS NULL THEN
        RAISE EXCEPTION 'Sign in to view unread messages.';
    END IF;

    RETURN QUERY
    SELECT conversations.id,
           count(messages.id)::bigint
    FROM public.support_conversations AS conversations
    LEFT JOIN public.support_messages AS messages
      ON messages.conversation_id = conversations.id
     AND messages.sender_id <> actor_id
     AND (
         (actor_is_admin AND (conversations.admin_last_read_at IS NULL OR messages.created_at > conversations.admin_last_read_at))
         OR
         (NOT actor_is_admin AND (conversations.customer_last_read_at IS NULL OR messages.created_at > conversations.customer_last_read_at))
     )
    WHERE actor_is_admin OR conversations.customer_id = actor_id
    GROUP BY conversations.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_velona_customer_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    DELETE FROM auth.users
    WHERE id = (SELECT auth.uid())
      AND lower(email) <> 'orobiyimarcus03@gmail.com';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer account not found or cannot be deleted.';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_velona_room_catalog() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_velona_room_catalog() TO anon, authenticated;
REVOKE ALL ON FUNCTION public.get_velona_admin_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_velona_admin_summary() TO authenticated;
REVOKE ALL ON FUNCTION public.get_velona_room_availability(uuid, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_velona_room_availability(uuid, date, date) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.get_velona_admin_analytics(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_velona_admin_analytics(text) TO authenticated;
REVOKE ALL ON FUNCTION public.create_velona_booking(uuid, date, date, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_velona_booking(uuid, date, date, integer, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_set_velona_booking_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_velona_booking_status(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_update_velona_booking(uuid, text, text, text, uuid, date, date, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_velona_booking(uuid, text, text, text, uuid, date, date, integer, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_set_velona_customer_blocked(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_velona_customer_blocked(uuid, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_sign_out_velona_customer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_sign_out_velona_customer(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_update_velona_profile(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_velona_profile(text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.record_velona_admin_activity(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_velona_admin_activity(text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.ensure_velona_support_conversation() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_velona_support_conversation() TO authenticated;
REVOKE ALL ON FUNCTION public.send_velona_support_message(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_velona_support_message(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.set_velona_support_conversation_locked(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_velona_support_conversation_locked(uuid, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.mark_velona_support_conversation_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_velona_support_conversation_read(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_velona_support_unread_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_velona_support_unread_counts() TO authenticated;
REVOKE ALL ON FUNCTION public.delete_velona_customer_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_velona_customer_account() TO authenticated;
REVOKE ALL ON FUNCTION public.write_velona_activity(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_velona_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.touch_velona_conversation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.audit_velona_booking() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.audit_velona_room_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.audit_velona_admin_settings() FROM PUBLIC, anon, authenticated;

INSERT INTO public.room_types (name, description, price, capacity, photo_urls)
VALUES
    ('Panorama Suite', 'A softly lit retreat with elegant details and a welcoming feel.', 120000, 2, ARRAY['asset/room-1.jpg']),
    ('Twilight Villa', 'A peaceful hideaway designed for a slower, more relaxing stay.', 170000, 2, ARRAY['asset/room-2.jpg']),
    ('Deluxe King Room', 'A spacious classic with a comfortable king-bed layout.', 65000, 2, ARRAY['asset/room-3.jpg']),
    ('Grand Corner Suite', 'A bright corner retreat with room to settle in and unwind.', 95000, 2, ARRAY['asset/room-4.jpg']),
    ('Garden View Room', 'A calm, nature-inspired space for a restful getaway.', 60000, 2, ARRAY['asset/room-1.jpg']),
    ('Executive King', 'A polished room combining thoughtful design and everyday comfort.', 80000, 2, ARRAY['asset/room-2.jpg']),
    ('Velona Signature Suite', 'A refined suite with a warm palette and graceful finishes.', 135000, 2, ARRAY['asset/room-3.jpg']),
    ('Parkside Retreat', 'A relaxing escape with a fresh, airy atmosphere.', 85000, 2, ARRAY['asset/room-4.jpg']),
    ('Classic Twin Room', 'A timeless room arranged for a comfortable shared stay.', 50000, 2, ARRAY['asset/room-1.jpg']),
    ('Ambassador Suite', 'An inviting suite with generous space and a sophisticated mood.', 150000, 2, ARRAY['asset/room-2.jpg']),
    ('Sunrise Deluxe', 'A bright and welcoming room made for easy mornings.', 70000, 2, ARRAY['asset/room-3.jpg']),
    ('The Residence', 'A home-inspired retreat with an understated, elegant style.', 155000, 2, ARRAY['asset/room-4.jpg']),
    ('Horizon Suite', 'A serene suite with a spacious feel and modern touches.', 110000, 2, ARRAY['asset/room-1.jpg']),
    ('Pearl Room', 'A softly styled room with a quiet, restful character.', 55000, 2, ARRAY['asset/room-2.jpg']),
    ('Royal King Suite', 'A grand-feeling stay with a comfortable and considered layout.', 145000, 2, ARRAY['asset/room-3.jpg']),
    ('Serenity Room', 'A peaceful room with soothing tones and a relaxed atmosphere.', 65000, 2, ARRAY['asset/room-4.jpg']),
    ('Metropolitan Suite', 'A contemporary city stay with sleek, polished details.', 105000, 2, ARRAY['asset/room-1.jpg']),
    ('Willow Twin Room', 'A tranquil twin room with a light, welcoming design.', 50000, 2, ARRAY['asset/room-2.jpg']),
    ('Amber Deluxe', 'A warm-toned retreat with a comfortable, relaxed feel.', 75000, 2, ARRAY['asset/room-3.jpg']),
    ('Skyline King', 'A modern king room with clean lines and a calm ambience.', 90000, 2, ARRAY['asset/room-4.jpg']),
    ('Luna Suite', 'A cozy suite with a soft palette and intimate atmosphere.', 100000, 2, ARRAY['asset/room-1.jpg']),
    ('Grand Deluxe Room', 'A spacious and versatile room for a comfortable visit.', 85000, 2, ARRAY['asset/room-2.jpg']),
    ('Terrace Suite', 'A relaxed suite with a graceful, resort-inspired style.', 125000, 2, ARRAY['asset/room-3.jpg']),
    ('Ivory King Room', 'A classic king room with a bright, elegant finish.', 60000, 2, ARRAY['asset/room-4.jpg']),
    ('Velona Penthouse', 'A distinctive top-tier retreat with a luxurious, airy feel.', 200000, 2, ARRAY['asset/room-1.jpg'])
ON CONFLICT (name) DO NOTHING;

-- Demo inventory: one initially available physical room for each seeded type.
WITH demo_rooms (name, room_number) AS (
    VALUES
        ('Panorama Suite', '101'),
        ('Twilight Villa', '102'),
        ('Deluxe King Room', '103'),
        ('Grand Corner Suite', '104'),
        ('Garden View Room', '105'),
        ('Executive King', '106'),
        ('Velona Signature Suite', '107'),
        ('Parkside Retreat', '108'),
        ('Classic Twin Room', '109'),
        ('Ambassador Suite', '110'),
        ('Sunrise Deluxe', '111'),
        ('The Residence', '112'),
        ('Horizon Suite', '113'),
        ('Pearl Room', '114'),
        ('Royal King Suite', '115'),
        ('Serenity Room', '116'),
        ('Metropolitan Suite', '117'),
        ('Willow Twin Room', '118'),
        ('Amber Deluxe', '119'),
        ('Skyline King', '120'),
        ('Luna Suite', '121'),
        ('Grand Deluxe Room', '122'),
        ('Terrace Suite', '123'),
        ('Ivory King Room', '124'),
        ('Velona Penthouse', '125')
)
INSERT INTO public.hotel_rooms (room_type_id, room_number, is_active)
SELECT types.id, demo_rooms.room_number, true
FROM public.room_types AS types
JOIN demo_rooms ON demo_rooms.name = types.name
ON CONFLICT (room_number) DO NOTHING;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
    ('velona-room-photos', 'velona-room-photos', true, 8388608, ARRAY['image/jpeg', 'image/png', 'image/webp']),
    ('velona-profile-photos', 'velona-profile-photos', true, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
    SET public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

DROP POLICY IF EXISTS velona_room_photos_public_read ON storage.objects;
CREATE POLICY velona_room_photos_public_read ON storage.objects
    FOR SELECT TO anon, authenticated
    USING (bucket_id = 'velona-room-photos');

DROP POLICY IF EXISTS velona_room_photos_admin_write ON storage.objects;
CREATE POLICY velona_room_photos_admin_write ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'velona-room-photos' AND (SELECT public.is_velona_admin()));

DROP POLICY IF EXISTS velona_room_photos_admin_update ON storage.objects;
CREATE POLICY velona_room_photos_admin_update ON storage.objects
    FOR UPDATE TO authenticated
    USING (bucket_id = 'velona-room-photos' AND (SELECT public.is_velona_admin()))
    WITH CHECK (bucket_id = 'velona-room-photos' AND (SELECT public.is_velona_admin()));

DROP POLICY IF EXISTS velona_room_photos_admin_delete ON storage.objects;
CREATE POLICY velona_room_photos_admin_delete ON storage.objects
    FOR DELETE TO authenticated
    USING (bucket_id = 'velona-room-photos' AND (SELECT public.is_velona_admin()));

DROP POLICY IF EXISTS velona_profile_photos_public_read ON storage.objects;
CREATE POLICY velona_profile_photos_public_read ON storage.objects
    FOR SELECT TO anon, authenticated
    USING (bucket_id = 'velona-profile-photos');

DROP POLICY IF EXISTS velona_profile_photos_owner_write ON storage.objects;
CREATE POLICY velona_profile_photos_owner_write ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'velona-profile-photos'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );

DROP POLICY IF EXISTS velona_profile_photos_owner_update ON storage.objects;
CREATE POLICY velona_profile_photos_owner_update ON storage.objects
    FOR UPDATE TO authenticated
    USING (
        bucket_id = 'velona-profile-photos'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    )
    WITH CHECK (
        bucket_id = 'velona-profile-photos'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );

DO $publication$
DECLARE
    table_name text;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH table_name IN ARRAY ARRAY[
            'room_types', 'hotel_rooms', 'bookings',
            'profiles', 'support_conversations', 'support_messages',
            'admin_activity_logs', 'admin_settings'
        ] LOOP
            IF NOT EXISTS (
                SELECT 1 FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime'
                  AND schemaname = 'public'
                  AND tablename = table_name
            ) THEN
                EXECUTE format(
                    'ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
                    table_name
                );
            END IF;
        END LOOP;
    END IF;
END;
$publication$;
