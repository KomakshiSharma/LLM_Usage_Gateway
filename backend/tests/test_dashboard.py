import unittest
import uuid
from fastapi.testclient import TestClient

from app.core.security import get_redis_client
from app.database.session import SessionLocal, init_db
from app.main import app
from app.models.tenant import Tenant
from app.models.usage import UsageRecord
from app.models.user import User


class DashboardEndpointsTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        init_db()
        cls.client = TestClient(app)

    def setUp(self) -> None:
        self.created_user_ids: list[str] = []
        self.created_tenant_ids: list[str] = []

    def tearDown(self) -> None:
        db = SessionLocal()
        try:
            if self.created_user_ids:
                db.query(User).filter(User.id.in_(self.created_user_ids)).delete(
                    synchronize_session=False
                )
            if self.created_tenant_ids:
                db.query(Tenant).filter(Tenant.id.in_(self.created_tenant_ids)).delete(
                    synchronize_session=False
                )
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

    def _register_user(self, tenant_name: str) -> tuple[str, str]:
        email = f"dash-{uuid.uuid4().hex[:10]}@example.com"
        res = self.client.post(
            "/api/v1/auth/register",
            json={
                "email": email,
                "password": "DashboardUser123",
                "tenant_name": tenant_name,
            },
        )
        self.assertEqual(res.status_code, 201, res.text)
        data = res.json()["data"]
        self.created_user_ids.append(data["user"]["id"])
        self.created_tenant_ids.append(data["user"]["tenant_id"])
        return data["access_token"], data["user"]["tenant_id"]

    def test_dashboard_requires_auth(self) -> None:
        res = self.client.get("/api/v1/analytics/overview")
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()["error"]["code"], "UNAUTHORIZED")

    def test_dashboard_overview_quotas_billing_usage_and_api_keys(self) -> None:
        token, tenant_id = self._register_user("Primary Tenant")
        other_token, _ = self._register_user("Other Tenant")
        headers = {"Authorization": f"Bearer {token}"}
        other_headers = {"Authorization": f"Bearer {other_token}"}

        # Insert one usage record for this tenant
        db = SessionLocal()
        try:
            record = UsageRecord(
                tenant_id=tenant_id,
                provider="openai",
                model="gpt-4o",
                input_tokens=500,
                output_tokens=200,
                total_tokens=700,
                cost=0.006,
                currency="USD",
                status="success",
            )
            db.add(record)
            db.commit()
            db.refresh(record)
            usage_id = record.id
        finally:
            db.close()

        overview = self.client.get("/api/v1/analytics/overview", headers=headers)
        self.assertEqual(overview.status_code, 200)
        ov_data = overview.json()["data"]
        self.assertEqual(ov_data["total_requests"], 1)
        self.assertEqual(ov_data["total_tokens"], 700)
        self.assertAlmostEqual(ov_data["total_cost"], 0.006, places=4)
        self.assertAlmostEqual(ov_data["remaining_quota"], 99.994, places=3)

        usage_list = self.client.get("/api/v1/usage", headers=headers)
        self.assertEqual(usage_list.status_code, 200)
        self.assertEqual(len(usage_list.json()["data"]), 1)
        self.assertEqual(usage_list.json()["data"][0]["id"], usage_id)

        # Tenant isolation: another tenant cannot read this usage record
        forbidden_usage = self.client.get(
            f"/api/v1/usage/{usage_id}", headers=other_headers
        )
        self.assertEqual(forbidden_usage.status_code, 404)

        quotas = self.client.get("/api/v1/quotas", headers=headers)
        self.assertEqual(quotas.status_code, 200)
        self.assertEqual(quotas.json()["data"]["rate_limit_rpm"], 60)

        billing = self.client.get("/api/v1/billing", headers=headers)
        self.assertEqual(billing.status_code, 200)
        self.assertEqual(billing.json()["data"]["tenant_id"], tenant_id)

        invoices = self.client.get("/api/v1/billing/invoices", headers=headers)
        self.assertEqual(invoices.status_code, 200)
        self.assertEqual(len(invoices.json()["data"]), 1)

        # Create API key
        created = self.client.post(
            "/api/v1/api-keys",
            headers=headers,
            json={"name": "Production Key"},
        )
        self.assertEqual(created.status_code, 201, created.text)
        created_data = created.json()["data"]
        self.assertTrue(created_data["api_key"].startswith("lgw_live_"))
        key_id = created_data["id"]

        # List API keys (secret is never returned)
        listed = self.client.get("/api/v1/api-keys", headers=headers)
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(len(listed.json()["data"]), 1)
        self.assertNotIn("api_key", listed.json()["data"][0])

        # Revoke API key
        revoked = self.client.delete(f"/api/v1/api-keys/{key_id}", headers=headers)
        self.assertEqual(revoked.status_code, 200)
        self.assertFalse(revoked.json()["data"]["is_active"])


if __name__ == "__main__":
    unittest.main()
