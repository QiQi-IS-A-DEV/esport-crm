-- eSports CRM / de33508. Chỉ chạy trên bản sao thử hoặc trong cửa sổ bảo trì sau khi sao lưu.
-- Thay toàn bộ tên workspace trong tệp nếu kết quả truy vấn core.workspace khác.
-- Để chạy thật, thay duy nhất dòng ROLLBACK cuối bằng COMMIT.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '90s';
DO $verify$
BEGIN
  IF (SELECT "databaseSchema" FROM core.workspace WHERE "deletedAt" IS NULL ORDER BY "createdAt" LIMIT 1)
     IS DISTINCT FROM 'workspace_5agrwstdpuqi9zvpqnf34asqx' THEN
    RAISE EXCEPTION 'Sai workspace. Dừng nâng cấp.';
  END IF;
  IF to_regclass('public.portal_player_accounts') IS NULL OR to_regclass('public.portal_team_applications') IS NULL THEN
    RAISE EXCEPTION 'Không tìm thấy các bảng Portal cũ. Kiểm tra đúng DB.';
  END IF;
END;
$verify$;

-- database/esports-business-logic.sql
-- ==============================================================================
-- eSports CRM - Business Logic, Auto-Calculation & Data Validation Rules
-- Áp dụng cho schema workspace của Twenty CRM trên Supabase PostgreSQL
-- ==============================================================================

