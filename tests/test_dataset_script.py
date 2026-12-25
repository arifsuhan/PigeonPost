import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import app as mp


class DatasetScriptTests(unittest.TestCase):
    def test_interprets_template_rows_and_generates_xeger_values(self):
        script = """
n = 2
rows = []
for i in range(n):
    rows.append({
        "name": "Ada",
        "code": xeger("[A-Z]{3}"),
    })
"""

        fields, rows = mp._dataset_script_rows(script, ["name"])

        self.assertEqual(fields, ["name", "code"])
        self.assertEqual(len(rows), 2)
        self.assertEqual([row["name"] for row in rows], ["Ada", "Ada"])
        for row in rows:
            self.assertRegex(row["code"], r"^[A-Z]{3}$")

    def test_accepts_literal_rows_and_result_alias(self):
        fields, rows = mp._dataset_script_rows(
            'result = [{"name": "Ada"}]\n',
            ["name"],
        )

        self.assertEqual(fields, ["name"])
        self.assertEqual(rows, [{"name": "Ada"}])

    def test_rejects_executable_python_and_unsupported_expressions(self):
        scripts = [
            'import os\nn = 1\nrows = []\n',
            'n = 1\nrows = []\nfor i in range(n):\n    __import__("os").system("true")\n',
            'n = 1\nrows = []\nfor i in range(n):\n    rows.append({"value": ().__class__})\n',
            'n = 1\nrows = []\nwhile True:\n    pass\n',
        ]

        for script in scripts:
            with self.subTest(script=script), self.assertRaises(ValueError):
                mp._dataset_script_rows(script, ["value"])

    def test_rejects_row_count_above_limit(self):
        with self.assertRaisesRegex(ValueError, "n must be from 1 to"):
            mp._dataset_script_rows("n = 501\nrows = []\n", ["value"])

    def test_rejects_oversized_script(self):
        with self.assertRaisesRegex(ValueError, "Script is too long"):
            mp._dataset_script_rows("#" * 65537, ["value"])


if __name__ == "__main__":
    unittest.main()
