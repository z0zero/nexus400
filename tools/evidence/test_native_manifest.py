"""Tests of native_manifest.py with invented texts. Run: python3 tools/evidence/test_native_manifest.py"""
import json
import tempfile
import unittest
from pathlib import Path

import native_manifest as m


class ManifestTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        m.ROOT = Path(self.tmp.name)
        m.CAPTURES = m.ROOT / 'evidence' / 'native'
        m.SCENARIOS = m.ROOT / 'scenarios'
        m.SCENARIOS.mkdir()
        (m.SCENARIOS / 'SC-001-one.json').write_text('{}')
        self.capture = m.CAPTURES / '20260130T080000Z'
        self.capture.mkdir(parents=True)

    def results(self):
        return {c['file']: c['result'] for c in m.describe(self.capture)['claims']}

    def test_claims_follow_from_the_files(self):
        (self.capture / 'spike.txt').write_text('nothing')
        (self.capture / 'test.txt').write_text('TAP version 13\n ok 1 - SC-001 One\n1..1\n')
        self.assertEqual({'system.txt': 'missing', 'spike.txt': 'failed', 'build.txt': 'missing',
                          'rules.txt': 'missing', 'test.txt': 'passed'}, self.results())

    def test_incomplete_or_failed_reports_do_not_pass(self):
        for text in ('ok 1 - SC-001 One\n', '1..0\n', 'ok 1 - SC-001 One\nnot ok 2 - x\n1..2\n',
                     'ok 1 - SC-001 One\nBail out! ended\n1..1\n', 'ok 1 - SC-001 One\n1..2\n'):
            self.assertFalse(m.tap_passed(text), text)
        self.assertFalse(m.all_scenarios_passed('ok 1 - SC-002 Two\n1..1\n'))

    def test_a_changed_file_is_found(self):
        file = self.capture / 'build.txt'
        # The commit is found whatever library the build program was put into.
        file.write_text("> CALL PGM(JSNXTOOL/NXBUILD) PARM(('/x' (*CHAR 200)) ('abc123' (*CHAR 40)) ('*YES' (*CHAR 4)))\n")
        self.assertEqual(1, m.check())
        m.write(self.capture)
        self.assertEqual('abc123', json.loads((self.capture / m.MANIFEST).read_text())['commit'])
        self.assertEqual(0, m.check())
        file.write_text('changed')
        self.assertEqual(1, m.check())


if __name__ == '__main__':
    unittest.main()
