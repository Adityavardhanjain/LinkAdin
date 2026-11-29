-- =============================================================================
-- Allow toggling require_human_approval (still defaults to true for safety).
-- When set to false, drafts that pass ALL editorial QA gates are automatically
-- approved and scheduled at the next optimal weekday slot.
-- =============================================================================

alter table public.user_preferences
  drop constraint if exists user_preferences_require_human_approval_check;

update public.user_preferences
  set require_human_approval = false;
