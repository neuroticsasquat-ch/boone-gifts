import sentry_sdk
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sentry_sdk.integrations.fastapi import FastApiIntegration
from sentry_sdk.integrations.sqlalchemy import SqlalchemyIntegration
from slowapi.errors import RateLimitExceeded
from sqlalchemy import text

from app.account import router as account
from app.auth import router as auth
from app.claims import router as claims
from app.config import settings
from app.connections import router as connections
from app.database import engine
from app.debug import router as debug
from app.families import router as families
from app.family_invites import router as family_invites
from app.folders import router as folders_
from app.gifts import router as gifts
from app.invites import router as invites
from app.list_occasions import router as list_occasions
from app.lists import router as lists
from app.meta import router as meta
from app.occasions import router as occasions
from app.rate_limit import limiter, rate_limit_exceeded_handler
from app.sections import router as sections
from app.shares import router as shares
from app.users import router as users


def create_app() -> FastAPI:
    if settings.sentry_dsn:
        sentry_sdk.init(
            dsn=settings.sentry_dsn,
            environment=settings.environment,
            release=settings.release,
            # sentry-sdk 3 replaced send_default_pii=False with this, and defaults it to collecting
            # user identity, cookies and unscrubbed request bodies (login passwords included).
            data_collection={
                "user_info": False,
                "cookies": {"mode": "off"},
                "http_bodies": [],
            },
            traces_sample_rate=0.1,
            integrations=[
                FastApiIntegration(),
                SqlalchemyIntegration(),
            ],
        )

    application = FastAPI(title="Boone Gifts API")

    application.state.limiter = limiter
    # Starlette types the handler as taking any Exception; slowapi's takes its own subclass.
    application.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)  # pyright: ignore[reportArgumentType]

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.include_router(auth.router)
    application.include_router(account.router)
    application.include_router(users.router)
    application.include_router(invites.router)
    application.include_router(lists.router)
    application.include_router(gifts.router)
    application.include_router(sections.router)
    application.include_router(claims.router)
    application.include_router(shares.router)
    application.include_router(list_occasions.router)
    application.include_router(connections.router)
    application.include_router(folders_.router)
    application.include_router(meta.router)
    application.include_router(family_invites.router)
    application.include_router(families.router)
    application.include_router(occasions.router)
    application.include_router(debug.router)

    @application.get("/health")
    def health():
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return {"status": "healthy"}
        except Exception:
            return {"status": "unhealthy"}, 503

    return application


app = create_app()
