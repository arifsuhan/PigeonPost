import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import app as mp


def all_requests(collection):
    out = {}
    def walk(items):
        for item in items:
            if isinstance(item.get("item"), list):
                walk(item["item"])
            elif isinstance(item.get("request"), dict):
                req = item["request"]
                out[(req.get("method"), item.get("name"))] = req
    walk(collection.get("item") or [])
    return out


def header_map(req):
    return {str(h.get("key", "")).lower(): h.get("value", "") for h in req.get("header") or []}


def auth_fields(auth):
    return {entry.get("key"): entry.get("value") for entry in auth.get("oauth2") or []}


OPENAPI_SPEC = {
    "openapi": "3.0.3",
    "info": {"title": "My API", "version": "1.0"},
    "servers": [{
        "url": "https://{region}.api.test/{version}",
        "variables": {
            "region": {"default": "eu"},
            "version": {"default": "v2"},
        },
    }],
    "components": {
        "schemas": {
            "Base": {
                "type": "object",
                "required": ["email"],
                "properties": {
                    "id": {"type": "integer"},
                    "email": {"type": "string", "format": "email"},
                },
            },
            "Address": {"type": "object", "properties": {"city": {"type": "string"}}},
            "User": {
                "allOf": [
                    {"$ref": "#/components/schemas/Base"},
                    {
                        "type": "object",
                        "properties": {
                            "role": {"type": "string", "enum": ["admin", "user"]},
                            "tags": {"type": "array", "items": {"type": "string"}},
                            "address": {"$ref": "#/components/schemas/Address"},
                        },
                    },
                ],
            },
        },
        "parameters": {
            "PageParam": {
                "name": "limit",
                "in": "query",
                "schema": {"type": "integer", "default": 10},
            },
        },
        "requestBodies": {
            "CreateUser": {
                "content": {
                    "application/json": {"schema": {"$ref": "#/components/schemas/User"}},
                },
            },
        },
        "securitySchemes": {
            "bearerAuth": {"type": "http", "scheme": "bearer"},
            "apiKeyCookie": {"type": "apiKey", "in": "cookie", "name": "session"},
            "oauth2": {
                "type": "oauth2",
                "flows": {
                    "clientCredentials": {
                        "tokenUrl": "https://auth.test/token",
                        "scopes": {"read": "Read", "write": "Write"},
                    },
                },
            },
        },
    },
    "security": [{"bearerAuth": []}],
    "paths": {
        "/users/{id}": {
            "parameters": [
                {"name": "id", "in": "path", "required": True, "example": "42"},
                {"$ref": "#/components/parameters/PageParam"},
                {"name": "search", "in": "query", "schema": {"type": "string"}},
                {"name": "q", "in": "query", "required": True, "example": "a b&c"},
                {"name": "X-Trace", "in": "header", "example": "abc"},
                {"name": "theme", "in": "cookie", "example": "dark"},
            ],
            "get": {
                "tags": ["Users"],
                "summary": "Get user",
                "responses": {"200": {"content": {"application/json": {}}}},
            },
            "delete": {
                "tags": ["Users"],
                "summary": "Delete user",
                "security": [],
                "responses": {"204": {}},
            },
        },
        "/users": {
            "post": {
                "tags": ["Users"],
                "summary": "Create user",
                "requestBody": {"$ref": "#/components/requestBodies/CreateUser"},
                "security": [{"oauth2": ["read", "write"]}],
                "responses": {"201": {"content": {"application/json": {}}}},
            },
        },
        "/login": {
            "post": {
                "tags": ["Auth"],
                "summary": "Login",
                "requestBody": {
                    "content": {
                        "application/x-www-form-urlencoded": {
                            "schema": {
                                "type": "object",
                                "required": ["username", "password"],
                                "properties": {
                                    "username": {"type": "string", "default": "ada"},
                                    "password": {"type": "string"},
                                },
                            },
                        },
                    },
                },
            },
        },
        "/upload": {
            "post": {
                "tags": ["Files"],
                "summary": "Upload",
                "requestBody": {
                    "content": {
                        "multipart/form-data": {
                            "schema": {
                                "type": "object",
                                "properties": {
                                    "name": {"type": "string"},
                                    "avatar": {"type": "string", "format": "binary"},
                                },
                            },
                            "encoding": {"avatar": {"contentType": "image/png"}},
                        },
                    },
                },
            },
        },
        "/blob": {
            "put": {
                "tags": ["Files"],
                "summary": "Put blob",
                "requestBody": {
                    "content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}},
                },
            },
        },
        "/cookie": {
            "get": {
                "tags": ["Auth"],
                "summary": "Cookie auth",
                "security": [{"apiKeyCookie": []}],
            },
        },
        "/xml": {
            "get": {
                "tags": ["Plain"],
                "summary": "Get XML",
                "responses": {"200": {"content": {"application/xml": {}}}},
            },
        },
    },
}

