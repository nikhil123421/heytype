"""Unit tests for app.domain.ids."""

import base64

from app.domain.ids import (
    ROOM_CODE_ALPHABET,
    generate_room_code,
    generate_token,
    generate_token_bytes,
    is_valid_room_code,
    normalize_room_code,
)


def test_alphabet_excludes_confusables() -> None:
    assert not set("0O1IL") & set(ROOM_CODE_ALPHABET)
    assert len(set(ROOM_CODE_ALPHABET)) == len(ROOM_CODE_ALPHABET) == 31
    assert ROOM_CODE_ALPHABET == ROOM_CODE_ALPHABET.upper()


def test_room_code_shape() -> None:
    for _ in range(500):
        code = generate_room_code()
        assert len(code) == 6
        assert set(code) <= set(ROOM_CODE_ALPHABET)
        assert is_valid_room_code(code)


def test_room_code_validation_and_normalization() -> None:
    assert not is_valid_room_code("ABC12")
    assert not is_valid_room_code("ABCDEFG")
    assert not is_valid_room_code("ABCDE0")
    assert not is_valid_room_code("abcdef")
    assert normalize_room_code(" abc23d ") == "ABC23D"


def test_room_codes_vary() -> None:
    assert len({generate_room_code() for _ in range(200)}) > 190


def test_token_has_256_bits() -> None:
    tok = generate_token()
    raw = base64.urlsafe_b64decode(tok + "=" * (-len(tok) % 4))
    assert len(raw) == 32
    assert len(generate_token_bytes()) == 32


def test_tokens_unique() -> None:
    assert len({generate_token() for _ in range(1000)}) == 1000
