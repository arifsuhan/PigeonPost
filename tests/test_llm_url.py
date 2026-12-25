import pathlib
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import app as mp


class LlmBaseUrlTest(unittest.TestCase):
    def test_cloud_base_url_requires_https_and_rejects_embedded_secrets(self):
        self.assertEqual(
            mp._llm_base_url("https://proxy.example/v1/", "https://default.test", require_https=True),
            "https://proxy.example/v1",
        )
        for value in (
            "http://proxy.example",
            "https://user:secret@proxy.example",
            "https://proxy.example?key=secret",
            "https://proxy.example/#fragment",
            "https://proxy.example:bad",
        ):
            with self.subTest(value=value), self.assertRaises(ValueError):
                mp._llm_base_url(value, "https://default.test", require_https=True)

    def test_local_provider_base_url_can_use_loopback_http(self):
        self.assertEqual(
            mp._llm_base_url("http://127.0.0.1:11434", mp.LLM_PROVIDER_DEFAULTS["ollama"]),
            "http://127.0.0.1:11434",
        )

    def test_custom_claude_base_url_is_used_with_private_target_policy(self):
        response = Mock()
        response.json.return_value = {"data": [{"id": "test-model"}]}
        with patch.object(mp, "PublicTargetSession") as session_class:
            session_class.return_value.get.return_value = response
            models = mp._llm_models({
                "provider": "claude",
                "baseUrl": "https://proxy.example",
                "apiKey": "test-key",
                "allowPrivateNetwork": True,
            })

        self.assertEqual(models, ["test-model"])
        session_class.assert_called_once_with(True)
        session_class.return_value.get.assert_called_once()
        self.assertEqual(
            session_class.return_value.get.call_args.args[0],
            "https://proxy.example/v1/models",
        )


if __name__ == "__main__":
    unittest.main()
