import copy
import unittest
from datetime import date

from server.scheduler import ValidationError, schedule, validate
from seed_fixture import board, task


class ScheduleTests(unittest.TestCase):
    def test_weekends_excluded(self):
        data = board()
        data["tasks"] = [task("one", duration=3, start="2026-09-11")]
        self.assertEqual(schedule(data)["one"]["dates"], ["2026-09-11", "2026-09-14", "2026-09-15"])

    def test_people_run_independently_across_categories(self):
        data = board()
        data["categories"].append({"id": "d", "name": "Another"})
        data["tasks"] = [task("a1", duration=5), task("b1", ["b"]), {**task("a2"), "categoryId": "d"}]
        result = schedule(validate(data))
        self.assertEqual(result["b1"]["start"], "2026-09-07")
        self.assertEqual(result["a2"]["start"], "2026-09-14")

    def test_insertion_duration_update_and_deletion_propagate(self):
        data = board()
        data["tasks"] = [task("first"), task("later")]
        self.assertEqual(schedule(data)["later"]["start"], "2026-09-09")
        data["tasks"].insert(1, task("urgent", duration=3))
        self.assertEqual(schedule(data)["later"]["start"], "2026-09-14")
        data["tasks"][1]["duration"] = 4
        self.assertEqual(schedule(data)["later"]["start"], "2026-09-15")
        del data["tasks"][1]
        self.assertEqual(schedule(data)["later"]["start"], "2026-09-09")

    def test_leave_splits_task_and_moves_only_affected_person(self):
        data = board()
        data["tasks"] = [task("a1", duration=3), task("a2"), task("b1", ["b"], duration=3)]
        data["leaves"] = [{"id": "l", "personId": "a", "start": "2026-09-08", "end": "2026-09-09", "label": "휴가"}]
        result = schedule(data)
        self.assertEqual(result["a1"]["dates"], ["2026-09-07", "2026-09-10", "2026-09-11"])
        self.assertEqual(result["a2"]["start"], "2026-09-14")
        self.assertEqual(result["b1"]["end"], "2026-09-09")
        data["leaves"] = []
        self.assertEqual(schedule(data)["a2"]["start"], "2026-09-10")

    def test_shared_task_waits_for_everyone_and_reserves_all(self):
        data = board()
        data["tasks"] = [
            task("a1", duration=3),
            task("b1", ["b"], duration=1),
            task("shared", ["a", "b"], duration=2),
            task("a2"),
            task("b2", ["b"]),
        ]
        data["leaves"] = [{"id": "l", "personId": "b", "start": "2026-09-11", "end": "2026-09-11", "label": "연차"}]
        result = schedule(validate(data))
        self.assertEqual(result["shared"]["dates"], ["2026-09-10", "2026-09-14"])
        self.assertEqual(result["a2"]["start"], "2026-09-15")
        self.assertEqual(result["b2"]["start"], "2026-09-15")

    def test_earliest_start_is_a_lower_bound(self):
        data = board()
        data["tasks"] = [task("first", duration=1), task("later", start="2026-09-19")]
        self.assertEqual(schedule(data)["later"]["start"], "2026-09-21")
        data["tasks"].pop(0)
        self.assertEqual(schedule(data)["later"]["start"], "2026-09-21")

    def test_project_start_and_holidays_apply_to_everyone(self):
        data = board()
        data["startDate"] = "2026-09-10"
        data["holidays"] = [{"date": "2026-09-10", "name": "회사 휴무"}]
        data["tasks"] = [task("a"), task("b", ["b"])]
        result = schedule(validate(data))
        self.assertEqual(result["a"]["dates"], ["2026-09-11", "2026-09-14"])
        self.assertEqual(result["a"], result["b"])

    def test_reassignment_releases_previous_person_queue(self):
        data = board()
        data["tasks"] = [task("first", duration=3), task("second"), task("b", ["b"])]
        before = schedule(data)
        data["tasks"][0]["assigneeIds"] = ["b"]
        after = schedule(data)
        self.assertLess(after["second"]["start"], before["second"]["start"])
        self.assertGreater(after["b"]["start"], before["b"]["start"])

    def test_validation_rejects_invalid_references_dates_and_duration(self):
        valid = board()
        valid["tasks"] = [task("a")]
        for changes in [
            {"duration": 0},
            {"duration": 1.5},
            {"duration": True},
            {"duration": 261},
            {"assigneeIds": ["missing"]},
            {"assigneeIds": ["a", "a"]},
            {"categoryId": "missing"},
            {"earliestStart": "2026-02-30"},
            {"title": " "},
        ]:
            with self.subTest(changes=changes):
                data = copy.deepcopy(valid)
                data["tasks"][0].update(changes)
                with self.assertRaises(ValidationError):
                    validate(data)

    def test_duplicate_ids_and_reversed_leave_rejected(self):
        data = board()
        data["tasks"] = [task("same"), task("same")]
        with self.assertRaises(ValidationError):
            validate(data)
        data["tasks"] = []
        data["leaves"] = [{"id": "l", "personId": "a", "start": "2026-09-11", "end": "2026-09-07", "label": "연차"}]
        with self.assertRaises(ValidationError):
            validate(data)

    def test_calendar_boundary_rejected(self):
        data = board()
        data["tasks"] = [task("far", duration=260, start="2100-12-31")]
        with self.assertRaises(ValidationError):
            schedule(validate(data))

    def test_many_tasks_never_overlap_or_use_unavailable_dates(self):
        data = board()
        data["tasks"] = [
            task(f"task-{i}", ["a", "b"] if i % 5 == 0 else ["a"] if i % 2 else ["b"], duration=i % 6 + 1)
            for i in range(60)
        ]
        data["leaves"] = [{"id": "leave", "personId": "a", "start": "2026-09-14", "end": "2026-09-18", "label": "휴가"}]
        data["holidays"] = [{"date": "2026-09-24", "name": "휴무"}]
        result = schedule(validate(data))
        used = {"a": set(), "b": set()}
        for t in data["tasks"]:
            dates = result[t["id"]]["dates"]
            self.assertEqual(len(dates), t["duration"])
            self.assertTrue(all(date.fromisoformat(d).weekday() < 5 and d != "2026-09-24" for d in dates))
            for p in t["assigneeIds"]:
                self.assertFalse(used[p].intersection(dates))
                if p == "a":
                    self.assertFalse(any("2026-09-14" <= d <= "2026-09-18" for d in dates))
                used[p].update(dates)


