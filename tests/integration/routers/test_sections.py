"""A list's sections (NEU-2672): the CRUD, gifts placed in them, and the
arrangement write and read once sections exist.

A section is the owner's, everyone the list is shared with reads it, and
deleting one never deletes a gift (ADR 0019).
"""

from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.models.gift import Gift
from app.models.gift_list import GiftList
from app.models.list_section import ListSection
from app.sections import repository as section_repo


@pytest.fixture
def world(client, db, member_user, member_headers, admin_headers, shared_list):
    """The member's list, shared with the admin, and another list of the
    member's holding a section of its own."""
    elsewhere = GiftList(name="Another list", owner_id=member_user.id)
    db.add(elsewhere)
    db.flush()
    stray = ListSection(list_id=elsewhere.id, name="Elsewhere", position=0)
    db.add(stray)
    db.flush()
    return SimpleNamespace(
        list=shared_list,
        url=f"/lists/{shared_list.id}",
        stray_section_id=stray.id,
        owner=member_headers,
        viewer=admin_headers,
    )


def _add_section(client, world, name):
    return client.post(f"{world.url}/sections", headers=world.owner, json={"name": name})


def _section(client, world, name) -> int:
    response = _add_section(client, world, name)
    assert response.status_code == 201
    return response.json()["id"]


def _gift(client, world, name, section_id=None) -> int:
    body: dict = {"name": name}
    if section_id is not None:
        body["section_id"] = section_id
    response = client.post(f"{world.url}/gifts", headers=world.owner, json=body)
    assert response.status_code == 201
    return response.json()["id"]


def _detail(client, db, world, headers):
    # Production gives each request its own session; this suite shares one, so
    # a gift collection loaded before a write through the API can be stale here.
    db.expire_all()
    response = client.get(world.url, headers=headers)
    assert response.status_code == 200
    return response.json()


def _placement(db, list_id):
    """Every gift's `(id, section_id, position)`, by id."""
    return db.execute(
        select(Gift.id, Gift.section_id, Gift.position)
        .where(Gift.list_id == list_id)
        .order_by(Gift.id)
    ).all()


# --- creating, renaming and deleting ---


def test_a_section_is_created_last_and_read_by_owner_and_viewer(client, db, world):
    books = _section(client, world, "Books")
    kitchen = _section(client, world, "  Kitchen  ")

    for headers in (world.owner, world.viewer):
        sections = _detail(client, db, world, headers)["sections"]
        assert sections == [{"id": books, "name": "Books"}, {"id": kitchen, "name": "Kitchen"}]


def test_creating_answers_the_section(client, world):
    response = _add_section(client, world, "Books")

    assert response.status_code == 201
    assert response.json() == {"id": response.json()["id"], "name": "Books"}


def test_a_section_is_renamed(client, db, world):
    books = _section(client, world, "Books")

    response = client.put(
        f"{world.url}/sections/{books}", headers=world.owner, json={"name": "Reading"}
    )

    assert response.status_code == 200
    assert response.json() == {"id": books, "name": "Reading"}
    assert _detail(client, db, world, world.owner)["sections"] == [{"id": books, "name": "Reading"}]


def test_a_section_may_be_renamed_to_its_own_name_in_another_case(client, world):
    books = _section(client, world, "Books")

    response = client.put(
        f"{world.url}/sections/{books}", headers=world.owner, json={"name": "BOOKS"}
    )

    assert response.status_code == 200
    assert response.json()["name"] == "BOOKS"


def test_an_empty_section_is_deleted(client, db, world):
    books = _section(client, world, "Books")

    response = client.delete(f"{world.url}/sections/{books}", headers=world.owner)

    assert response.status_code == 204
    assert _detail(client, db, world, world.owner)["sections"] == []


