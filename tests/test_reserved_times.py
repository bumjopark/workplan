import copy
import unittest
from server.scheduler import ValidationError, schedule, validate
from seed_fixture import board, task


class ReservedTimesTests(unittest.TestCase):
    def fixture(self):
        data = board()
        data['tasks'] = [task('one', ['a'], 5), task('next', ['a'], 2), task('other', ['b'], 5)]
        data['reservedTimes'] = [
            {'id': 'r', 'personId': 'a', 'start': '2026-09-09', 'end': '2026-09-11', 'label': '여유 시간'}
        ]
        return data

    def test_reservations_block_only_selected_person_and_restore(self):
        data = self.fixture()
        for overlap in [False, True]:
            data['allowOverlap'] = overlap
            result = schedule(validate(data))
            self.assertEqual(
                result['one']['dates'], ['2026-09-07', '2026-09-08', '2026-09-14', '2026-09-15', '2026-09-16']
            )
            self.assertEqual(
                result['other']['dates'], ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11']
            )
            restored = {**data, 'reservedTimes': []}
            self.assertEqual(schedule(restored), schedule({k: v for k, v in data.items() if k != 'reservedTimes'}))

    def test_calendar_union_including_holidays_leave_and_reservation(self):
        data = self.fixture()
        data['leaves'] = [{'id': 'l', 'personId': 'a', 'start': '2026-09-08', 'end': '2026-09-10', 'label': '연차'}]
        data['holidays'] = [{'date': '2026-09-11', 'name': '휴무'}]
        self.assertEqual(
            schedule(validate(data))['one']['dates'],
            ['2026-09-07', '2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17'],
        )

    def test_invalid_reservations_rejected_without_mutation(self):
        data = self.fixture()
        invalid = [
            None,
            {},
            [{'id': 'r', 'personId': 'missing', 'start': '2026-09-09', 'end': '2026-09-11', 'label': '여유'}],
            [{**data['reservedTimes'][0], 'start': '2026-02-30'}],
            [{**data['reservedTimes'][0], 'end': '2026-09-08'}],
            [{**data['reservedTimes'][0], 'end': '2028-09-11'}],
            [{**data['reservedTimes'][0], 'label': ''}],
            data['reservedTimes'] * 2,
            [*data['reservedTimes'], {**data['reservedTimes'][0], 'id': 'r2'}],
        ]
        for value in invalid:
            with self.subTest(value=value):
                current = {**data, 'reservedTimes': copy.deepcopy(value)}
                before = copy.deepcopy(current)
                with self.assertRaises(ValidationError):
                    validate(current)
                self.assertEqual(current, before)

    def test_adjacent_and_different_people_reservations_allowed(self):
        data = self.fixture()
        data['reservedTimes'] += [
            {'id': 'r2', 'personId': 'a', 'start': '2026-09-12', 'end': '2026-09-14', 'label': '대기'},
            {'id': 'r3', 'personId': 'b', 'start': '2026-09-09', 'end': '2026-09-11', 'label': '대기'},
        ]
        validate(data)
        self.assertNotIn('2026-09-14', schedule(data)['one']['dates'])
