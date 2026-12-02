from datetime import date
import unittest

from server.korean_holidays import korean_holidays


class KoreanHolidayTests(unittest.TestCase):
    def test_builtin_calendar_structure(self):
        holidays = korean_holidays()
        self.assertTrue(holidays)
        dates = []
        for holiday in holidays:
            with self.subTest(holiday=holiday):
                self.assertEqual(set(holiday), {'date', 'name'})
                day = date.fromisoformat(holiday['date'])
                self.assertEqual(day.isoformat(), holiday['date'])
                self.assertIsInstance(holiday['name'], str)
                self.assertTrue(holiday['name'].strip())
                dates.append(day)

        self.assertEqual(dates, sorted(set(dates)))
        self.assertEqual({day.year for day in dates}, set(range(dates[0].year, dates[-1].year + 1)))