class SplitPlanTests(unittest.TestCase):
    def test_ten_day_task_interrupts_next_task_and_fills_original_start(self):
        data = board()
        data["tasks"] = [
            task("before", duration=4),
            task("moving", duration=10, start="2026-09-11"),
            task("next", duration=10, start="2026-09-25"),
        ]
        data["plan"] = [
            {"taskId": "before", "days": 4},
            {"taskId": "next", "days": 1},
            {"taskId": "moving", "days": 10},
            {"taskId": "next", "days": 9},
        ]
        result = schedule(validate(data))
        self.assertEqual(result["next"]["dates"][0], "2026-09-11")
        self.assertEqual(result["next"]["dates"][1], "2026-09-28")
        self.assertEqual(result["moving"]["start"], "2026-09-14")
        self.assertEqual(len(result["moving"]["dates"]), 10)
        data["tasks"][0]["duration"] = 3
        data["plan"][0]["days"] = 3
        result = schedule(validate(data))
        self.assertEqual(result["next"]["start"], "2026-09-10")
        self.assertEqual(result["moving"]["start"], "2026-09-11")

    def test_split_shared_work_obeys_both_calendars_and_each_person_has_no_overlap(self):
        data = board()
        data["tasks"] = [task("shared", ["a", "b"], 4), task("urgent", ["a"], 2), task("other", ["b"], 2)]
        data["plan"] = [
            {"taskId": "shared", "days": 1},
            {"taskId": "urgent", "days": 2},
            {"taskId": "other", "days": 2},
            {"taskId": "shared", "days": 3},
        ]
        data["leaves"] = [{"id": "leave", "personId": "b", "start": "2026-09-10", "end": "2026-09-10", "label": "연차"}]
        data["holidays"] = [{"date": "2026-09-11", "name": "휴일"}]
        result = schedule(validate(data))
        self.assertEqual(result["shared"]["dates"], ["2026-09-07", "2026-09-14", "2026-09-15", "2026-09-16"])
        self.assertEqual(result["urgent"]["dates"], result["other"]["dates"])
        self.assertEqual(result["urgent"]["dates"], ["2026-09-08", "2026-09-09"])

    def test_invalid_plan_cannot_drop_duplicate_or_invent_workdays(self):
        data = board()
        data["tasks"] = [task("one")]
        for parts in [
            [],
            [{"taskId": "one", "days": 1}],
            [{"taskId": "one", "days": 3}],
            [{"taskId": "unknown", "days": 2}],
            [{"taskId": "one", "days": True}],
            [{"taskId": "one", "days": 2, "notBefore": "2026-02-30"}],
            [{"taskId": "one", "days": 2}, {"taskId": "one", "days": 2}],
        ]:
            with self.subTest(parts=parts):
                data["plan"] = parts
                with self.assertRaises(ValidationError):
                    validate(data)


