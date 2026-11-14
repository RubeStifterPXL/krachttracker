-- Basis-oefeningenbibliotheek.
-- Vaste UUID's en updated_at in het jaar 2000: elke eigen aanpassing (ook een tombstone)
-- heeft een nieuwere updated_at en wint dus altijd. server_seq 1 = de eerste "push",
-- zodat een nieuwe client ze bij de eerste pull (cursor 0) binnenhaalt.
--
-- Idempotent: opnieuw uitvoeren (bv. na een restore) maakt geen duplicaten, overschrijft
-- geen eigen aanpassingen en zet de cursor nooit terug.

INSERT OR IGNORE INTO exercises (
  id, name, increment_kg, set_count, default_range, same_range_for_all_sets, set_ranges,
  start_weight_kg, primary_muscles, secondary_muscles, updated_at, deleted_at, server_seq
) VALUES
  ('c3cc5582-d983-4756-989d-6be611f6088b', 'Bankdrukken (stang)', 2.5, 2, '{"min":6,"max":10}', 1, '{}', NULL, '["borst"]', '["triceps","schouders"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb', 'Schuin bankdrukken (dumbbells)', 2, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["borst"]', '["schouders","triceps"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('d5ea7e59-597d-4d18-a110-2e2e81862dd4', 'Bankdrukken (dumbbells)', 2, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["borst"]', '["triceps","schouders"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('d76c18ee-e68a-4ca9-8a6a-b372f9c42125', 'Dips', 2.5, 2, '{"min":6,"max":12}', 1, '{}', NULL, '["borst","triceps"]', '["schouders"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('53360f85-42e6-48ca-81f7-ccd22b3a167d', 'Cable fly', 2.5, 2, '{"min":10,"max":15}', 1, '{}', NULL, '["borst"]', '[]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('9a0275b3-1481-4a91-95a9-05ebb3a0ce82', 'Overhead press (stang)', 2.5, 2, '{"min":6,"max":10}', 1, '{}', NULL, '["schouders"]', '["triceps"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('528627e3-6f6a-4eb7-b746-87abe4cfaa78', 'Schouderdrukken (dumbbells)', 2, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["schouders"]', '["triceps"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('421a8e44-9dc2-455b-8ffc-9b304e44de33', 'Lateral raise', 1, 2, '{"min":10,"max":15}', 1, '{}', NULL, '["schouders"]', '[]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('4c6fe62f-eaef-4769-b6d3-096c3bd82162', 'Reverse fly', 1, 2, '{"min":12,"max":15}', 1, '{}', NULL, '["schouders"]', '["rug"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('ac883d19-8bd5-4917-92fd-c33626419177', 'Face pull', 2.5, 2, '{"min":12,"max":15}', 1, '{}', NULL, '["schouders"]', '["rug"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('eac9230d-909b-44e4-ad1f-2b202c300553', 'Optrekken', 2.5, 2, '{"min":6,"max":10}', 1, '{}', NULL, '["rug"]', '["biceps"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('1503d619-e5df-4580-9383-2ef4d52c36a3', 'Lat pulldown', 2.5, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["rug"]', '["biceps"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('fb7559e3-4ad7-4e98-af5b-d781d384f3a5', 'Roeien (stang)', 2.5, 2, '{"min":6,"max":10}', 1, '{}', NULL, '["rug"]', '["biceps","onderarmen"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce', 'Cable row', 2.5, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["rug"]', '["biceps"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('ebdc8a9a-25b0-44ac-a87f-884bb9715c15', 'Roeien (dumbbell)', 2, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["rug"]', '["biceps"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('eff387b9-2a47-4c89-8c0d-3753eb990fad', 'Curl (stang)', 1.25, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["biceps"]', '["onderarmen"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('9bba4932-301f-4822-a570-cb8d74a8c5b2', 'Curl (dumbbells)', 1, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["biceps"]', '["onderarmen"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('106b4127-89d0-4f35-9f55-900aa237bf03', 'Hammer curl', 1, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["biceps"]', '["onderarmen"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('a5ed6131-b71d-468b-a539-b85645cab071', 'Triceps pushdown', 2.5, 2, '{"min":10,"max":15}', 1, '{}', NULL, '["triceps"]', '[]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('d080a539-66bb-4a62-b9b1-6ae5a9307ef7', 'Triceps extension boven het hoofd', 2.5, 2, '{"min":10,"max":15}', 1, '{}', NULL, '["triceps"]', '[]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('bb891807-cb79-43c2-92cc-1e9d62dedc58', 'Skull crusher', 1.25, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["triceps"]', '[]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('cd46cef7-e551-4e01-8e54-715ed8c37ee1', 'Squat', 2.5, 2, '{"min":5,"max":8}', 1, '{}', NULL, '["quadriceps"]', '["bilspieren"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('7a0c63d0-6bde-49f9-b052-c13d21758f9f', 'Leg press', 5, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["quadriceps"]', '["bilspieren"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('d9ba897c-9253-4c9a-ae73-f77039f55480', 'Bulgarian split squat', 2, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["quadriceps"]', '["bilspieren"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('763946e3-4961-4da8-8836-bf8aef7659ef', 'Leg extension', 2.5, 2, '{"min":10,"max":15}', 1, '{}', NULL, '["quadriceps"]', '[]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('6ddbe903-a436-4472-ae4d-ec5b108c6fd8', 'Roemeense deadlift', 2.5, 2, '{"min":6,"max":10}', 1, '{}', NULL, '["hamstrings"]', '["bilspieren","onderrug"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('c45d771e-0a93-4b47-a87f-e0448b54ed2a', 'Deadlift', 2.5, 2, '{"min":3,"max":6}', 1, '{}', NULL, '["bilspieren","hamstrings"]', '["rug","onderrug","onderarmen"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('67aecaed-48c8-4771-922f-33296798139d', 'Leg curl', 2.5, 2, '{"min":10,"max":15}', 1, '{}', NULL, '["hamstrings"]', '[]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('8cfef1c0-b270-4bd1-a955-be14e35f26c8', 'Hip thrust', 5, 2, '{"min":8,"max":12}', 1, '{}', NULL, '["bilspieren"]', '["hamstrings"]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('76496299-8c26-4392-987d-ca7f6eda59de', 'Kuitheffen', 2.5, 2, '{"min":10,"max":15}', 1, '{}', NULL, '["kuiten"]', '[]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('d5ca2577-b2d9-4164-a08c-98b1f31f96fc', 'Cable crunch', 2.5, 2, '{"min":10,"max":15}', 1, '{}', NULL, '["buikspieren"]', '[]', '2000-01-01T00:00:00.000Z', NULL, 1),
  ('fecc507e-0bb4-40d3-aca2-8e61866ffc42', 'Hanging leg raise', 1, 2, '{"min":10,"max":15}', 1, '{}', NULL, '["buikspieren"]', '[]', '2000-01-01T00:00:00.000Z', NULL, 1);

UPDATE sync_state SET seq = MAX(seq, 1) WHERE id = 1;
