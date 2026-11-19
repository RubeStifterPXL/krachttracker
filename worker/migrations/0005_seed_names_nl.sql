-- Alle seed-oefeningen krijgen een Nederlandse naam (beslissing Rube 2026-11-19).
-- UUID's blijven gelijk; de oude (Engelse) namen zijn aliassen in core/src/exercise-search.ts.
--
-- Alleen ONAANGERAAKTE seed-rijen (updated_at nog de seed-tijd uit 2000, niet verwijderd)
-- worden hernoemd: een eigen aanpassing of verwijdering wint altijd. Hernoemde rijen krijgen
-- een nieuwe updated_at en de volgende server_seq, zodat toestellen ze bij hun volgende pull
-- binnenkrijgen (last-write-wins). Opnieuw uitvoeren is veilig.

UPDATE sync_state SET seq = seq + 1 WHERE id = 1;

UPDATE exercises
SET
  name = CASE id
    WHEN 'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb' THEN 'Schuin bankdrukken (halters)'
    WHEN 'd5ea7e59-597d-4d18-a110-2e2e81862dd4' THEN 'Bankdrukken (halters)'
    WHEN 'd76c18ee-e68a-4ca9-8a6a-b372f9c42125' THEN 'Dippen'
    WHEN '53360f85-42e6-48ca-81f7-ccd22b3a167d' THEN 'Borstvlinders (kabel)'
    WHEN '9a0275b3-1481-4a91-95a9-05ebb3a0ce82' THEN 'Schouderdrukken (stang)'
    WHEN '528627e3-6f6a-4eb7-b746-87abe4cfaa78' THEN 'Schouderdrukken (halters)'
    WHEN '421a8e44-9dc2-455b-8ffc-9b304e44de33' THEN 'Zijwaarts heffen (halters)'
    WHEN '4c6fe62f-eaef-4769-b6d3-096c3bd82162' THEN 'Omgekeerde vlinders'
    WHEN 'ac883d19-8bd5-4917-92fd-c33626419177' THEN 'Gezichtstrekken (kabel)'
    WHEN '1503d619-e5df-4580-9383-2ef4d52c36a3' THEN 'Lattrekken (kabel)'
    WHEN 'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce' THEN 'Roeien (kabel)'
    WHEN 'ebdc8a9a-25b0-44ac-a87f-884bb9715c15' THEN 'Roeien (halter)'
    WHEN 'eff387b9-2a47-4c89-8c0d-3753eb990fad' THEN 'Bicepscurl (stang)'
    WHEN '9bba4932-301f-4822-a570-cb8d74a8c5b2' THEN 'Bicepscurl (halters)'
    WHEN '106b4127-89d0-4f35-9f55-900aa237bf03' THEN 'Hamercurl (halters)'
    WHEN 'a5ed6131-b71d-468b-a539-b85645cab071' THEN 'Tricepsdrukken (kabel)'
    WHEN 'd080a539-66bb-4a62-b9b1-6ae5a9307ef7' THEN 'Tricepsstrekken boven het hoofd'
    WHEN 'bb891807-cb79-43c2-92cc-1e9d62dedc58' THEN 'Tricepsstrekken liggend'
    WHEN 'cd46cef7-e551-4e01-8e54-715ed8c37ee1' THEN 'Kniebuigen (stang)'
    WHEN '7a0c63d0-6bde-49f9-b052-c13d21758f9f' THEN 'Beenpers'
    WHEN 'd9ba897c-9253-4c9a-ae73-f77039f55480' THEN 'Bulgaarse splitsquat'
    WHEN '763946e3-4961-4da8-8836-bf8aef7659ef' THEN 'Beenstrekken'
    WHEN '6ddbe903-a436-4472-ae4d-ec5b108c6fd8' THEN 'Roemeens deadliften'
    WHEN 'c45d771e-0a93-4b47-a87f-e0448b54ed2a' THEN 'Deadliften'
    WHEN '67aecaed-48c8-4771-922f-33296798139d' THEN 'Beenbuigen'
    WHEN '8cfef1c0-b270-4bd1-a955-be14e35f26c8' THEN 'Heupstoten'
    WHEN 'd5ca2577-b2d9-4164-a08c-98b1f31f96fc' THEN 'Buikcrunch (kabel)'
    WHEN 'fecc507e-0bb4-40d3-aca2-8e61866ffc42' THEN 'Hangend benen heffen'
  END,
  updated_at = '2026-11-19T00:00:00.000Z',
  server_seq = (SELECT seq FROM sync_state WHERE id = 1)
WHERE id IN (
    'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb', 'd5ea7e59-597d-4d18-a110-2e2e81862dd4',
    'd76c18ee-e68a-4ca9-8a6a-b372f9c42125', '53360f85-42e6-48ca-81f7-ccd22b3a167d',
    '9a0275b3-1481-4a91-95a9-05ebb3a0ce82', '528627e3-6f6a-4eb7-b746-87abe4cfaa78',
    '421a8e44-9dc2-455b-8ffc-9b304e44de33', '4c6fe62f-eaef-4769-b6d3-096c3bd82162',
    'ac883d19-8bd5-4917-92fd-c33626419177', '1503d619-e5df-4580-9383-2ef4d52c36a3',
    'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce', 'ebdc8a9a-25b0-44ac-a87f-884bb9715c15',
    'eff387b9-2a47-4c89-8c0d-3753eb990fad', '9bba4932-301f-4822-a570-cb8d74a8c5b2',
    '106b4127-89d0-4f35-9f55-900aa237bf03', 'a5ed6131-b71d-468b-a539-b85645cab071',
    'd080a539-66bb-4a62-b9b1-6ae5a9307ef7', 'bb891807-cb79-43c2-92cc-1e9d62dedc58',
    'cd46cef7-e551-4e01-8e54-715ed8c37ee1', '7a0c63d0-6bde-49f9-b052-c13d21758f9f',
    'd9ba897c-9253-4c9a-ae73-f77039f55480', '763946e3-4961-4da8-8836-bf8aef7659ef',
    '6ddbe903-a436-4472-ae4d-ec5b108c6fd8', 'c45d771e-0a93-4b47-a87f-e0448b54ed2a',
    '67aecaed-48c8-4771-922f-33296798139d', '8cfef1c0-b270-4bd1-a955-be14e35f26c8',
    'd5ca2577-b2d9-4164-a08c-98b1f31f96fc', 'fecc507e-0bb4-40d3-aca2-8e61866ffc42'
  )
  AND updated_at = '2000-01-01T00:00:00.000Z'
  AND deleted_at IS NULL;