def test_deleting_a_section_appends_its_gifts_to_the_unsectioned_in_order(client, db, world):
    books = _section(client, world, "Books")
    c = _gift(client, world, "C")
    a = _gift(client, world, "A", books)
    b = _gift(client, world, "B", books)

    response = client.delete(f"{world.url}/sections/{books}", headers=world.owner)

    assert response.status_code == 204
    gifts = _detail(client, db, world, world.owner)["gifts"]
    assert [gift["id"] for gift in gifts] == [c, a, b]
    assert [gift["section_id"] for gift in gifts] == [None, None, None]
    assert db.get(Gift, a) is not None and db.get(Gift, b) is not None


# --- refusals ---


def test_a_name_taken_in_another_case_is_refused(client, world):
    _section(client, world, "Books")

    response = _add_section(client, world, "books")

    assert response.status_code == 409
    assert response.json()["detail"] == "This list already has a section called Books."


def test_renaming_to_another_sections_name_is_refused(client, world):
    _section(client, world, "Books")
    kitchen = _section(client, world, "Kitchen")

    response = client.put(
        f"{world.url}/sections/{kitchen}", headers=world.owner, json={"name": " BOOKS "}
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "This list already has a section called Books."


def test_the_same_name_on_another_list_is_allowed(client, world):
    assert _add_section(client, world, "Elsewhere").status_code == 201


@pytest.mark.parametrize(
    "name",
    [
        pytest.param("", id="empty"),
        pytest.param("   ", id="blank"),
        pytest.param("x" * 101, id="101"),
    ],
)
def test_a_bad_name_is_refused(client, world, name):
    assert _add_section(client, world, name).status_code == 422


def test_a_name_of_100_characters_is_accepted(client, world):
    assert _add_section(client, world, "x" * 100).status_code == 201


def test_a_bad_rename_is_refused(client, world):
    books = _section(client, world, "Books")

    response = client.put(f"{world.url}/sections/{books}", headers=world.owner, json={"name": " "})

    assert response.status_code == 422


@pytest.mark.parametrize("method", ["put", "delete"])
def test_another_lists_section_is_not_found(client, db, world, method):
    response = client.request(
        method,
        f"{world.url}/sections/{world.stray_section_id}",
        headers=world.owner,
        json={"name": "Mine now"} if method == "put" else None,
    )

    assert response.status_code == 404
    assert db.get(ListSection, world.stray_section_id).name == "Elsewhere"


@pytest.mark.parametrize("method", ["put", "delete"])
def test_an_unknown_section_is_not_found(client, world, method):
    response = client.request(
        method,
        f"{world.url}/sections/999999",
        headers=world.owner,
        json={"name": "Nothing"} if method == "put" else None,
    )

    assert response.status_code == 404


def test_a_viewer_cannot_create_rename_or_delete_a_section(client, db, world):
    books = _section(client, world, "Books")
    section_url = f"{world.url}/sections/{books}"

    created = client.post(f"{world.url}/sections", headers=world.viewer, json={"name": "Mine"})
    renamed = client.put(section_url, headers=world.viewer, json={"name": "Mine"})
    deleted = client.delete(section_url, headers=world.viewer)

    assert (created.status_code, renamed.status_code, deleted.status_code) == (403, 403, 403)
    assert _detail(client, db, world, world.owner)["sections"] == [{"id": books, "name": "Books"}]


# --- gifts placed in sections ---


def test_a_gift_created_in_a_section_lands_last_there(client, db, world):
    books = _section(client, world, "Books")
    loose = _gift(client, world, "Loose")
    first = _gift(client, world, "First", books)
    second = _gift(client, world, "Second", books)

    assert _placement(db, world.list.id) == [
        (loose, None, 0),
        (first, books, 0),
        (second, books, 1),
    ]


def test_a_gift_moved_to_another_group_lands_last_there(client, db, world):
    books = _section(client, world, "Books")
    loose = _gift(client, world, "Loose")
    first = _gift(client, world, "First", books)
    moving = _gift(client, world, "Moving")

    into = client.put(
        f"{world.url}/gifts/{moving}", headers=world.owner, json={"section_id": books}
    )
    assert into.status_code == 200
    assert into.json()["section_id"] == books
    assert _placement(db, world.list.id) == [
        (loose, None, 0),
        (first, books, 0),
        (moving, books, 1),
    ]

    out = client.put(f"{world.url}/gifts/{first}", headers=world.owner, json={"section_id": None})
    assert out.status_code == 200
    assert out.json()["section_id"] is None
    assert _placement(db, world.list.id) == [(loose, None, 0), (first, None, 1), (moving, books, 1)]


@pytest.mark.parametrize(
    "body",
    [
        pytest.param({"name": "Renamed"}, id="section omitted"),
        pytest.param({"name": "Renamed", "section_id": "SAME"}, id="section unchanged"),
    ],
)
def test_an_edit_that_does_not_change_the_section_leaves_the_position(client, db, world, body):
    books = _section(client, world, "Books")
    first = _gift(client, world, "First", books)
    _gift(client, world, "Second", books)
    _gift(client, world, "Third", books)
    before = _placement(db, world.list.id)
    if body.get("section_id") == "SAME":
        body = {**body, "section_id": books}

    response = client.put(f"{world.url}/gifts/{first}", headers=world.owner, json=body)

    assert response.status_code == 200
    assert _placement(db, world.list.id) == before


def test_a_gift_naming_another_lists_section_is_refused(client, db, world):
    created = client.post(
        f"{world.url}/gifts",
        headers=world.owner,
        json={"name": "Lamp", "section_id": world.stray_section_id},
    )
    assert created.status_code == 400
    assert created.json()["detail"] == "That section is not on this list."

    gift = _gift(client, world, "Lamp")
    updated = client.put(
        f"{world.url}/gifts/{gift}",
        headers=world.owner,
        json={"section_id": world.stray_section_id},
    )
    assert updated.status_code == 400
    assert updated.json()["detail"] == "That section is not on this list."
    assert _placement(db, world.list.id) == [(gift, None, 0)]


def test_a_gift_naming_an_unknown_section_is_refused(client, world):
    response = client.post(
        f"{world.url}/gifts", headers=world.owner, json={"name": "Lamp", "section_id": 999999}
    )

    assert response.status_code == 400


# --- reading and arranging ---


@pytest.fixture
def arranged(client, world):
    """Two sections, one empty, and gifts in the unsectioned group and in the
    first section."""
    books = _section(client, world, "Books")
    garden = _section(client, world, "Garden")
    loose = _gift(client, world, "Loose")
    novel = _gift(client, world, "Novel", books)
    atlas = _gift(client, world, "Atlas", books)
    return SimpleNamespace(books=books, garden=garden, loose=loose, novel=novel, atlas=atlas)


def _arrange(client, world, unsectioned, sections, headers=None):
    return client.put(
        f"{world.url}/arrangement",
        headers=headers or world.owner,
        json={"unsectioned": unsectioned, "sections": sections},
    )


def test_gifts_read_unsectioned_first_then_section_by_section(client, db, world, arranged):
    a = arranged
    for headers in (world.owner, world.viewer):
        detail = _detail(client, db, world, headers)
        assert [gift["id"] for gift in detail["gifts"]] == [a.loose, a.novel, a.atlas]
        assert [gift["section_id"] for gift in detail["gifts"]] == [None, a.books, a.books]
        assert [section["id"] for section in detail["sections"]] == [a.books, a.garden]


def test_an_arrangement_moving_gifts_and_sections_is_what_everyone_reads(
    client, db, world, arranged
):
    a = arranged
    response = _arrange(
        client,
        world,
        [a.atlas],
        [
            {"id": a.garden, "gift_ids": [a.novel, a.loose]},
            {"id": a.books, "gift_ids": []},
        ],
    )

    assert response.status_code == 200
    assert [gift["id"] for gift in response.json()["gifts"]] == [a.atlas, a.novel, a.loose]
    for headers in (world.owner, world.viewer):
        detail = _detail(client, db, world, headers)
        assert [section["id"] for section in detail["sections"]] == [a.garden, a.books]
        assert [(gift["id"], gift["section_id"]) for gift in detail["gifts"]] == [
            (a.atlas, None),
            (a.novel, a.garden),
            (a.loose, a.garden),
        ]
    assert _placement(db, world.list.id) == sorted(
        [(a.atlas, None, 0), (a.novel, a.garden, 0), (a.loose, a.garden, 1)]
    )


@pytest.mark.parametrize(
    "build",
    [
        pytest.param(
            lambda a: ([a.loose], [{"id": a.books, "gift_ids": [a.novel, a.atlas]}]),
            id="a section missing",
        ),
        pytest.param(
            lambda a: (
                [a.loose],
                [
                    {"id": a.books, "gift_ids": [a.novel, a.atlas]},
                    {"id": a.garden, "gift_ids": []},
                    {"id": a.garden, "gift_ids": []},
                ],
            ),
            id="a section repeated",
        ),
        pytest.param(
            lambda a: (
                [a.loose],
                [
                    {"id": a.books, "gift_ids": [a.novel, a.atlas]},
                    {"id": a.garden, "gift_ids": []},
                    {"id": 999999, "gift_ids": []},
                ],
            ),
            id="an unknown section",
        ),
        pytest.param(
            lambda a: (
                [a.loose],
                [
                    {"id": a.books, "gift_ids": [a.novel]},
                    {"id": a.garden, "gift_ids": []},
                ],
            ),
            id="a sectioned gift missing",
        ),
        pytest.param(
            lambda a: (
                [a.loose, a.novel],
                [
                    {"id": a.books, "gift_ids": [a.novel, a.atlas]},
                    {"id": a.garden, "gift_ids": []},
                ],
            ),
            id="a gift named in two groups",
        ),
    ],
)
def test_a_stale_arrangement_is_refused_and_writes_nothing(client, db, world, arranged, build):
    before = _placement(db, world.list.id)
    sections_before = db.execute(
        select(ListSection.id, ListSection.position).where(ListSection.list_id == world.list.id)
    ).all()
    unsectioned, sections = build(arranged)

    response = _arrange(client, world, unsectioned, sections[::-1])

    assert response.status_code == 409
    assert response.json()["detail"] == "This list has changed."
    assert _placement(db, world.list.id) == before
    assert (
        db.execute(
            select(ListSection.id, ListSection.position).where(ListSection.list_id == world.list.id)
        ).all()
        == sections_before
    )


def test_another_lists_section_in_an_arrangement_is_refused(client, db, world, arranged):
    a = arranged
    response = _arrange(
        client,
        world,
        [a.loose],
        [
            {"id": a.books, "gift_ids": [a.novel, a.atlas]},
            {"id": a.garden, "gift_ids": []},
            {"id": world.stray_section_id, "gift_ids": []},
        ],
    )

    assert response.status_code == 409


# --- the delete paths, with foreign keys on ---


def test_a_list_with_sections_is_deleted(client, db, world, arranged):
    response = client.delete(world.url, headers=world.owner)

    assert response.status_code == 204
    assert (
        db.execute(select(ListSection).where(ListSection.list_id == world.list.id)).first() is None
    )


def test_a_user_owning_sections_is_deleted(client, db, world, arranged, member_user, admin_headers):
    response = client.delete(f"/users/{member_user.id}?purge=true", headers=admin_headers)

    assert response.status_code == 204
    assert db.execute(select(ListSection)).first() is None


# --- the constraint behind the service's check ---


def test_a_rename_refused_by_the_constraint_unwinds_only_itself(client, db, world):
    """The race the service's own check can lose: an exact duplicate reaches the
    unique constraint. The refusal must leave the caller's transaction usable."""
    books = db.get(ListSection, _section(client, world, "Books"))
    kitchen = db.get(ListSection, _section(client, world, "Kitchen"))

    assert section_repo.rename_section(db, kitchen, "Books") is False

    assert kitchen.name == "Kitchen"
    assert section_repo.add_section(db, ListSection(list_id=world.list.id, name="Books")) is False
    assert books.name == "Books"
    assert _detail(client, db, world, world.owner)["sections"][1]["name"] == "Kitchen"
