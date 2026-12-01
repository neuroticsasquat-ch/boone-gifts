"""`PUT /lists/{id}/arrangement` and the order a list reads in (NEU-2670).

The arrangement is the owner's, everyone reads it, and it is written whole: a
body that does not name exactly the list's gifts is refused, never merged
(ADR 0019).
"""

from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.models.gift import Gift
from app.models.gift_list import GiftList


@pytest.fixture
def world(client, db, member_user, member_headers, admin_headers, shared_list):
    """The member's list, shared with the admin, holding three gifts added
    through the API, plus a gift on another of the member's lists."""
    ids = [
        client.post(
            f"/lists/{shared_list.id}/gifts", headers=member_headers, json={"name": name}
        ).json()["id"]
        for name in ("Kettle", "Book", "Scarf")
    ]
    elsewhere = GiftList(name="Another list", owner_id=member_user.id)
    db.add(elsewhere)
    db.flush()
    stray = Gift(list_id=elsewhere.id, name="Elsewhere")
    db.add(stray)
    db.flush()
    return SimpleNamespace(
        list=shared_list,
        ids=ids,
        stray_id=stray.id,
        owner=member_headers,
        viewer=admin_headers,
    )


def _arrange(client, world, unsectioned, sections=(), headers=None):
    return client.put(
        f"/lists/{world.list.id}/arrangement",
        headers=headers or world.owner,
        json={"unsectioned": list(unsectioned), "sections": list(sections)},
    )


def _order(client, world, headers):
    detail = client.get(f"/lists/{world.list.id}", headers=headers).json()
    return [gift["id"] for gift in detail["gifts"]]


def _positions(db, list_id):
    return db.execute(
        select(Gift.id, Gift.position).where(Gift.list_id == list_id).order_by(Gift.id)
    ).all()


def test_new_gifts_are_numbered_in_the_order_they_are_added(db, world):
    assert _positions(db, world.list.id) == [(gift_id, i) for i, gift_id in enumerate(world.ids)]


def test_a_reversed_arrangement_is_what_the_owner_and_a_viewer_read(client, world):
    reversed_ids = world.ids[::-1]

    response = _arrange(client, world, reversed_ids)

    assert response.status_code == 200
    assert [gift["id"] for gift in response.json()["gifts"]] == reversed_ids
    assert _order(client, world, world.owner) == reversed_ids
    assert _order(client, world, world.viewer) == reversed_ids


def test_the_answer_is_the_owners_detail(client, world):
    body = _arrange(client, world, world.ids[::-1]).json()

    assert "claim_candidates" not in body
    assert {"id", "name", "owner_id", "gifts"} <= set(body)


@pytest.mark.parametrize(
    "build",
    [
        pytest.param(lambda w: w.ids[:-1], id="a gift missing"),
        pytest.param(lambda w: [*w.ids, w.ids[0]], id="a gift repeated"),
        pytest.param(lambda w: [*w.ids[:-1], w.ids[0]], id="a gift repeated in place of another"),
        pytest.param(lambda w: [*w.ids, 999_999], id="an unknown gift"),
        pytest.param(lambda w: [*w.ids, w.stray_id], id="a gift from another list"),
    ],
)
def test_a_stale_arrangement_is_refused_and_writes_nothing(client, db, world, build):
    before = _positions(db, world.list.id)

    # Reversed, so that a body wrongly accepted would show as moved positions.
    response = _arrange(client, world, build(world)[::-1])

    assert response.status_code == 409
    assert response.json()["detail"] == "This list has changed."
    assert _positions(db, world.list.id) == before


def test_naming_a_section_the_list_does_not_hold_is_refused(client, db, world):
    before = _positions(db, world.list.id)

    response = _arrange(client, world, world.ids[::-1], sections=[{"id": 1, "gift_ids": []}])

    assert response.status_code == 409
    assert response.json()["detail"] == "This list has changed."
    assert _positions(db, world.list.id) == before


def test_a_viewer_cannot_arrange_the_list(client, db, world):
    before = _positions(db, world.list.id)

    response = _arrange(client, world, world.ids[::-1], headers=world.viewer)

    assert response.status_code == 403
    assert _positions(db, world.list.id) == before


def test_a_gift_added_after_a_reorder_comes_last(client, db, world):
    _arrange(client, world, world.ids[::-1])

    added = client.post(
        f"/lists/{world.list.id}/gifts", headers=world.owner, json={"name": "Gloves"}
    ).json()["id"]
    # Production gives each request its own session; this suite shares one, so
    # the list's gift collection loaded before the add is stale here.
    db.expire_all()

    assert _order(client, world, world.owner) == [*world.ids[::-1], added]
