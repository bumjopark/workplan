import unittest
from server.scheduler import ValidationError, schedule, validate
from seed_fixture import board, task


class LeaveModeTests(unittest.TestCase):
    def fixture(self):
        data = board()
        data['tasks'] = [task('one', duration=10), task('two', duration=4), task('other', ['b'], duration=10)]
        data['leaves'] = [{'id': 'l', 'personId': 'a', 'start': '2026-09-09', 'end': '2026-09-11', 'label': '연차'}]
        return data

    def test_legacy_and_explicit_blocking_are_equal(self):
        data = self.fixture()
        original = schedule(validate(data))
        data['leaves'][0]['reschedule'] = True
        self.assertEqual(schedule(validate(data)), original)
        self.assertNotIn('2026-09-09', original['one']['dates'])

    def test_display_only_preserves_every_schedule_in_both_overlap_modes(self):
        for overlap in [False, True]:
            data = self.fixture()
            data['allowOverlap'] = overlap
            before = schedule({**data, 'leaves': []})
            data['leaves'][0]['reschedule'] = False
            self.assertEqual(schedule(validate(data)), before)
            data['leaves'] = []
            self.assertEqual(schedule(validate(data)), before)

    def test_only_real_absences_block_even_when_leaves_overlap(self):
        data = self.fixture()
        data['leaves'][0]['reschedule'] = False
        data['leaves'].append(
            {
                'id': 'blocking',
                'personId': 'a',
                'start': '2026-09-10',
                'end': '2026-09-10',
                'label': '조정',
                'reschedule': True,
            }
        )
        data['holidays'] = [{'date': '2026-09-11', 'name': '휴일'}]
        data['reservedTimes'] = [
            {'id': 'r', 'personId': 'a', 'start': '2026-09-14', 'end': '2026-09-14', 'label': '비움'}
        ]
        result = schedule(validate(data))
        self.assertIn('2026-09-09', result['one']['dates'])
        for date in ['2026-09-10', '2026-09-11', '2026-09-14']:
            self.assertNotIn(date, result['one']['dates'])

    def test_repeated_toggle_returns_to_original_without_changing_duration(self):
        data = self.fixture()
        baseline = schedule({**data, 'leaves': []})
        for _ in range(25):
            data['leaves'][0]['reschedule'] = True
            self.assertEqual(len(schedule(validate(data))['one']['dates']), 10)
            data['leaves'][0]['reschedule'] = False
            self.assertEqual(schedule(validate(data)), baseline)

    def test_reschedule_is_strictly_boolean(self):
        for value in [None, 'false', '', 0, 1, [], {}]:
            with self.subTest(value=value), self.assertRaises(ValidationError):
                data = self.fixture()
                data['leaves'][0]['reschedule'] = value
                validate(data)
