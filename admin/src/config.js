// Публичные значения (anon key защищён RLS; секретов здесь нет).
// Заполните перед деплоем — см. README.
export const SUPABASE_URL = "https://YOUR-PROJECT.supabase.co";
export const ANON_KEY = "YOUR-ANON-KEY";
export const BOT_USERNAME = "your_bot"; // без @, для Telegram Login Widget

export const FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;
export const PAGE_SIZE = 25;