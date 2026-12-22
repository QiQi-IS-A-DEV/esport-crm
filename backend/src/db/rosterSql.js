'use strict';

module.exports = `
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
`;
