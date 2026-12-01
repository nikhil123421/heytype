-- 0006_more_passages.sql: four more Passages (p23-p26) so the library holds 26 (Req 43).
-- Safe to re-run: every insert uses ON CONFLICT DO NOTHING.

INSERT INTO passages (passage_id, text) VALUES
('p23', 'The night host of the abandoned radio station read the weather every hour, though the transmitter had been cut years ago. Listeners swore the forecast was always correct, and always ended with a name.'),
('p24', 'A dial turned by no hand drifted across the static until it found a voice reading numbers. The numbers counted down, and when they reached zero every lamp in the broadcast tower went out together.'),
('p25', 'In the basement of the studio, rows of old tapes were labelled with tomorrow''s dates. The engineer played one by mistake, heard his own footsteps on the stairs, and decided to take the long way home.'),
('p26', 'The late shift at the signal tower was quiet until the red light began to blink in a pattern. Someone far below was tapping out a message, and the only word the operator could read was a warning.')
ON CONFLICT (passage_id) DO NOTHING;
