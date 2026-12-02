import copy
import unittest

from server.scheduler import ValidationError, schedule, validate
from seed_fixture import board, task


def fixture():
    data = board()
    data['people'].append({'id': 'c', 'name': 'C', 'color': '#abcdef'})
    shared = task('shared', ['a', 'b', 'c'], 3)
    shared['allocations'] = [
        {'id': 'alloc-a', 'assigneeIds': ['a'], 'duration': 3, 'earliestStart': '2026-09-07'},
        {'id': 'alloc-b', 'assigneeIds': ['b'], 'duration': 3, 'earliestStart': '2026-09-07'},
        {'id': 'alloc-c', 'assigneeIds': ['c'], 'duration': 1, 'earliestStart': '2026-09-14'},
    ]
    data['tasks'] = [shared, task('next-a'), task('next-c', ['c'], 2)]
    return data


class IndependentTests(unittest.TestCase):
    def test_individual_ranges_and_following_work(self):
        result = schedule(validate(fixture()))
        self.assertEqual(
            result['shared']['personDates'],
            {
                'a': ['2026-09-07', '2026-09-08', '2026-09-09'],
                'b': ['2026-09-07', '2026-09-08', '2026-09-09'],
                'c': ['2026-09-14'],
            },
        )
        self.assertEqual(result['next-a']['start'], '2026-09-10')
        self.assertEqual(result['next-c']['start'], '2026-09-15')
        self.assertEqual(result['shared']['end'], '2026-09-14')

    def test_leave_and_duration_apply_to_one_person(self):
        data = fixture()
        data['leaves'] = [{'id': 'l', 'personId': 'a', 'start': '2026-09-08', 'end': '2026-09-08', 'label': '휴가'}]
        data['tasks'][0]['allocations'][2]['duration'] = 2
        result = schedule(validate(data))
        self.assertEqual(result['shared']['personDates']['a'], ['2026-09-07', '2026-09-09', '2026-09-10'])
        self.assertEqual(result['shared']['personDates']['b'], ['2026-09-07', '2026-09-08', '2026-09-09'])
        self.assertEqual(result['shared']['personDates']['c'], ['2026-09-14', '2026-09-15'])

    def test_split_plan_reserves_only_owner_and_survives_holiday(self):
        data = fixture()
        data['plan'] = [
            {'taskId': 'alloc-a', 'days': 3},
            {'taskId': 'alloc-b', 'days': 3},
            {'taskId': 'next-c', 'days': 1, 'notBefore': '2026-09-09'},
            {'taskId': 'alloc-c', 'days': 1, 'notBefore': '2026-09-14'},
            {'taskId': 'next-c', 'days': 1},
            {'taskId': 'next-a', 'days': 2},
        ]
        data['holidays'] = [{'date': '2026-09-15', 'name': '휴무'}]
        result = schedule(validate(data))
        self.assertEqual(result['next-c']['dates'], ['2026-09-09', '2026-09-16'])
        self.assertEqual(result['shared']['personDates']['a'], ['2026-09-07', '2026-09-08', '2026-09-09'])

    def test_overlap_allows_parallel_work_without_merging_people(self):
        data = fixture()
        data['allowOverlap'] = True
        data['tasks'][2]['earliestStart'] = '2026-09-14'
        result = schedule(validate(data))
        self.assertEqual(result['shared']['personDates']['c'], ['2026-09-14'])
        self.assertEqual(result['next-c']['start'], '2026-09-14')

    def test_invalid_allocation_values_are_rejected(self):
        valid = fixture()['tasks'][0]['allocations']
        invalid = [
            None,
            {},
            [],
            [None],
            [{**valid[0], 'assigneeIds': ['a', 'b']}, valid[2]],
            valid[:2],
            valid + [valid[0]],
            [{**valid[0], 'id': 'shared'}, *valid[1:]],
            [{**valid[0], 'assigneeIds': ['a', 'b']}, *valid[1:]],
            [{**valid[0], 'assigneeIds': ['unknown']}, *valid[1:]],
            [{**valid[0], 'assigneeIds': [None]}, *valid[1:]],
            [{**valid[0], 'duration': True}, *valid[1:]],
            [{**valid[0], 'duration': 0}, *valid[1:]],
            [{**valid[0], 'duration': 261}, *valid[1:]],
            [{**valid[0], 'earliestStart': '2026-02-30'}, *valid[1:]],
        ]
        for value in invalid:
            with self.subTest(value=value):
                data = fixture()
                data['tasks'][0]['allocations'] = value
                with self.assertRaises(ValidationError):
                    validate(data)

    def test_stale_root_plan_and_inconsistent_duration_are_rejected(self):
        for change in ['root-plan', 'duration', 'participation', 'duplicate-id']:
            with self.subTest(change=change):
                data = fixture()
                if change == 'root-plan':
                    data['plan'] = [{'taskId': 'shared', 'days': 3}]
                elif change == 'duration':
                    data['tasks'][0]['duration'] = 2
                elif change == 'participation':
                    data['tasks'][0]['participation'] = [{'personId': 'a', 'startDay': 1, 'days': 3}]
                else:
                    data['tasks'][1]['allocations'] = [copy.deepcopy(data['tasks'][0]['allocations'][0])]
                    data['tasks'][1]['duration'] = 3
                with self.assertRaises(ValidationError):
                    validate(data)
