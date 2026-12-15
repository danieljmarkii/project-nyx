-- CUL-1104 — count the rows where an owner's Unclear (or a cleared field) sits over a
-- red flag the photo read raised. Read only. Every reader counts a flag present off the
-- current column, so each row here has lost its Home warning and its report line.
-- Vomit blood positive: fresh_red / coffee_ground. Stool blood and foreign material: yes.
SELECT a.incident_type::text AS incident_type,
       count(*) FILTER (WHERE a.incident_type::text = 'vomit'
         AND a.ai_raw_payload->>'blood_present' IN ('fresh_red', 'coffee_ground')
         AND (a.blood_present IS NULL OR a.blood_present::text = 'unsure')) AS vomit_blood,
       count(*) FILTER (WHERE a.incident_type::text = 'stool'
         AND a.ai_raw_payload->>'blood_present' = 'yes'
         AND (a.stool_blood_present IS NULL OR a.stool_blood_present::text = 'unsure')) AS stool_blood,
       count(*) FILTER (WHERE a.ai_raw_payload->>'foreign_material_present' = 'yes'
         AND (a.foreign_material_present IS NULL OR a.foreign_material_present::text = 'unsure')) AS foreign_material,
       count(*) AS rows_read
FROM public.event_ai_analysis a
GROUP BY 1;

-- Second count (adversarial pass 1): a positive can sit on the column with none in the
-- payload (the CUL-2808 presence write, or an owner's own positive). An owner edit that
-- cleared one of those cannot be seen by the payload, so this counts the edited rows whose
-- read still flags the finding while the column holds a non-answer. Read only; a row here
-- needs a ruling to repair, since the overwritten value is gone.
SELECT a.incident_type::text AS incident_type,
       count(*) FILTER (WHERE a.edited_at IS NOT NULL AND a.incident_type::text = 'vomit'
         AND (a.blood_present IS NULL OR a.blood_present::text = 'unsure')
         AND coalesce(a.ai_raw_payload->>'blood_present', '') NOT IN ('fresh_red', 'coffee_ground')
         AND a.visual_flags::text ILIKE '%blood%') AS vomit_blood_flag_without_payload,
       count(*) FILTER (WHERE a.edited_at IS NOT NULL AND a.incident_type::text = 'stool'
         AND (a.stool_blood_present IS NULL OR a.stool_blood_present::text = 'unsure')
         AND coalesce(a.ai_raw_payload->>'blood_present', '') <> 'yes'
         AND a.visual_flags::text ILIKE '%blood%') AS stool_blood_flag_without_payload,
       count(*) FILTER (WHERE a.edited_at IS NOT NULL
         AND (a.foreign_material_present IS NULL OR a.foreign_material_present::text = 'unsure')
         AND coalesce(a.ai_raw_payload->>'foreign_material_present', '') <> 'yes'
         AND a.visual_flags::text ILIKE '%foreign%') AS foreign_flag_without_payload,
       count(*) FILTER (WHERE a.edited_at IS NOT NULL) AS edited_rows
FROM public.event_ai_analysis a
GROUP BY 1;
