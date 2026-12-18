-- Alle seed-oefeningen krijgen een ENGELSE naam, materiaal consequent tussen haakjes
-- (beslissing Rube 2026-11-19). De UI en spiergroepen blijven Nederlands. UUID's blijven
-- gelijk; de oude namen (NL en EN) en NL-zoektermen zijn aliassen in
-- core/src/exercise-search.ts. Hieronder alleen de 20 namen die echt veranderen; de andere
-- 12 hadden in 0002 al hun definitieve Engelse naam.
--
-- Alleen ONAANGERAAKTE seed-rijen (updated_at nog de seed-tijd uit 2000, niet verwijderd)
-- worden hernoemd: een eigen aanpassing of verwijdering wint altijd. Hernoemde rijen krijgen
-- een nieuwe updated_at en de volgende server_seq, zodat toestellen ze bij hun volgende pull
-- binnenkrijgen (last-write-wins). Opnieuw uitvoeren is veilig.

UPDATE sync_state SET seq = seq + 1 WHERE id = 1;

UPDATE exercises
SET
  name = CASE id
    WHEN 'c3cc5582-d983-4756-989d-6be611f6088b' THEN 'Bench press (barbell)'
    WHEN 'd5ea7e59-597d-4d18-a110-2e2e81862dd4' THEN 'Bench press (dumbbells)'
    WHEN 'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb' THEN 'Incline bench press (dumbbells)'
    WHEN '9a0275b3-1481-4a91-95a9-05ebb3a0ce82' THEN 'Overhead press (barbell)'
    WHEN '528627e3-6f6a-4eb7-b746-87abe4cfaa78' THEN 'Shoulder press (dumbbells)'
    WHEN '421a8e44-9dc2-455b-8ffc-9b304e44de33' THEN 'Lateral raise (dumbbells)'
    WHEN 'ac883d19-8bd5-4917-92fd-c33626419177' THEN 'Face pull (cable)'
    WHEN 'eac9230d-909b-44e4-ad1f-2b202c300553' THEN 'Pull-up'
    WHEN '1503d619-e5df-4580-9383-2ef4d52c36a3' THEN 'Lat pulldown (cable)'
    WHEN 'fb7559e3-4ad7-4e98-af5b-d781d384f3a5' THEN 'Row (barbell)'
    WHEN 'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce' THEN 'Row (cable)'
    WHEN 'ebdc8a9a-25b0-44ac-a87f-884bb9715c15' THEN 'Row (dumbbell)'
    WHEN 'eff387b9-2a47-4c89-8c0d-3753eb990fad' THEN 'Biceps curl (barbell)'
    WHEN '9bba4932-301f-4822-a570-cb8d74a8c5b2' THEN 'Biceps curl (dumbbells)'
    WHEN '106b4127-89d0-4f35-9f55-900aa237bf03' THEN 'Hammer curl (dumbbells)'
    WHEN 'a5ed6131-b71d-468b-a539-b85645cab071' THEN 'Triceps pushdown (cable)'
    WHEN 'd080a539-66bb-4a62-b9b1-6ae5a9307ef7' THEN 'Overhead triceps extension'
    WHEN 'cd46cef7-e551-4e01-8e54-715ed8c37ee1' THEN 'Squat (barbell)'
    WHEN '6ddbe903-a436-4472-ae4d-ec5b108c6fd8' THEN 'Romanian deadlift'
    WHEN '76496299-8c26-4392-987d-ca7f6eda59de' THEN 'Calf raise'
  END,
  updated_at = '2026-11-19T00:00:00.000Z',
  server_seq = (SELECT seq FROM sync_state WHERE id = 1)
WHERE id IN (
    'c3cc5582-d983-4756-989d-6be611f6088b', 'd5ea7e59-597d-4d18-a110-2e2e81862dd4',
    'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb', '9a0275b3-1481-4a91-95a9-05ebb3a0ce82',
    '528627e3-6f6a-4eb7-b746-87abe4cfaa78', '421a8e44-9dc2-455b-8ffc-9b304e44de33',
    'ac883d19-8bd5-4917-92fd-c33626419177', 'eac9230d-909b-44e4-ad1f-2b202c300553',
    '1503d619-e5df-4580-9383-2ef4d52c36a3', 'fb7559e3-4ad7-4e98-af5b-d781d384f3a5',
    'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce', 'ebdc8a9a-25b0-44ac-a87f-884bb9715c15',
    'eff387b9-2a47-4c89-8c0d-3753eb990fad', '9bba4932-301f-4822-a570-cb8d74a8c5b2',
    '106b4127-89d0-4f35-9f55-900aa237bf03', 'a5ed6131-b71d-468b-a539-b85645cab071',
    'd080a539-66bb-4a62-b9b1-6ae5a9307ef7', 'cd46cef7-e551-4e01-8e54-715ed8c37ee1',
    '6ddbe903-a436-4472-ae4d-ec5b108c6fd8', '76496299-8c26-4392-987d-ca7f6eda59de'
  )
  AND updated_at = '2000-01-01T00:00:00.000Z'
  AND deleted_at IS NULL;
