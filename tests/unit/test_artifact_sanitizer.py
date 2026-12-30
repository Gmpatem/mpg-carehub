import base64
import importlib.util
import io
import json
from pathlib import Path
import unittest
import zipfile

spec = importlib.util.spec_from_file_location(
    "sanitizer", Path(__file__).parents[2] / "scripts/sanitize-test-artifacts.py"
)
sanitizer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sanitizer)


class ArtifactRedaction(unittest.TestCase):
    def setUp(self):
        sanitizer.SECRETS.clear()

    def test_authentication_and_financial_values(self):
        original = {
            "request": {"headers": [{"name": "Authorization", "value": "Bearer test-secret"}],
                        "postData": {"text": json.dumps({"password": "Private-Value", "amount": 5000})}},
            "snapshot": ["INPUT", {"type": "password", "value": "1357"}],
            "receipt": "Paid 5,000; balance 2,025",
        }
        result = json.loads(sanitizer.clean_bytes(json.dumps(original).encode()))
        self.assertEqual(result["request"]["headers"][0]["value"], "[redacted]")
        self.assertEqual(json.loads(result["request"]["postData"]["text"]), {"password": "[redacted]", "amount": 5000})
        self.assertEqual(result["snapshot"][1]["value"], "[redacted]")
        self.assertEqual(result["receipt"], original["receipt"])

    def test_retry_trace_and_html_archive_still_open(self):
        trace = {"type": "before", "params": {"selector": 'internal:label="Password"i', "value": "Private-Value"}}
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as output:
            output.writestr("trace.trace", json.dumps(trace) + "\n")
            output.writestr("resources/auth.json", '{"refresh_token":"private-refresh","amount":2025}')
        html = b'<script>report="data:application/zip;base64,' + base64.b64encode(archive.getvalue()) + b'"</script>'
        cleaned = sanitizer.clean_bytes(html).decode()
        encoded = sanitizer.EMBEDDED_ZIP.search(cleaned)[1]
        with zipfile.ZipFile(io.BytesIO(base64.b64decode(encoded))) as result:
            self.assertEqual(json.loads(result.read("trace.trace"))["params"]["value"], "[redacted]")
            self.assertEqual(json.loads(result.read("resources/auth.json")), {"refresh_token": "[redacted]", "amount": 2025})

    def test_error_logs_and_one_time_passwords(self):
        sanitizer.scrub({"password": "Private-Value"})
        result = sanitizer.clean_bytes(b'fill("Private-Value")\nriver-4829-tree\n5,000 XAF\n')
        self.assertNotIn(b"Private-Value", result)
        self.assertNotIn(b"river-4829-tree", result)
        self.assertIn(b"5,000 XAF", result)


if __name__ == "__main__":
    unittest.main()
