
# LLM Usage Gateway — API Documentation

## 1. API Overview

The LLM Usage Gateway acts as a proxy between customer applications
and LLM providers.

It manages:
- Tenant authentication
- LLM request forwarding
- Token usage tracking
- Cost calculation
- Rate limiting
- Quota enforcement
- Response caching
- Billing and analytics

### Base URLs

Backend API:
http://localhost:8000

Dashboard API prefix:
/api/v1

LLM Gateway endpoint prefix:
/v1

---

## 2. API Endpoints

We use `/api/v1` as the base prefix for dashboard and management APIs.

| Module | Method | Endpoint | Purpose |
|---|---|---|---|
| Authentication | POST | /api/v1/auth/register | Register user |
| Authentication | POST | /api/v1/auth/login | Login |
| Dashboard | GET | /api/v1/analytics/overview | Dashboard summary |
| Usage | GET | /api/v1/usage | Retrieve usage history |
| Usage | GET | /api/v1/usage/{id} | Retrieve a usage record |
| Tenants | GET | /api/v1/tenants | List tenants |
| Tenants | POST | /api/v1/tenants | Create tenant |
| Quotas | GET | /api/v1/quotas | Retrieve quota details |
| Billing | GET | /api/v1/billing | Retrieve billing summary |
| Billing | GET | /api/v1/billing/invoices | List invoices |
| API Keys | GET | /api/v1/api-keys | List API keys |
| API Keys | POST | /api/v1/api-keys | Generate API key |
| API Keys | DELETE | /api/v1/api-keys/{id} | Revoke API key |
| LLM Proxy | POST | /v1/chat/completions | Send LLM request |

### Important

The `/v1/chat/completions` endpoint is the actual gateway
endpoint used by customer applications.

It is separate from the dashboard management APIs.

---

## 3. Common Request and Response Formats

JSON is the standard data format used for communication
between the frontend and backend.

### 3.1 Login Request

**Endpoint:** POST /api/v1/auth/login

Request:

```json
{
  "email": "user@example.com",
  "password": "your-password"
}
```

### 3.2 Login Response

```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "access_token": "example-token",
    "token_type": "bearer",
    "user": {
      "id": "user_001",
      "email": "user@example.com",
      "tenant_id": "tenant_001"
    }
  }
}
```

### 3.3 Dashboard Response

**Endpoint:** GET /api/v1/analytics/overview

```json
{
  "success": true,
  "data": {
    "total_requests": 1250,
    "total_input_tokens": 500000,
    "total_output_tokens": 350000,
    "total_tokens": 850000,
    "total_cost": 42.50,
    "remaining_quota": 57.50,
    "currency": "USD"
  }
}
```

### 3.4 Usage Record

```json
{
  "id": "usage_001",
  "tenant_id": "tenant_001",
  "provider": "openai",
  "model": "gpt-4o",
  "input_tokens": 500,
  "output_tokens": 200,
  "total_tokens": 700,
  "cost": 0.006,
  "currency": "USD",
  "status": "success",
  "created_at": "2026-12-04T10:30:00Z"
}
```

These are example contract payloads, not live data.

---

## 4. Standard Error Response

Every backend error should follow a consistent format.

### Error Response Format

```json
{
  "success": false,
  "error": {
    "code": "QUOTA_EXCEEDED",
    "message": "Your monthly usage quota has been exceeded."
  }
}
```

### Error Codes

| Error Code | Meaning |
|---|---|
| UNAUTHORIZED | Invalid or missing authentication |
| INVALID_API_KEY | Invalid gateway key |
| RATE_LIMIT_EXCEEDED | Too many requests |
| QUOTA_EXCEEDED | Usage limit reached |
| PROVIDER_ERROR | LLM provider failure |
| VALIDATION_ERROR | Invalid request data |

---

## 5. Common Data Conventions

The following conventions must be followed throughout the project.

1. JSON is the standard data format.
2. Timestamps use ISO 8601 UTC.
3. Monetary amounts are represented as decimal numbers with an explicit currency.
4. Token counts are integers.
5. IDs are strings.
6. Dashboard APIs use user authentication.
7. The LLM gateway uses tenant API-key authentication.

---

## 6. Authentication Rules

### Dashboard APIs

Dashboard APIs use user authentication.

These APIs include:
- Authentication
- Dashboard analytics
- Usage history
- Tenant management
- Quota information
- Billing
- API key management

### LLM Gateway

The LLM gateway uses tenant API-key authentication.

Customer applications send requests through the gateway
using their assigned API keys.

### Security Rule

The frontend should never receive:
- Provider secret keys
- Stripe secret keys
- Database credentials
- Other backend credentials

Sensitive credentials must remain on the backend.

---

## 7. CORS Configuration

The frontend runs on:

http://localhost:3000

The backend runs on:

http://localhost:8000

CORS allows the frontend to communicate with the backend.

The local development configuration allows:
- Origin: http://localhost:3000
- Credentials: Enabled
- Methods: All
- Headers: All

Production origins should be explicitly configured.

---

## 8. API Development Rules

1. Frontend and backend must follow the same API contracts.
2. Endpoint names must remain consistent.
3. Request and response structures must follow the documented formats.
4. Errors must follow the standardized error response format.
5. All dashboard data must be tenant-specific.
6. Provider and Stripe secret keys must remain on the backend.