class BacklogTests(unittest.TestCase):
    def test_backlog_without_people_duration_or_date_does_not_reserve_days(self):
        data = board()
        pending = task("pending")
        pending.update(assigneeIds=[], duration=None, earliestStart="")
        pending.pop("status")
        data["tasks"] = [pending, task("active")]
        result = schedule(validate(data))
        self.assertNotIn("pending", result)
        self.assertEqual(result["active"]["start"], "2026-09-07")
        data["people"] = []
        data["tasks"] = [pending]
        self.assertEqual(schedule(validate(data)), {})

    def test_partial_assignment_is_not_scheduled_until_both_person_and_days_exist(self):
        for people, duration in [([], 5), (["a"], None), ([], None)]:
            with self.subTest(people=people, duration=duration):
                data = board()
                data["tasks"] = [{**task("pending"), "assigneeIds": people, "duration": duration, "earliestStart": ""}]
                self.assertEqual(schedule(validate(data)), {})
        data["tasks"][0].update(assigneeIds=["a"], duration=5)
        self.assertEqual(schedule(validate(data))["pending"]["end"], "2026-09-11")

    def test_plan_must_not_allocate_unassigned_tasks(self):
        data = board()
        data["tasks"] = [{**task("pending"), "assigneeIds": [], "earliestStart": ""}, task("active")]
        data["plan"] = [{"taskId": "active", "days": 2}]
        self.assertEqual(set(schedule(validate(data))), {"active"})
        data["plan"].append({"taskId": "pending", "days": 2})
        with self.assertRaises(ValidationError):
            validate(data)


class OverlapTests(unittest.TestCase):
    def test_default_remains_sequential_and_overlap_uses_each_task_start(self):
        data = board()
        data['tasks'] = [task('first', duration=3), task('second', start='2026-09-08')]
        self.assertEqual(schedule(validate(data))['second']['start'], '2026-09-10')
        data['allowOverlap'] = False
        self.assertEqual(schedule(validate(data))['second']['start'], '2026-09-10')
        data['allowOverlap'] = True
        result = schedule(validate(data))
        self.assertEqual(result['second']['dates'], ['2026-09-08', '2026-09-09'])
        data['tasks'][0]['duration'] = 10
        self.assertEqual(schedule(data)['second'], result['second'])

    def test_overlap_still_skips_holidays_and_every_shared_person_leave(self):
        data = board()
        data['allowOverlap'] = True
        data['tasks'] = [task('first', duration=3), task('second', duration=3), task('shared', ['a', 'b'], 3)]
        data['holidays'] = [{'date': '2026-09-08', 'name': '휴일'}]
        data['leaves'] = [{'id': 'leave', 'personId': 'b', 'start': '2026-09-09', 'end': '2026-09-09', 'label': '연차'}]
        result = schedule(validate(data))
        self.assertEqual(result['first']['dates'], ['2026-09-07', '2026-09-09', '2026-09-10'])
        self.assertEqual(result['first'], result['second'])
        self.assertEqual(result['shared']['dates'], ['2026-09-07', '2026-09-10', '2026-09-11'])

    def test_fragments_of_one_task_never_overlap_themselves(self):
        data = board()
        data['allowOverlap'] = True
        data['tasks'] = [task('first', duration=5), task('second', duration=2)]
        data['plan'] = [
            {'taskId': 'first', 'days': 3, 'notBefore': '2026-09-07'},
            {'taskId': 'second', 'days': 2, 'notBefore': '2026-09-08'},
            {'taskId': 'first', 'days': 2, 'notBefore': '2026-09-08'},
        ]
        result = schedule(validate(data))
        self.assertEqual(
            result['first']['dates'], ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11']
        )
        self.assertEqual(result['second']['start'], '2026-09-08')

    def test_overlap_flag_must_be_boolean(self):
        for value in [None, 'true', 1, 0, [], {}]:
            with self.subTest(value=value), self.assertRaises(ValidationError):
                validate({**board(), 'allowOverlap': value})