SWAGGER_SPEC = {
    "swagger": "2.0",
    "info": {"title": "Legacy API"},
    "host": "api.legacy.test",
    "basePath": "/v1",
    "schemes": ["http"],
    "produces": ["application/xml", "application/json"],
    "securityDefinitions": {
        "basicAuth": {"type": "basic"},
        "oauth": {
            "type": "oauth2",
            "flow": "accessCode",
            "authorizationUrl": "https://auth.legacy.test/authorize",
            "tokenUrl": "https://auth.legacy.test/token",
            "scopes": {"read": "Read", "write": "Write"},
        },
    },
    "security": [{"oauth": ["read"]}],
    "paths": {
        "/pets": {
            "get": {
                "summary": "List pets",
                "security": [],
                "parameters": [
                    {"name": "limit", "in": "query", "type": "integer", "default": 5},
                    {"name": "optional", "in": "query", "type": "string"},
                ],
            },
            "post": {
                "summary": "Add pet",
                "consumes": ["multipart/form-data"],
                "security": [{"basicAuth": []}],
                "parameters": [
                    {"name": "name", "in": "formData", "type": "string", "default": "Rex"},
                    {"name": "photo", "in": "formData", "type": "file"},
                ],
            },
        },
    },
}


class OpenApiImportTest(unittest.TestCase):
    def setUp(self):
        self.client = mp.app.test_client()

    def test_openapi3_servers_refs_bodies_params_and_security(self):
        collection = mp._openapi_to_collection(OPENAPI_SPEC, "spec.yaml")
        self.assertEqual(collection["info"]["name"], "My API 1.0")
        variables = {v["key"]: v["value"] for v in collection["variable"]}
        self.assertEqual(variables["baseUrl"], "https://eu.api.test/v2")
        self.assertEqual(variables["region"], "eu")
        self.assertEqual(variables["version"], "v2")
        self.assertEqual(variables["id"], "42")
        self.assertEqual(collection["auth"]["type"], "bearer")

        requests = all_requests(collection)
        get_user = requests[("GET", "Get user")]
        self.assertEqual(
            get_user["url"]["raw"],
            "{{baseUrl}}/users/{id}?limit=10&q=a%20b%26c",
        )
        query = {q["key"]: q for q in get_user["url"]["query"]}
        self.assertEqual(query["limit"]["value"], "10")
        self.assertTrue(query["limit"]["disabled"] is False)
        self.assertEqual(query["search"]["value"], "")
        self.assertTrue(query["search"]["disabled"])
        self.assertEqual(query["q"]["value"], "a b&c")
        headers = header_map(get_user)
        self.assertEqual(headers["x-trace"], "abc")
        self.assertEqual(headers["cookie"], "theme=dark")
        self.assertEqual(headers["accept"], "application/json")
        self.assertNotIn("content-type", headers)
        self.assertEqual(get_user["url"]["variable"], [{"key": "id", "value": "42"}])

        self.assertEqual(requests[("DELETE", "Delete user")]["auth"], {"type": "none"})

        create = requests[("POST", "Create user")]
        self.assertEqual(create["body"]["mode"], "raw")
        self.assertEqual(create["body"]["options"]["raw"]["language"], "json")
        import json
        payload = json.loads(create["body"]["raw"])
        self.assertEqual(payload, {
            "id": 0,
            "email": "user@example.com",
            "role": "admin",
            "tags": ["string"],
            "address": {"city": "string"},
        })
        self.assertEqual(header_map(create)["content-type"], "application/json")
        oauth = auth_fields(create["auth"])
        self.assertEqual(create["auth"]["type"], "oauth2")
        self.assertEqual(oauth["grantType"], "client_credentials")
        self.assertEqual(oauth["accessTokenUrl"], "https://auth.test/token")
        self.assertEqual(oauth["scope"], "read write")

        login = requests[("POST", "Login")]
        self.assertEqual(login["body"]["mode"], "urlencoded")
        rows = {row["key"]: row for row in login["body"]["urlencoded"]}
        self.assertEqual(rows["username"]["value"], "ada")
        self.assertEqual(rows["password"]["value"], "")
        self.assertFalse(rows["password"]["disabled"])
        self.assertEqual(header_map(login)["content-type"], "application/x-www-form-urlencoded")

        upload = requests[("POST", "Upload")]
        self.assertEqual(upload["body"]["mode"], "formdata")
        fields = {f["key"]: f for f in upload["body"]["formdata"]}
        self.assertEqual(fields["name"], {"key": "name", "type": "text", "value": ""})
        self.assertEqual(fields["avatar"], {
            "key": "avatar", "type": "file", "src": "", "fileName": "avatar", "contentType": "image/png",
        })
        self.assertNotIn("content-type", header_map(upload))

        blob = requests[("PUT", "Put blob")]
        self.assertEqual(blob["body"]["mode"], "file")
        self.assertEqual(blob["body"]["file"]["contentType"], "application/octet-stream")
        self.assertEqual(header_map(blob)["content-type"], "application/octet-stream")

        cookie_auth = requests[("GET", "Cookie auth")]
        fields = {f["key"]: f["value"] for f in cookie_auth["auth"]["apikey"]}
        self.assertEqual(fields["key"], "Cookie")
        self.assertEqual(fields["value"], "session={{apiKey}}")

        xml_req = requests[("GET", "Get XML")]
        self.assertEqual(header_map(xml_req)["accept"], "application/xml")

    def test_swagger2_hosts_auth_formdata_and_params(self):
        collection = mp._openapi_to_collection(SWAGGER_SPEC, "legacy.json")
        variables = {v["key"]: v["value"] for v in collection["variable"]}
        self.assertEqual(variables["baseUrl"], "http://api.legacy.test/v1")
        oauth = auth_fields(collection["auth"])
        self.assertEqual(collection["auth"]["type"], "oauth2")
        self.assertEqual(oauth["grantType"], "authorization_code")
        self.assertEqual(oauth["authUrl"], "https://auth.legacy.test/authorize")
        self.assertEqual(oauth["accessTokenUrl"], "https://auth.legacy.test/token")
        self.assertEqual(oauth["scope"], "read")

        requests = all_requests(collection)
        listing = requests[("GET", "List pets")]
        self.assertEqual(listing["url"]["raw"], "{{baseUrl}}/pets?limit=5")
        self.assertEqual(listing["auth"], {"type": "none"})
        self.assertEqual(header_map(listing)["accept"], "application/xml")

        add = requests[("POST", "Add pet")]
        self.assertEqual(add["auth"]["type"], "basic")
        self.assertEqual(add["body"]["mode"], "formdata")
        fields = {f["key"]: f for f in add["body"]["formdata"]}
        self.assertEqual(fields["name"]["value"], "Rex")
        self.assertEqual(fields["photo"]["type"], "file")

    def test_relative_server_url_and_import_route(self):
        spec = {
            "openapi": "3.0.0",
            "info": {"title": "Relative API"},
            "servers": [{"url": "/api/v1"}],
            "paths": {"/health": {"get": {"summary": "Health"}}},
        }
        collection = mp._openapi_to_collection(spec)
        variables = {v["key"]: v["value"] for v in collection["variable"]}
        self.assertEqual(variables["baseUrl"], "http://localhost/api/v1")
        req = all_requests(collection)[("GET", "Health")]
        self.assertEqual(req["url"]["raw"], "{{baseUrl}}/health")

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        old_path = mp.COLLECTIONS_PATH
        mp.COLLECTIONS_PATH = pathlib.Path(tmp.name) / "collections.json"
        self.addCleanup(lambda: setattr(mp, "COLLECTIONS_PATH", old_path))
        response = self.client.post("/api/import", json={"collection": OPENAPI_SPEC, "name": "spec.yaml"})
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertEqual(data["name"], "My API 1.0")
        self.assertGreaterEqual(data["requestCount"], 8)
        saved = mp.load_collections()
        self.assertEqual(len(saved), 1)
        names = all_requests(saved[0]["collection"])
        self.assertIn(("POST", "Create user"), names)


if __name__ == "__main__":
    unittest.main()
