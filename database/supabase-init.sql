-- ==============================================================================
-- Script khởi tạo tương thích Supabase PostgreSQL cho Twenty CRM
-- Chạy 1 lần duy nhất trước khi khởi động Twenty CRM lần đầu với Supabase
-- ==============================================================================

-- 1. Đảm bảo các extension unaccent và citext nằm trong schema public
CREATE EXTENSION IF NOT EXISTS "unaccent" SCHEMA public;
CREATE EXTENSION IF NOT EXISTS "citext" SCHEMA public;

-- Nếu đã cài sẵn ở schema extensions thì di chuyển sang public
ALTER EXTENSION "unaccent" SET SCHEMA public;
ALTER EXTENSION "citext" SET SCHEMA public;

-- 2. Tạo hàm cầu nối public.uuid_generate_v4() trỏ sang extensions.uuid_generate_v4()
-- (Supabase cài uuid-ossp trong schema extensions, còn Twenty gọi public.uuid_generate_v4())
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.uuid_generate_v4()
RETURNS uuid
LANGUAGE sql
VOLATILE
AS $$
  SELECT extensions.uuid_generate_v4();
$$;
