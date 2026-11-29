-- =============================================================================
-- Draft images + weekday cadence default
-- Adds optional image_url and image_alt to drafts for LinkedIn Images API upload.
-- =============================================================================

alter table public.drafts
  add column if not exists image_url text,
  add column if not exists image_alt text;

-- Update default cadence for new users to 5 posts/week (1 every weekday).
alter table public.user_preferences
  alter column target_posts_per_week set default 5;