class ParticipationTests(unittest.TestCase):
    def fixture(self):
        data = board()
        data['people'].append({'id': 'c', 'name': 'C', 'color': '#abcdef'})
        data['tasks'] = [task('shared', ['a', 'b', 'c'], 3), task('next-c', ['c']), task('next-a', ['a'])]
        data['tasks'][0]['participation'] = [{'personId': 'c', 'startDay': 1, 'days': 1}]
        return data

    def test_one_day_participation_releases_person_after_one_day(self):
        result = schedule(validate(self.fixture()))
        self.assertEqual(
            result['shared']['personDates'],
            {
                'a': ['2026-09-07', '2026-09-08', '2026-09-09'],
                'b': ['2026-09-07', '2026-09-08', '2026-09-09'],
                'c': ['2026-09-07'],
            },
        )
        self.assertEqual(result['next-c']['start'], '2026-09-08')
        self.assertEqual(result['next-a']['start'], '2026-09-10')

    def test_absence_only_blocks_days_with_participation(self):
        data = self.fixture()
        data['leaves'] = [{'id': 'l', 'personId': 'c', 'start': '2026-09-08', 'end': '2026-09-08', 'label': '휴가'}]
        result = schedule(validate(data))
        self.assertEqual(result['shared']['end'], '2026-09-09')
        data['tasks'][0]['participation'][0]['startDay'] = 2
        result = schedule(validate(data))
        self.assertEqual(result['shared']['dates'], ['2026-09-07', '2026-09-09', '2026-09-10'])
        self.assertEqual(result['shared']['personDates']['c'], ['2026-09-09'])

    def test_joiner_existing_work_delays_only_joining_day(self):
        data = self.fixture()
        data['tasks'][0]['participation'][0]['startDay'] = 2
        data['tasks'].insert(0, task('earlier-c', ['c'], 3))
        result = schedule(validate(data))
        self.assertEqual(result['shared']['dates'], ['2026-09-07', '2026-09-10', '2026-09-11'])
        self.assertEqual(result['shared']['personDates']['c'], ['2026-09-10'])
        data['allowOverlap'] = True
        result = schedule(validate(data))
        self.assertEqual(result['shared']['personDates']['c'], ['2026-09-08'])

    def test_participation_follows_work_day_across_split_parts_and_holiday(self):
        data = self.fixture()
        data['tasks'][0]['participation'][0]['startDay'] = 2
        data['plan'] = [
            {'taskId': 'shared', 'days': 1},
            {'taskId': 'next-a', 'days': 2},
            {'taskId': 'shared', 'days': 2},
            {'taskId': 'next-c', 'days': 2},
        ]
        data['holidays'] = [{'date': '2026-09-10', 'name': '휴무'}]
        result = schedule(validate(data))
        self.assertEqual(result['shared']['dates'], ['2026-09-07', '2026-09-11', '2026-09-14'])
        self.assertEqual(result['shared']['personDates']['c'], ['2026-09-11'])
        self.assertEqual(result['next-c']['start'], '2026-09-14')

    def test_invalid_participation_is_rejected(self):
        for value in [
            None,
            {},
            [None],
            [{'personId': 'z', 'startDay': 1, 'days': 1}],
            [{'personId': 'c', 'startDay': 0, 'days': 1}],
            [{'personId': 'c', 'startDay': 2, 'days': 3}],
            [{'personId': 'c', 'startDay': True, 'days': 1}],
            [{'personId': 'c', 'startDay': 1, 'days': 1}] * 2,
        ]:
            with self.subTest(value=value):
                data = self.fixture()
                data['tasks'][0]['participation'] = value
                with self.assertRaises(ValidationError):
                    validate(data)

    def test_task_days_without_staff_do_not_reserve_anyone(self):
        data = self.fixture()
        data['tasks'][0]['participation'] = [{'personId': p, 'startDay': 2, 'days': 1} for p in ['a', 'b', 'c']]
        result = schedule(validate(data))
        self.assertEqual(result['shared']['personDates']['a'], ['2026-09-08'])
        self.assertEqual(result['next-a']['start'], '2026-09-09')


class CalculationBudgetTests(unittest.TestCase):
    def test_century_of_absences_does_not_scan_each_date_for_each_task(self):
        from time import perf_counter

        data = board()
        data.update(startDate='2000-01-01', allowOverlap=True)
        data['tasks'] = [task(f't-{i}', duration=1, start='2000-01-01') for i in range(1000)]
        data['leaves'] = [
            {'id': f'l-{year}', 'personId': 'a', 'start': f'{year}-01-01', 'end': f'{year}-12-31', 'label': '휴가'}
            for year in range(2000, 2100)
        ]
        start = perf_counter()
        result = schedule(validate(data))
        elapsed = perf_counter() - start
        self.assertEqual({row['start'] for row in result.values()}, {'2100-01-01'})
        # Generous wall bound catches the former ~35s algorithm, not micro-timing noise.
        self.assertLess(elapsed, 3)

    def test_work_budget_checked_before_materializing_huge_output(self):
        from unittest.mock import patch

        data = board()
        data['tasks'] = [task('large', ['a', 'b'], duration=260)]
        with patch.dict('server.scheduler.LIMITS', schedulePersonDays=519):
            with self.assertRaisesRegex(ValidationError, '계산량'):
                schedule(validate(data))
        data['allowOverlap'] = True
        with patch.dict('server.scheduler.LIMITS', schedulePersonDays=520):
            self.assertEqual(len(schedule(validate(data))['large']['dates']), 260)
