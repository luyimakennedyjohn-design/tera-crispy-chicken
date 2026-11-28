// Public settings for the booking pages. The anon key is designed to be public:
// all data access is enforced by row-level security and database functions.
// Leave the placeholders to run the pages in DEMO mode (nothing is saved).
window.BOOKING_CONFIG = {
  supabaseUrl: "https://YOUR-PROJECT-REF.supabase.co",
  supabaseAnonKey: "YOUR-SUPABASE-ANON-KEY",
  restaurantSlug: "tera-crispy-chicken",
};