-- 1. Hàm tính thời hạn hợp đồng (Contract Duration) từ Start Date và End Date
CREATE OR REPLACE FUNCTION workspace_5agrwstdpuqi9zvpqnf34asqx.fn_calc_contract_duration(
    start_d date,
    end_d date
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    iv interval;
    yr int;
    mo int;
    dy int;
    total_days int;
    parts text[] := ARRAY[]::text[];
BEGIN
    IF start_d IS NULL OR end_d IS NULL OR end_d < start_d THEN
        RETURN NULL;
    END IF;

    total_days := end_d - start_d;
    IF total_days = 0 THEN
        RETURN '1 ngày';
    END IF;

    -- Ưu tiên tính theo mốc tròn tháng/năm (hợp đồng kiểu 01/01 -> 31/12 = 1 năm)
    iv := age(end_d + 1, start_d);
    IF EXTRACT(DAY FROM iv)::int <> 0 THEN
        iv := age(end_d, start_d);
    END IF;

    yr := EXTRACT(YEAR FROM iv)::int;
    mo := EXTRACT(MONTH FROM iv)::int;
    dy := EXTRACT(DAY FROM iv)::int;

    IF yr = 0 AND mo = 0 THEN
        RETURN total_days || ' ngày';
    END IF;

    IF yr > 0 THEN
        parts := array_append(parts, yr || ' năm');
    END IF;
    IF mo > 0 THEN
        parts := array_append(parts, mo || ' tháng');
    END IF;
    IF dy > 0 THEN
        parts := array_append(parts, dy || ' ngày');
    END IF;

    RETURN array_to_string(parts, ' ');
END;
$$;

-- 2. Trigger nghiệp vụ cho bảng opportunity (Cơ hội & Hợp đồng tài trợ)
CREATE OR REPLACE FUNCTION workspace_5agrwstdpuqi9zvpqnf34asqx.fn_trg_esports_opportunity_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_person_company_id uuid;
BEGIN
    IF NEW."deletedAt" IS NOT NULL THEN
        RETURN NEW;
    END IF;

    -- 2.1. Giá trị hợp đồng không được âm
    IF NEW."amountAmountMicros" IS NOT NULL AND NEW."amountAmountMicros" < 0 THEN
        RAISE EXCEPTION 'Amount cannot be negative' USING ERRCODE = '22P02';
    END IF;

    -- 2.2. Liên kết chặt chẽ giữa Point of Contact (Person) và Company
    IF NEW."pointOfContactId" IS NOT NULL THEN
        SELECT "companyId"
          INTO v_person_company_id
          FROM workspace_5agrwstdpuqi9zvpqnf34asqx.person
         WHERE id = NEW."pointOfContactId"
           AND "deletedAt" IS NULL
           FOR SHARE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Point of Contact is missing or deleted' USING ERRCODE = '22P02';
        ELSIF v_person_company_id IS NULL AND NEW."companyId" IS NOT NULL THEN
            RAISE EXCEPTION 'Point of Contact has no Company' USING ERRCODE = '22P02';
        ELSIF v_person_company_id IS NOT NULL THEN
            IF NEW."companyId" IS NULL THEN
                -- Tự động điền Company theo người đại diện liên hệ
                NEW."companyId" := v_person_company_id;
            ELSIF NEW."companyId" <> v_person_company_id THEN
                -- Không cho chọn người liên hệ không thuộc công ty đang chọn
                RAISE EXCEPTION 'Point of Contact does not belong to selected Company' USING ERRCODE = '22P02';
            END IF;
        END IF;
    END IF;

    -- 2.3. Ràng buộc ngày bắt đầu / kết thúc & tự động tính Contract Duration
    IF NEW."contractStartDate" IS NOT NULL AND NEW."contractEndDate" IS NOT NULL THEN
        IF NEW."contractEndDate" < NEW."contractStartDate" THEN
            RAISE EXCEPTION 'Contract End Date must be on or after Contract Start Date' USING ERRCODE = '22P02';
        END IF;

        NEW."contractDuration" := workspace_5agrwstdpuqi9zvpqnf34asqx.fn_calc_contract_duration(
            NEW."contractStartDate",
            NEW."contractEndDate"
        );
    ELSIF TG_OP = 'UPDATE' AND (
        (OLD."contractStartDate" IS NOT NULL AND NEW."contractStartDate" IS NULL)
        OR (OLD."contractEndDate" IS NOT NULL AND NEW."contractEndDate" IS NULL)
    ) THEN
        NEW."contractDuration" := NULL;
    END IF;

    -- 2.4. Tạo mới, chuyển giai đoạn và sửa hợp đồng đã ký đều phải đủ dữ liệu.
    IF NEW.stage = 'PROPOSAL' THEN
        IF NEW."companyId" IS NULL
           OR NEW."amountAmountMicros" IS NULL
           OR NEW."amountAmountMicros" <= 0
           OR NEW."contractStartDate" IS NULL
           OR NEW."contractEndDate" IS NULL THEN
            RAISE EXCEPTION 'Ky Ket requires Company, Amount > 0, Contract Start Date, and Contract End Date'
                USING ERRCODE = '22P02';
        END IF;
        PERFORM id FROM workspace_5agrwstdpuqi9zvpqnf34asqx.company
         WHERE id = NEW."companyId" AND "deletedAt" IS NULL FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Company is missing or deleted' USING ERRCODE = '22P02';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_esports_opportunity_rules ON workspace_5agrwstdpuqi9zvpqnf34asqx.opportunity;
CREATE TRIGGER trg_esports_opportunity_rules
BEFORE INSERT OR UPDATE ON workspace_5agrwstdpuqi9zvpqnf34asqx.opportunity
FOR EACH ROW
EXECUTE FUNCTION workspace_5agrwstdpuqi9zvpqnf34asqx.fn_trg_esports_opportunity_rules();

-- 3. Trigger nghiệp vụ cho bảng _player (Tuyển thủ)
CREATE OR REPLACE FUNCTION workspace_5agrwstdpuqi9zvpqnf34asqx.fn_trg_esports_player_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."deletedAt" IS NOT NULL THEN
        RETURN NEW;
    END IF;

    -- 3.1. Kiểm tra định dạng Email
    IF NEW."emailPrimaryEmail" IS NOT NULL AND TRIM(NEW."emailPrimaryEmail") <> '' THEN
        IF NEW."emailPrimaryEmail" !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
            RAISE EXCEPTION 'Invalid player email format' USING ERRCODE = '22P02';
        END IF;
    END IF;

    -- 3.2. Tuổi tuyển thủ eSports phải >= 14 và hợp lệ
    IF NEW."dateOfBirth" IS NOT NULL THEN
        IF NEW."dateOfBirth" > (CURRENT_DATE - INTERVAL '14 years')::date
           OR NEW."dateOfBirth" < DATE '1970-01-01' THEN
            RAISE EXCEPTION 'Player must be at least 14 years old with a valid date of birth' USING ERRCODE = '22P02';
        END IF;
    END IF;

    -- 3.3. Ràng buộc ngày bắt đầu / kết thúc hợp đồng tuyển thủ
    IF NEW."contractStartDate" IS NOT NULL AND NEW."contractEndDate" IS NOT NULL THEN
        IF NEW."contractEndDate" < NEW."contractStartDate" THEN
            RAISE EXCEPTION 'Player Contract End Date must be on or after Contract Start Date' USING ERRCODE = '22P02';
        END IF;
    END IF;

    -- 3.4. Đồng bộ trạng thái hợp đồng khi ngày kết thúc đã qua
    IF NEW."contractEndDate" IS NOT NULL AND NEW."contractEndDate" < CURRENT_DATE THEN
        IF TG_OP = 'UPDATE' AND OLD."contractStatus" IS DISTINCT FROM 'ACTIVE' AND NEW."contractStatus" = 'ACTIVE' THEN
            RAISE EXCEPTION 'Cannot set contractStatus to ACTIVE when Contract End Date is in the past' USING ERRCODE = '22P02';
        ELSIF NEW."contractStatus" IS NULL OR NEW."contractStatus" = 'ACTIVE' THEN
            NEW."contractStatus" := 'EXPIRED';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_esports_player_rules ON workspace_5agrwstdpuqi9zvpqnf34asqx._player;
CREATE TRIGGER trg_esports_player_rules
BEFORE INSERT OR UPDATE ON workspace_5agrwstdpuqi9zvpqnf34asqx._player
FOR EACH ROW
EXECUTE FUNCTION workspace_5agrwstdpuqi9zvpqnf34asqx.fn_trg_esports_player_rules();

-- 4. Trigger kiểm tra Email cho _team và person
CREATE OR REPLACE FUNCTION workspace_5agrwstdpuqi9zvpqnf34asqx.fn_trg_esports_team_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."deletedAt" IS NOT NULL THEN
        RETURN NEW;
    END IF;

    IF NEW."contactEmailPrimaryEmail" IS NOT NULL AND TRIM(NEW."contactEmailPrimaryEmail") <> '' THEN
        IF NEW."contactEmailPrimaryEmail" !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
            RAISE EXCEPTION 'Invalid team contact email format' USING ERRCODE = '22P02';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_esports_team_rules ON workspace_5agrwstdpuqi9zvpqnf34asqx._team;
CREATE TRIGGER trg_esports_team_rules
BEFORE INSERT OR UPDATE ON workspace_5agrwstdpuqi9zvpqnf34asqx._team
FOR EACH ROW
EXECUTE FUNCTION workspace_5agrwstdpuqi9zvpqnf34asqx.fn_trg_esports_team_rules();

CREATE OR REPLACE FUNCTION workspace_5agrwstdpuqi9zvpqnf34asqx.fn_trg_esports_person_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND (OLD."companyId" IS DISTINCT FROM NEW."companyId"
        OR (OLD."deletedAt" IS NULL AND NEW."deletedAt" IS NOT NULL)) THEN
        IF EXISTS (
            SELECT 1 FROM workspace_5agrwstdpuqi9zvpqnf34asqx.opportunity
            WHERE "pointOfContactId" = NEW.id AND "deletedAt" IS NULL
              AND (NEW."deletedAt" IS NOT NULL OR "companyId" IS DISTINCT FROM NEW."companyId")
        ) THEN
            RAISE EXCEPTION 'Reassign linked opportunities first' USING ERRCODE = '23514';
        END IF;
    END IF;
    IF NEW."deletedAt" IS NOT NULL THEN
        RETURN NEW;
    END IF;

    IF NEW."emailsPrimaryEmail" IS NOT NULL AND TRIM(NEW."emailsPrimaryEmail") <> '' THEN
        IF NEW."emailsPrimaryEmail" !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
            RAISE EXCEPTION 'Invalid person email format' USING ERRCODE = '22P02';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_esports_person_rules ON workspace_5agrwstdpuqi9zvpqnf34asqx.person;
CREATE TRIGGER trg_esports_person_rules
BEFORE INSERT OR UPDATE ON workspace_5agrwstdpuqi9zvpqnf34asqx.person
FOR EACH ROW
EXECUTE FUNCTION workspace_5agrwstdpuqi9zvpqnf34asqx.fn_trg_esports_person_rules();

-- 5. Chống trùng lặp tên Đội tuyển, Nhà tài trợ và Nickname tuyển thủ trong cùng đội
CREATE UNIQUE INDEX IF NOT EXISTS uq_esports_team_name
ON workspace_5agrwstdpuqi9zvpqnf34asqx._team (LOWER(TRIM(name)))
WHERE "deletedAt" IS NULL
  AND name IS NOT NULL
  AND TRIM(name) <> ''
  AND LOWER(TRIM(name)) <> 'untitled';

CREATE UNIQUE INDEX IF NOT EXISTS uq_esports_company_name
ON workspace_5agrwstdpuqi9zvpqnf34asqx.company (LOWER(TRIM(name)))
WHERE "deletedAt" IS NULL
  AND name IS NOT NULL
  AND TRIM(name) <> ''
  AND LOWER(TRIM(name)) <> 'untitled';

CREATE UNIQUE INDEX IF NOT EXISTS uq_esports_player_team_nickname
ON workspace_5agrwstdpuqi9zvpqnf34asqx._player ("teamId", LOWER(TRIM(nickname)))
WHERE "deletedAt" IS NULL
  AND "teamId" IS NOT NULL
  AND nickname IS NOT NULL
  AND TRIM(nickname) <> '';

-- backend/src/db/schema.js, initPortalSchema({seed:false}) và backend/src/db/rosterSql.js

    CREATE TABLE IF NOT EXISTS public.portal_role_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid,
      workspace_member_id uuid,
      user_workspace_id uuid,
      full_name text NOT NULL,
      email text NOT NULL UNIQUE,
      requested_role_label text NOT NULL,
      note text DEFAULT '',
      status text NOT NULL DEFAULT 'PENDING',
      reviewed_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.portal_player_accounts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      full_name text NOT NULL,
      player_id uuid,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    ALTER TABLE public.portal_player_accounts
      ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

    CREATE TABLE IF NOT EXISTS public.portal_team_applications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      player_id uuid NOT NULL,
      player_email text NOT NULL,
      team_id uuid NOT NULL,
      message text DEFAULT '',
      status text NOT NULL DEFAULT 'PENDING',
      reviewed_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.portal_user_scopes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_member_id uuid NOT NULL,
      user_email text NOT NULL,
      team_id uuid NOT NULL,
      scope_role text NOT NULL DEFAULT 'ASSIGNED',
      assigned_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (workspace_member_id, team_id)
    );

    CREATE TABLE IF NOT EXISTS public.portal_user_status (
      workspace_member_id uuid PRIMARY KEY,
      email text NOT NULL UNIQUE,
      is_active boolean NOT NULL DEFAULT true,
      notes text DEFAULT '',
      updated_by text,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.portal_opportunity_reviews (
      opportunity_id uuid PRIMARY KEY,
      team_id uuid,
      evaluation_status text NOT NULL DEFAULT 'PENDING_REVIEW',
      evaluation_score integer,
      evaluation_note text DEFAULT '',
      evaluated_by text,
      evaluated_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.portal_audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      actor_email text NOT NULL,
      actor_role text NOT NULL,
      action text NOT NULL,
      target_type text NOT NULL,
      target_id text,
      details jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    
  ALTER TABLE public.portal_team_applications
    ADD COLUMN IF NOT EXISTS rejection_reason text;

  -- Keep the earliest request and preserve all duplicate applications for review.
  WITH ranked AS (
    SELECT id, row_number() OVER (PARTITION BY player_id, team_id ORDER BY created_at, id) AS n
    FROM public.portal_team_applications WHERE status = 'PENDING'
  )
  UPDATE public.portal_team_applications a
  SET status = 'CANCELLED', reviewed_by = 'system-duplicate', updated_at = now()
  FROM ranked r WHERE a.id = r.id AND r.n > 1 AND a.status = 'PENDING';

  CREATE UNIQUE INDEX IF NOT EXISTS uq_portal_pending_application
    ON public.portal_team_applications (player_id, team_id) WHERE status = 'PENDING';

  -- Never pick the owner of a disputed profile automatically.
  DO $guard$
  BEGIN
    IF EXISTS (SELECT player_id FROM public.portal_player_accounts
               WHERE player_id IS NOT NULL GROUP BY player_id HAVING count(*) > 1) THEN
      RAISE EXCEPTION 'Multiple portal_player_accounts share a player_id. Verify ownership and unlink duplicate accounts before migrating.';
    END IF;
  END;
  $guard$;

  CREATE UNIQUE INDEX IF NOT EXISTS uq_portal_player_account
    ON public.portal_player_accounts (player_id);

  CREATE TABLE IF NOT EXISTS public.portal_player_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    player_id uuid NOT NULL,
    action text NOT NULL,
    from_team_id uuid,
    to_team_id uuid,
    before_contract jsonb,
    after_contract jsonb,
    reason text,
    actor_email text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE public.portal_player_history ENABLE ROW LEVEL SECURITY;
  CREATE INDEX IF NOT EXISTS ix_portal_player_history
    ON public.portal_player_history (player_id, id DESC);

  
-- Dùng chính vai trò sở hữu bảng Portal hiện tại để bảo đảm quyền ghi khi bật RLS.
DO $owner$
BEGIN
  IF (SELECT relowner FROM pg_class WHERE oid = 'public.portal_player_history'::regclass)
     <> (SELECT relowner FROM pg_class WHERE oid = 'public.portal_team_applications'::regclass) THEN
    RAISE EXCEPTION 'Chủ sở hữu bảng lịch sử khác bảng đơn. Kiểm tra quyền DB của Portal trước khi tiếp tục.';
  END IF;
END;
$owner$;
ROLLBACK;
