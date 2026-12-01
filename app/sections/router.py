from fastapi import APIRouter, HTTPException, status

from app.dependencies import DbSession, OwnedList
from app.schemas.list_section import ListSectionRead, ListSectionWrite
from app.sections import service as section_service
from app.services.exceptions import ConflictError, NotFoundError

router = APIRouter(prefix="/lists/{list_id}/sections", tags=["sections"])


@router.post("", response_model=ListSectionRead, status_code=status.HTTP_201_CREATED)
def create_section(request: ListSectionWrite, gift_list: OwnedList, db: DbSession):
    try:
        return section_service.create_section(db, gift_list, request.name)
    except ConflictError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e)) from e


@router.put("/{section_id}", response_model=ListSectionRead)
def rename_section(section_id: int, request: ListSectionWrite, gift_list: OwnedList, db: DbSession):
    try:
        return section_service.rename_section(db, gift_list, section_id, request.name)
    except NotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from None
    except ConflictError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e)) from e


@router.delete("/{section_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_section(section_id: int, gift_list: OwnedList, db: DbSession):
    try:
        section_service.delete_section(db, gift_list, section_id)
    except NotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from None
