import pathlib
import socket
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import app as mp


def resolved_address(address):
    family = socket.AF_INET6 if ":" in address else socket.AF_INET
    port = 443 if family == socket.AF_INET6 else 80
    return [(family, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", (address, port))]


class ExecuteTargetSecurityTest(unittest.TestCase):
    def test_public_dns_target_is_allowed(self):
        with patch.object(mp.socket, "getaddrinfo", return_value=resolved_address("93.184.216.34")):
            mp._validate_public_request_target("https://example.test/api")

    def test_private_and_mixed_dns_targets_are_rejected(self):
        cases = [
            resolved_address("127.0.0.1"),
            resolved_address("93.184.216.34") + resolved_address("10.0.0.8"),
        ]
        for addresses in cases:
            with self.subTest(addresses=addresses):
                with patch.object(mp.socket, "getaddrinfo", return_value=addresses):
                    with self.assertRaisesRegex(mp.UnsafeRequestTarget, "private or reserved"):
                        mp._validate_public_request_target("https://example.test/api")

    def test_private_redirect_target_is_checked_before_connecting(self):
        session = mp.PublicTargetSession()
        prepared = session.prepare_request(mp.requests.Request("GET", "http://127.0.0.1/"))
        with patch.object(mp.socket, "getaddrinfo", return_value=resolved_address("127.0.0.1")):
            with patch.object(mp.requests.Session, "send") as send:
                with self.assertRaises(mp.UnsafeRequestTarget):
                    session.send(prepared)
        send.assert_not_called()


if __name__ == "__main__":
    unittest.main()
