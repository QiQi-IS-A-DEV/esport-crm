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
