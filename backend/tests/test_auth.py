import unittest
import uuid
from fastapi.testclient import TestClient

from app.core.security import decode_access_token, get_redis_client
from app.database.session import SessionLocal, init_db
from app.main import app
from app.models.tenant import Tenant
from app.models.user import User


class AuthEndpointsTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        init_db()
        cls.client = TestClient(app)

    def setUp(self) -> None:
        self.email = f"auth-test-{uuid.uuid4().hex[:10]}@example.com"
        self.password = "SecurePass123"
        self.created_user_id: str | None = None
        self.created_tenant_id: str | None = None

    def tearDown(self) -> None:
        db = SessionLocal()
        try:
            if self.created_user_id:
                db.query(User).filter(User.id == self.created_user_id).delete()
            if self.created_tenant_id:
                db.query(Tenant).filter(Tenant.id == self.created_tenant_id).delete()
            db.commit()
        finally:
            db.close()

        try:
            r = get_redis_client()
            for pattern in ("auth:rl:*", "auth:revoked:*"):
                keys = r.keys(pattern)
                if keys:
                    r.delete(*keys)
        except Exception:
            pass

    def test_register_login_me_and_logout_revocation(self) -> None:
        # 1. Register
        reg = self.client.post(
            "/api/v1/auth/register",
            json={
                "email": self.email,
                "password": self.password,
                "tenant_name": "Acme AI",
            },
        )
        self.assertEqual(reg.status_code, 201, reg.text)
        reg_json = reg.json()
        self.assertTrue(reg_json["success"])
        self.assertEqual(reg_json["data"]["token_type"], "bearer")
        user_data = reg_json["data"]["user"]
        self.created_user_id = user_data["id"]
        self.created_tenant_id = user_data["tenant_id"]
        self.assertEqual(user_data["email"], self.email)

        # 2. Duplicate registration rejected
        dup = self.client.post(
            "/api/v1/auth/register",
            json={"email": self.email.upper(), "password": self.password},
        )
        self.assertEqual(dup.status_code, 409)
        self.assertFalse(dup.json()["success"])

        # 3. Wrong password returns generic UNAUTHORIZED
        bad_login = self.client.post(
            "/api/v1/auth/login",
            json={"email": self.email, "password": "WrongPassword99"},
        )
        self.assertEqual(bad_login.status_code, 401)
        self.assertEqual(bad_login.json()["error"]["code"], "UNAUTHORIZED")

        # 4. Valid login returns JWT
        login = self.client.post(
            "/api/v1/auth/login",
            json={"email": self.email, "password": self.password},
        )
        self.assertEqual(login.status_code, 200, login.text)
        token = login.json()["data"]["access_token"]
        self.assertTrue(token)

        # 4b. remember_me issues a 7-day JWT
        remember_login = self.client.post(
            "/api/v1/auth/login",
            json={
                "email": self.email,
                "password": self.password,
                "remember_me": True,
            },
        )
        self.assertEqual(remember_login.status_code, 200, remember_login.text)
        remember_claims = decode_access_token(
            remember_login.json()["data"]["access_token"]
        )
        self.assertGreaterEqual(
            remember_claims["exp"] - remember_claims["iat"],
            60 * 60 * 24 * 6,
        )

        # 5. /me works with Bearer token
        me = self.client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.json()["data"]["id"], self.created_user_id)

        # 6. /logout revokes the token in Redis
        logout = self.client.post(
            "/api/v1/auth/logout",
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(logout.status_code, 200)

        # 7. Revoked token is rejected on /me
        after_logout = self.client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(after_logout.status_code, 401)
        self.assertEqual(after_logout.json()["error"]["code"], "UNAUTHORIZED")

    def test_login_rate_limit_blocks_after_five_failures(self) -> None:
        for _ in range(5):
            res = self.client.post(
                "/api/v1/auth/login",
                json={"email": self.email, "password": "WrongPassword1"},
            )
            self.assertEqual(res.status_code, 401)

        blocked = self.client.post(
            "/api/v1/auth/login",
            json={"email": self.email, "password": "WrongPassword1"},
        )
        self.assertEqual(blocked.status_code, 429)
        self.assertEqual(blocked.json()["error"]["code"], "RATE_LIMIT_EXCEEDED")
        self.assertIn("Retry-After", blocked.headers)


if __name__ == "__main__":
    unittest.main()
