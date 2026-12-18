import pathlib
import sys
import tempfile
import time
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import app as mp


class FakeResponse:
    def __init__(self, status_code, payload):
        self.status_code = status_code
        self._payload = payload
        self.text = ""

    def json(self):
        return self._payload


def oauth_auth(grant="client_credentials", **extra):
    fields = [
        {"key": "grantType", "value": grant},
        {"key": "accessTokenUrl", "value": "https://auth.test/token"},
        {"key": "clientId", "value": "cid"},
        {"key": "clientSecret", "value": "sec"},
    ]
    for key, value in extra.items():
        fields.append({"key": key, "value": value})
    return {"type": "oauth2", "oauth2": fields}


class OAuthRoutesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.old_tokens_path = mp.TOKENS_PATH
        mp.TOKENS_PATH = pathlib.Path(self.tmp.name) / "tokens.json"
        self.addCleanup(lambda: setattr(mp, "TOKENS_PATH", self.old_tokens_path))
        mp.PENDING_OAUTH.clear()
        self.client = mp.app.test_client()
        self.posts = []
        self.old_post = mp.requests.post
        mp.requests.post = self.fake_post
        self.addCleanup(lambda: setattr(mp.requests, "post", self.old_post))

    def fake_post(self, url, data=None, headers=None, auth=None, timeout=None):
        payload = dict(data or {})
        self.posts.append({"url": url, "data": payload, "auth": auth})
        grant = payload.get("grant_type")
        if grant == "client_credentials":
            body = {"access_token": "cc-token", "token_type": "Bearer", "expires_in": 3600,
                    "refresh_token": "cc-refresh"}
        elif grant == "refresh_token":
            body = {"access_token": "refreshed-token", "token_type": "Bearer", "expires_in": 3600}
        elif grant == "password":
            body = {"access_token": "pw-token", "token_type": "Bearer", "expires_in": 3600}
        elif grant == "authorization_code":
            body = {"access_token": "code-token", "token_type": "Bearer", "expires_in": 3600}
        else:
            return FakeResponse(400, {"error": "unsupported_grant_type"})
        return FakeResponse(200, body)

    def ensure(self, auth, scope_id):
        return self.client.post("/api/oauth/ensure", json={"auth": auth, "scopeId": scope_id})

    def status(self, auth, scope_id):
        return self.client.post("/api/oauth/status", json={"auth": auth, "scopeId": scope_id})

    def test_client_credentials_token_and_scope_separation(self):
        auth = oauth_auth()
        res = self.ensure(auth, "env-a")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.get_json()["accessToken"], "cc-token")
        self.assertEqual(len(self.posts), 1)

        self.assertTrue(self.status(auth, "env-a").get_json()["hasToken"])
        self.assertFalse(self.status(auth, "env-b").get_json()["hasToken"])
        self.assertFalse(self.status(auth, "__global__").get_json()["hasToken"])

        # Second ensure in the same scope uses the cache (no new token request).
        res = self.ensure(auth, "env-a")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(self.posts), 1)

        # Another scope gets its own token.
        res = self.ensure(auth, "env-b")
        self.assertEqual(res.get_json()["accessToken"], "cc-token")
        self.assertEqual(len(self.posts), 2)

        # Clear one scope only.
        cleared = self.client.post("/api/oauth/clear", json={"auth": auth, "scopeId": "env-a"})
        self.assertEqual(cleared.status_code, 200)
        self.assertFalse(self.status(auth, "env-a").get_json()["hasToken"])
        self.assertTrue(self.status(auth, "env-b").get_json()["hasToken"])

        # The token file is private to the test data directory.
        self.assertTrue(mp.TOKENS_PATH.exists())

    def test_expired_token_is_refreshed_automatically(self):
        auth = oauth_auth()
        first = self.ensure(auth, "env-r").get_json()
        self.assertEqual(first["accessToken"], "cc-token")

        fingerprint = mp._oauth_fingerprint(auth)
        record = mp._get_stored_token("env-r", fingerprint)
        record["expiresAt"] = time.time() - 5
        mp._store_token("env-r", fingerprint, record)

        second = self.ensure(auth, "env-r")
        self.assertEqual(second.status_code, 200)
        body = second.get_json()
        self.assertEqual(body["accessToken"], "refreshed-token")
        self.assertTrue(body["refreshed"])
        self.assertEqual(self.posts[-1]["data"]["grant_type"], "refresh_token")
        self.assertEqual(self.posts[-1]["data"]["refresh_token"], "cc-refresh")

    def test_password_grant_fetch_and_auto_refetch(self):
        auth = oauth_auth("password", username="ada", password="pw")
        body = self.ensure(auth, "env-p").get_json()
        self.assertEqual(body["accessToken"], "pw-token")
        self.assertEqual(self.posts[-1]["data"]["username"], "ada")
        self.assertEqual(self.posts[-1]["data"]["password"], "pw")

        fingerprint = mp._oauth_fingerprint(auth)
        record = mp._get_stored_token("env-p", fingerprint)
        record["expiresAt"] = time.time() - 5
        mp._store_token("env-p", fingerprint, record)

        body = self.ensure(auth, "env-p").get_json()
        self.assertEqual(body["accessToken"], "pw-token")
        self.assertEqual(self.posts[-1]["data"]["grant_type"], "password")
        self.assertEqual(len(self.posts), 2)

    def test_authorization_code_with_pkce_callback(self):
        auth = oauth_auth("authorization_code", authUrl="https://auth.test/authorize",
                          scope="read write", usePkce="true")
        started = self.client.post("/api/oauth/authorize-url", json={"auth": auth, "scopeId": "env-c"})
        self.assertEqual(started.status_code, 200)
        info = started.get_json()
        self.assertIn("response_type=code", info["url"])
        self.assertIn("code_challenge_method=S256", info["url"])
        self.assertIn("client_id=cid", info["url"])
        self.assertIn("state=", info["url"])

        # Unknown state must fail cleanly.
        bad = self.client.get("/oauth/callback?code=abc&state=missing")
        self.assertEqual(bad.status_code, 200)
        self.assertIn("Authorization failed", bad.get_data(as_text=True))

        callback = self.client.get(f"/oauth/callback?code=code-1&state={info['state']}")
        self.assertEqual(callback.status_code, 200)
        self.assertIn("Authorization complete", callback.get_data(as_text=True))
        posted = self.posts[-1]["data"]
        self.assertEqual(posted["grant_type"], "authorization_code")
        self.assertEqual(posted["code"], "code-1")
        self.assertTrue(posted.get("code_verifier"))

        status = self.status(auth, "env-c").get_json()
        self.assertTrue(status["hasToken"])
        self.assertEqual(status["scope"], "")
        self.assertEqual(self.ensure(auth, "env-c").get_json()["accessToken"], "code-token")

        # State cannot be reused.
        replay = self.client.get(f"/oauth/callback?code=code-1&state={info['state']}")
        self.assertIn("Authorization failed", replay.get_data(as_text=True))

    def test_client_secret_can_be_sent_as_basic_auth_header(self):
        auth = oauth_auth(clientAuth="header")
        res = self.ensure(auth, "env-h")
        self.assertEqual(res.status_code, 200)
        posted = self.posts[-1]
        self.assertEqual(posted["auth"], ("cid", "sec"))
        self.assertNotIn("client_secret", posted["data"])
        self.assertNotIn("client_id", posted["data"])


if __name__ == "__main__":
    unittest.main()
