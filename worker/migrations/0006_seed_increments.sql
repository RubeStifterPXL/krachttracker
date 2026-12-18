-- Standaard-stapgrootte (increment_kg) van de seed volgens het materiaal in de naam
-- (beslissing Rube 2026-11-19): "(dumbbells)"/"(dumbbell)" = 2 kg; barbell, kabel, machine
-- en overig = 2,5 kg. Dezelfde stap gebruikt de progressie (verhogen/verlagen) en de
-- +/–-knoppen van het logscherm.
--
-- Alleen ONAANGERAAKTE seed-rijen (updated_at = de seed-tijd uit 2000 of de tijd van de
-- hernoeming in 0005, niet verwijderd) en alleen als de stap echt verandert. Gewijzigde rijen
-- krijgen een nieuwe updated_at (net na 0005) en de volgende server_seq, zodat toestellen ze
-- via sync krijgen. Eigen aanpassingen winnen altijd. Opnieuw uitvoeren is veilig.

UPDATE sync_state SET seq = seq + 1 WHERE id = 1;

UPDATE exercises
SET
  increment_kg = CASE
    WHEN id IN (
      'd5ea7e59-597d-4d18-a110-2e2e81862dd4', 'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb',
      '528627e3-6f6a-4eb7-b746-87abe4cfaa78', '421a8e44-9dc2-455b-8ffc-9b304e44de33',
      'ebdc8a9a-25b0-44ac-a87f-884bb9715c15', '9bba4932-301f-4822-a570-cb8d74a8c5b2',
      '106b4127-89d0-4f35-9f55-900aa237bf03'
    ) THEN 2
    ELSE 2.5
  END,
  updated_at = '2026-11-19T00:00:01.000Z',
  server_seq = (SELECT seq FROM sync_state WHERE id = 1)
WHERE id IN (
    'c3cc5582-d983-4756-989d-6be611f6088b', 'd5ea7e59-597d-4d18-a110-2e2e81862dd4',
    'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb', 'd76c18ee-e68a-4ca9-8a6a-b372f9c42125',
    '53360f85-42e6-48ca-81f7-ccd22b3a167d', '9a0275b3-1481-4a91-95a9-05ebb3a0ce82',
    '528627e3-6f6a-4eb7-b746-87abe4cfaa78', '421a8e44-9dc2-455b-8ffc-9b304e44de33',
    '4c6fe62f-eaef-4769-b6d3-096c3bd82162', 'ac883d19-8bd5-4917-92fd-c33626419177',
    'eac9230d-909b-44e4-ad1f-2b202c300553', '1503d619-e5df-4580-9383-2ef4d52c36a3',
    'fb7559e3-4ad7-4e98-af5b-d781d384f3a5', 'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce',
    'ebdc8a9a-25b0-44ac-a87f-884bb9715c15', 'eff387b9-2a47-4c89-8c0d-3753eb990fad',
    '9bba4932-301f-4822-a570-cb8d74a8c5b2', '106b4127-89d0-4f35-9f55-900aa237bf03',
    'a5ed6131-b71d-468b-a539-b85645cab071', 'd080a539-66bb-4a62-b9b1-6ae5a9307ef7',
    'bb891807-cb79-43c2-92cc-1e9d62dedc58', 'cd46cef7-e551-4e01-8e54-715ed8c37ee1',
    '7a0c63d0-6bde-49f9-b052-c13d21758f9f', 'd9ba897c-9253-4c9a-ae73-f77039f55480',
    '763946e3-4961-4da8-8836-bf8aef7659ef', '67aecaed-48c8-4771-922f-33296798139d',
    '6ddbe903-a436-4472-ae4d-ec5b108c6fd8', 'c45d771e-0a93-4b47-a87f-e0448b54ed2a',
    '8cfef1c0-b270-4bd1-a955-be14e35f26c8', '76496299-8c26-4392-987d-ca7f6eda59de',
    'd5ca2577-b2d9-4164-a08c-98b1f31f96fc', 'fecc507e-0bb4-40d3-aca2-8e61866ffc42'
  )
  AND updated_at IN ('2000-01-01T00:00:00.000Z', '2026-11-19T00:00:00.000Z')
  AND deleted_at IS NULL
  AND increment_kg <> CASE
    WHEN id IN (
      'd5ea7e59-597d-4d18-a110-2e2e81862dd4', 'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb',
      '528627e3-6f6a-4eb7-b746-87abe4cfaa78', '421a8e44-9dc2-455b-8ffc-9b304e44de33',
      'ebdc8a9a-25b0-44ac-a87f-884bb9715c15', '9bba4932-301f-4822-a570-cb8d74a8c5b2',
      '106b4127-89d0-4f35-9f55-900aa237bf03'
    ) THEN 2
    ELSE 2.5
  END;
