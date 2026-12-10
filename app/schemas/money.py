"""Money as people type it, on the way in.

Every amount a person enters (a gift's price, what a claimer paid, a budget
target) is typed by hand, usually on a phone, and people write prices the way
they read them: `$120`, `1,200`, `$ 24.99`. Pydantic's `Decimal` refuses all
three, and the form could only answer "Failed to add gift." with no reason.

`MoneyInput` drops a leading dollar sign, thousands commas and whitespace before
`Decimal` sees the value. Currency is single and implicit (ADR 0009), so the `$`
carries no information to lose. Anything still not a number after that is
refused as before. Read schemas keep plain `Decimal`: this is for input only.
"""

from decimal import Decimal
from typing import Annotated, Any

from pydantic import BeforeValidator


def _strip_money_formatting(value: Any) -> Any:
    """Remove the formatting people type around an amount.

    Parameters:
        value: The raw field value from the request body.

    Returns:
        The value with a leading `$`, commas and whitespace removed when it is a
        string; any other value unchanged, for `Decimal` to judge.
    """
    if not isinstance(value, str):
        return value
    cleaned: str = value.replace(",", "").replace(" ", "").strip()
    return cleaned.removeprefix("$")


MoneyInput = Annotated[Decimal, BeforeValidator(_strip_money_formatting)]
