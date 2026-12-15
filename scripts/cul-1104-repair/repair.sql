-- CUL-1104 — repair: put the photo's positive back where an owner non-answer cleared it.
-- Subjects are named once, in the CTE, by event id PAIRED with its pet (C-27): the
-- rows the 2026-12-15 count found, nothing wider. Each row is also re-checked against
-- the state it was counted in (photo positive, current unsure/null), so a row an owner
-- has since answered is left alone. RETURNING shows what moved; zero rows is a stop,
-- not "nothing to do". Rollback: rollback.sql (the pre-state is recorded there).
-- edited_at is kept: the row stays the owner's, so a re-analysis still never clobbers it.
WITH subject(event_id, pet_id) AS (
  VALUES
    ('d5b74215-0ff8-44e8-b8bf-a4dce66d00a7'::uuid, 'bf7b196e-6db1-4a34-af34-f1759d380042'::uuid),
    ('d6f95f3d-a76d-4e0a-8ae9-600cc198ab60'::uuid, 'be7be700-0000-4000-8000-000000000ca7'::uuid)
)
UPDATE public.event_ai_analysis a
SET blood_present = (a.ai_raw_payload->>'blood_present')::vomit_blood
FROM subject s
WHERE a.event_id = s.event_id
  AND a.pet_id = s.pet_id
  AND a.incident_type::text = 'vomit'
  AND a.ai_raw_payload->>'blood_present' IN ('fresh_red', 'coffee_ground')
  AND (a.blood_present IS NULL OR a.blood_present::text = 'unsure')
RETURNING a.event_id, a.pet_id, a.blood_present::text AS blood_present_now;
