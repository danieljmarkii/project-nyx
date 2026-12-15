-- CUL-1104 — rollback of repair.sql: both rows held blood_present = 'unsure' before it.
-- Guarded the same way: only a row still holding the repaired photo value moves back.
WITH subject(event_id, pet_id) AS (
  VALUES
    ('d5b74215-0ff8-44e8-b8bf-a4dce66d00a7'::uuid, 'bf7b196e-6db1-4a34-af34-f1759d380042'::uuid),
    ('d6f95f3d-a76d-4e0a-8ae9-600cc198ab60'::uuid, 'be7be700-0000-4000-8000-000000000ca7'::uuid)
)
UPDATE public.event_ai_analysis a
SET blood_present = 'unsure'
FROM subject s
WHERE a.event_id = s.event_id
  AND a.pet_id = s.pet_id
  AND a.blood_present::text = a.ai_raw_payload->>'blood_present'
RETURNING a.event_id, a.pet_id, a.blood_present::text AS blood_present_now;
