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
