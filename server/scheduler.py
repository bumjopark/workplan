"""Deterministic, person-aware working-day scheduling (no third-party packages)."""

from datetime import date, timedelta
from bisect import bisect_right
import json
from pathlib import Path
import re

CONTRACT = json.loads((Path(__file__).resolve().parent.parent / "shared/board_contract.json").read_text())
LIMITS = CONTRACT["limits"]
PROJECT_CONTRACT = json.loads((Path(__file__).resolve().parent.parent / "shared/project_contract.json").read_text())


class ValidationError(ValueError):
    pass


# IDs are used as JSON object keys by browser schedule maps. Never accept names
# inherited from Object.prototype, even when importing a hand-written backup.
RESERVED_IDS = frozenset(
    {
        "__proto__",
        "constructor",
        "__defineGetter__",
        "__defineSetter__",
        "__lookupGetter__",
        "__lookupSetter__",
        "hasOwnProperty",
        "isPrototypeOf",
        "propertyIsEnumerable",
        "toLocaleString",
        "toString",
        "valueOf",
    }
)


def valid_id(value):
    return isinstance(value, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", value) and value not in RESERVED_IDS


def check_unicode(value):
    if isinstance(value, str):
        try:
            value.encode("utf-8")
        except UnicodeEncodeError:
            raise ValidationError("문자열에 올바르지 않은 유니코드 문자가 있습니다.")
    elif isinstance(value, dict):
        for key, item in value.items():
            check_unicode(key)
            check_unicode(item)
    elif isinstance(value, list):
        for item in value:
            check_unicode(item)


def parse_date(value):
    try:
        if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValueError()
        result = date.fromisoformat(value)
        if not 2000 <= result.year <= 2100:
            raise ValueError()
        return result
    except (ValueError, TypeError):
        raise ValidationError("날짜는 2000~2100년의 올바른 날짜여야 합니다.")


def validate_hierarchy(data):
    """Validate references iteratively; never reorder tasks or rewrite the plan."""
    errors = CONTRACT['hierarchyErrors']
    tasks = {task['id']: task for task in data['tasks']}
    parents = {}
    for identifier, task in tasks.items():
        parent = task.get('parentId')
        if parent is None:
            continue
        if not isinstance(parent, str) or not valid_id(parent):
            raise ValidationError(errors['parent'])
        if parent not in tasks:
            raise ValidationError(errors['missing'])
        if task.get('categoryId') != tasks[parent].get('categoryId'):
            raise ValidationError(errors['category'])
        parents[identifier] = parent
    depths = {}
    for identifier in tasks:
        chain, seen = [], set()
        cursor = identifier
        while cursor is not None and cursor not in depths:
            if cursor in seen:
                raise ValidationError(errors['cycle'])
            seen.add(cursor)
            chain.append(cursor)
            cursor = parents.get(cursor)
        depth = depths.get(cursor, 0)
        for item in reversed(chain):
            depth += 1
            depths[item] = depth
        if depth > LIMITS['taskDepth']:
            raise ValidationError(errors['depth'])
    summaries = set(parents.values())
    for identifier in summaries:
        task = tasks[identifier]
        if (
            task.get('assigneeIds') != []
            or 'duration' not in task
            or task['duration'] is not None
            or any(field in task for field in ('allocations', 'participation', 'load'))
        ):
            raise ValidationError(errors['assignment'])
    if isinstance(data.get('plan'), list) and any(
        isinstance(part, dict) and isinstance(part.get('taskId'), str) and part['taskId'] in summaries
        for part in data['plan']
    ):
        raise ValidationError(errors['assignment'])


def validate(data):
    check_unicode(data)
    if not isinstance(data, dict):
        raise ValidationError("올바른 일정 데이터가 필요합니다.")
    if set(data) - {"plan", "allowOverlap", "reservedTimes", "hoursPerMonth"} != {
        "name",
        "startDate",
        "people",
        "categories",
        "tasks",
        "leaves",
        "holidays",
        "isExample",
    }:
        raise ValidationError("일정 데이터 형식이 올바르지 않습니다.")
    if "allowOverlap" in data and not isinstance(data["allowOverlap"], bool):
        raise ValidationError("겹치기 허용 설정은 참 또는 거짓이어야 합니다.")
    if 'hoursPerMonth' in data and (
        type(data['hoursPerMonth']) is not int or not 1 <= data['hoursPerMonth'] <= LIMITS['hoursPerMonth']
    ):
        raise ValidationError(f"월 환산 기준 시간은 1~{LIMITS['hoursPerMonth']} 사이의 정수여야 합니다.")

    def label(value, field, maximum=160):
        if not isinstance(value, str) or not value.strip() or len(value) > maximum:
            raise ValidationError(f"{field}: 1~{maximum}자로 입력해 주세요.")

    label(data["name"], "프로젝트 이름", 80)
    parse_date(data["startDate"])
    if not isinstance(data["isExample"], bool):
        raise ValidationError("예시 데이터 설정이 올바르지 않습니다.")
    for key in ["people", "categories", "tasks", "leaves", "holidays"]:
        maximum = LIMITS[key]
        if not isinstance(data[key], list) or len(data[key]) > maximum:
            raise ValidationError(f"{key} 항목이 너무 많거나 형식이 올바르지 않습니다.")
        for item in data[key]:
            if not isinstance(item, dict) or set(item) - set(CONTRACT["fields"][key]):
                raise ValidationError(f"{key} 항목에 알 수 없는 필드가 있습니다.")
    ids = {}
    for key in ["people", "categories", "tasks", "leaves"]:
        ids[key] = set()
        for item in data[key]:
            if not isinstance(item, dict):
                raise ValidationError("항목 형식이 올바르지 않습니다.")
            identifier = item.get("id")
            if not valid_id(identifier) or identifier in ids[key]:
                raise ValidationError("항목 ID가 중복되거나 올바르지 않습니다.")
            ids[key].add(identifier)
    for person in data["people"]:
        if "dailyMinutes" in person and (
            type(person["dailyMinutes"]) is not int
            or not 1 <= person["dailyMinutes"] <= PROJECT_CONTRACT["maxDailyMinutes"]
        ):
            raise ValidationError(f"하루 근무 시간은 1~{PROJECT_CONTRACT['maxDailyMinutes']}분이어야 합니다.")
        label(person.get("name"), "담당자 이름", 40)
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(person.get("color", ""))):
            raise ValidationError("담당자 색상이 올바르지 않습니다.")
    for category in data["categories"]:
        label(category.get("name"), "카테고리 이름", 80)
    validate_hierarchy(data)
    allocation_ids = set(ids["tasks"])
    for task in data["tasks"]:
        label(task.get("title"), "업무명")
        if not isinstance(task.get("categoryId"), str) or task["categoryId"] not in ids["categories"]:
            raise ValidationError("업무의 카테고리를 확인해 주세요.")
        people = task.get("assigneeIds")
        if (
            not isinstance(people, list)
            or any(not isinstance(p, str) or p not in ids["people"] for p in people)
            or len(set(people)) != len(people)
        ):
            raise ValidationError("업무의 담당자를 확인해 주세요.")
        milestone = task.get('milestone') is True
        if 'milestone' in task and not milestone:
            raise ValidationError('마일스톤 값은 true여야 합니다.')
        if milestone and (people or type(task.get('duration')) is not int or task['duration'] != 0):
            raise ValidationError('마일스톤은 담당자 없이 기간 0일이어야 합니다.')
        if not milestone and (
            "duration" not in task
            or (
                task.get("duration") is not None
                and (type(task["duration"]) is not int or not 1 <= task["duration"] <= LIMITS["duration"])
            )
        ):
            raise ValidationError("업무 기간은 1~260 근무일로 입력해 주세요.")
        if "load" in task:
            load = task["load"]
            if not isinstance(load, dict) or any(
                p not in people or type(value) is not int or not 1 <= value <= 100 for p, value in load.items()
            ):
                raise ValidationError("담당자별 투입률은 1~100%로 입력해 주세요.")
        participation = task.get("participation", [])
        if not isinstance(participation, list) or len(participation) > len(people):
            raise ValidationError("담당자별 투입 설정을 확인해 주세요.")
        seen = set()
        for item in participation:
            if not isinstance(item, dict) or set(item) != {"personId", "startDay", "days"}:
                raise ValidationError("담당자별 투입 설정 형식이 올바르지 않습니다.")
            person = item["personId"]
            if not isinstance(person, str) or person not in people or person in seen:
                raise ValidationError("투입 설정의 담당자가 중복되거나 올바르지 않습니다.")
            seen.add(person)
            if (
                task["duration"] is None
                or type(item["startDay"]) is not int
                or type(item["days"]) is not int
                or item["startDay"] < 1
                or item["days"] < 1
                or item["startDay"] + item["days"] - 1 > task["duration"]
            ):
                raise ValidationError("담당자별 투입일은 업무 기간 안에서 지정해 주세요.")
        if "allocations" in task:
            allocations = task["allocations"]
            if not isinstance(allocations, list) or not 1 <= len(allocations) <= len(people) or participation:
                raise ValidationError("담당자별 독립 배정 형식을 확인해 주세요.")
            assigned = set()
            for allocation in allocations:
                if not isinstance(allocation, dict) or set(allocation) != {
                    "id",
                    "assigneeIds",
                    "duration",
                    "earliestStart",
                }:
                    raise ValidationError("담당자별 배정 항목이 올바르지 않습니다.")
                identifier = allocation["id"]
                if not valid_id(identifier) or identifier in allocation_ids:
                    raise ValidationError("배정 ID가 중복되거나 올바르지 않습니다.")
                allocation_ids.add(identifier)
                owners = allocation["assigneeIds"]
                if (
                    not isinstance(owners, list)
                    or len(owners) != 1
                    or any(
                        not isinstance(person, str) or person not in people or person in assigned for person in owners
                    )
                    or len(set(owners)) != len(owners)
                ):
                    raise ValidationError("배정 담당자가 중복되거나 올바르지 않습니다.")
                assigned.update(owners)
                if type(allocation["duration"]) is not int or not 1 <= allocation["duration"] <= LIMITS["duration"]:
                    raise ValidationError("투입 기간은 1~260 근무일로 입력해 주세요.")
                if allocation["earliestStart"] != "":
                    parse_date(allocation["earliestStart"])
            if assigned != set(people) or task["duration"] != max(a["duration"] for a in allocations):
                raise ValidationError("업무 담당자 및 기간과 개별 배정이 일치하지 않습니다.")
        if task.get("earliestStart") != "":
            parse_date(task.get("earliestStart"))
        if milestone and task.get('earliestStart') == '':
            raise ValidationError('마일스톤 날짜를 지정해 주세요.')
        if "status" in task and task["status"] not in ["todo", "doing", "done"]:
            raise ValidationError("업무 상태가 올바르지 않습니다.")
        if "progress" in task and (type(task["progress"]) is not int or not 0 <= task["progress"] <= 100):
            raise ValidationError("진행률은 0~100 사이의 정수로 입력해 주세요.")
        if task.get("type") not in CONTRACT["taskTypes"]:
            raise ValidationError("업무 유형이 올바르지 않습니다.")
        for key, maximum in [("code", 40), ("notes", LIMITS["notes"])]:
            if not isinstance(task.get(key), str) or len(task[key]) > maximum:
                raise ValidationError(f"{key}은 {maximum}자 이내로 입력해 주세요.")
        for key, maximum in [
            ('owner', LIMITS['taskOwner']),
            ('deliverable', PROJECT_CONTRACT['dictionaryText']),
            ('acceptance', PROJECT_CONTRACT['dictionaryText']),
        ]:
            if key in task and (not isinstance(task[key], str) or len(task[key]) > maximum):
                raise ValidationError(f'{key}은 {maximum}자 이내의 문자열이어야 합니다.')
    for leave in data["leaves"]:
        if "reschedule" in leave and type(leave["reschedule"]) is not bool:
            raise ValidationError("휴가의 일정 자동 조정 여부는 참 또는 거짓이어야 합니다.")
        if not isinstance(leave.get("personId"), str) or leave["personId"] not in ids["people"]:
            raise ValidationError("휴가 담당자를 확인해 주세요.")
        start, end = parse_date(leave.get("start")), parse_date(leave.get("end"))
        if end < start or (end - start).days > LIMITS["calendarSpan"]:
            raise ValidationError("휴가 종료일은 시작일 이후, 1년 이내여야 합니다.")
        label(leave.get("label"), "휴가 이름", 80)
    reserved = data.get("reservedTimes", [])
    if not isinstance(reserved, list) or len(reserved) > LIMITS["reservedTimes"]:
        raise ValidationError("비워 두기 구간은 최대 1,000개입니다.")
    reserved_ids = set()
    by_person = {}
    for item in reserved:
        if not isinstance(item, dict) or set(item) != {"id", "personId", "start", "end", "label"}:
            raise ValidationError("비워 두기 구간 형식이 올바르지 않습니다.")
        identifier, person = item["id"], item["personId"]
        if not valid_id(identifier) or identifier in reserved_ids:
            raise ValidationError("비워 두기 ID가 중복되거나 올바르지 않습니다.")
        reserved_ids.add(identifier)
        if not isinstance(person, str) or person not in ids["people"]:
            raise ValidationError("비워 둘 담당자를 확인해 주세요.")
        start, end = parse_date(item["start"]), parse_date(item["end"])
        if end < start or (end - start).days > LIMITS["calendarSpan"]:
            raise ValidationError("비워 두기 종료일은 시작일 이후, 1년 이내여야 합니다.")
        label(item["label"], "비워 두기 메모", 80)
        by_person.setdefault(person, []).append((start, end))
    for ranges in by_person.values():
        ranges.sort()
        if any(ranges[i][0] <= ranges[i - 1][1] for i in range(1, len(ranges))):
            raise ValidationError("같은 담당자의 비워 두기 구간이 겹칩니다. 기존 구간을 수정해 주세요.")
    holiday_dates = set()
    for holiday in data["holidays"]:
        if not isinstance(holiday, dict):
            raise ValidationError("휴무일 형식이 올바르지 않습니다.")
        parse_date(holiday.get("date"))
        if holiday["date"] in holiday_dates:
            raise ValidationError("같은 날짜의 회사 휴무일이 중복됩니다.")
        holiday_dates.add(holiday["date"])
        label(holiday.get("name"), "휴무일 이름", 80)
    if "plan" in data:
        if not isinstance(data["plan"], list) or len(data["plan"]) > LIMITS["plan"]:
            raise ValidationError("일정 배치 구간은 최대 10,000개입니다.")
        planned_tasks = expanded_tasks(data)
        totals = {t["id"]: 0 for t in planned_tasks}
        for part in data["plan"]:
            if not isinstance(part, dict) or set(part) - {"notBefore"} != {"taskId", "days"}:
                raise ValidationError("일정 배치 구간 형식이 올바르지 않습니다.")
            if (
                not isinstance(part["taskId"], str)
                or part["taskId"] not in totals
                or type(part["days"]) is not int
                or not 1 <= part["days"] <= LIMITS["duration"]
            ):
                raise ValidationError("일정 배치 구간의 업무와 기간을 확인해 주세요.")
            if "notBefore" in part:
                parse_date(part["notBefore"])
            totals[part["taskId"]] += part["days"]
        if any(totals[t["id"]] != (t["duration"] if has_assignment(t) else 0) for t in planned_tasks):
            raise ValidationError("업무 기간과 배치된 근무일 수가 일치하지 않습니다.")
    return data


def has_assignment(task):
    return bool(task["assigneeIds"]) and task.get("duration") is not None


def active_people(task, work_day):
    ranges = {p["personId"]: p for p in task.get("participation", [])}
    return [
        person
        for person in task["assigneeIds"]
        if person not in ranges
        or ranges[person]["startDay"] <= work_day < ranges[person]["startDay"] + ranges[person]["days"]
    ]


def expanded_tasks(data):
    result = []
    for task in data["tasks"]:
        if "allocations" not in task:
            result.append(task)
        else:
            for allocation in task["allocations"]:
                item = {**task, **allocation}
                item.pop("allocations", None)
                item.pop("participation", None)
                result.append(item)
    return result


def schedule(data):
    tasks = expanded_tasks(data)
    # Bound both CPU work and materialized output, independently of JSON size.
    if (
        sum(t['duration'] * max(1, len(t['assigneeIds'])) for t in tasks if has_assignment(t))
        > LIMITS['schedulePersonDays']
    ):
        raise ValidationError(
            f"한 일정표의 계산량은 담당자 배정일 {LIMITS['schedulePersonDays']:,}일 이내여야 합니다. 프로젝트를 나누어 주세요."
        )
    raw = _schedule({**data, "tasks": tasks})
    result = {}
    for task in data["tasks"]:
        if "allocations" not in task:
            if task["id"] in raw:
                result[task["id"]] = raw[task["id"]]
            continue
        person_dates = {
            person: sorted(
                d
                for a in task["allocations"]
                if person in a["assigneeIds"]
                for d in raw.get(a["id"], {}).get("dates", [])
            )
            for person in task["assigneeIds"]
        }
        dates = sorted({d for values in person_dates.values() for d in values})
        if dates:
            result[task["id"]] = {"start": dates[0], "end": dates[-1], "dates": dates, "personDates": person_dates}
    return result


def _schedule(data):
    holidays = {parse_date(h["date"]) for h in data["holidays"]}
    ranges = {p["id"]: [] for p in data["people"]}
    for leave in [item for item in data["leaves"] if item.get("reschedule", True)] + data.get("reservedTimes", []):
        ranges[leave['personId']].append((parse_date(leave['start']), parse_date(leave['end'])))
    away = {}
    for person, intervals in ranges.items():
        merged = []
        for start, end in sorted(intervals):
            if merged and start <= merged[-1][1] + timedelta(days=1):
                merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
            else:
                merged.append((start, end))
        away[person] = ([start for start, _ in merged], merged)
    calendar_checks = 0

    def next_workday(current, people):
        nonlocal calendar_checks
        # Jump over continuous absences; never scan each day of a century-long
        # closure again for every overlapping task.
        while current.year <= 2100:
            calendar_checks += 1 + len(people)
            if calendar_checks > LIMITS['calendarChecks']:
                raise ValidationError(
                    '휴무·배정 구간의 계산 한도를 넘었어요. 긴 휴무 구간을 정리하거나 프로젝트를 나누어 주세요.'
                )
            if current.weekday() >= 5:
                current += timedelta(days=7 - current.weekday())
                continue
            if current in holidays:
                current += timedelta(days=1)
                continue
            end = None
            for person in people:
                starts, intervals = away[person]
                index = bisect_right(starts, current) - 1
                if index >= 0 and intervals[index][1] >= current:
                    end = max(end or current, intervals[index][1])
            if end is None:
                return current
            current = end + timedelta(days=1)
        raise ValidationError("일정이 2100년을 초과합니다. 작업 기간이나 순서를 확인해 주세요.")

    project_start = parse_date(data["startDate"])
    available = {p["id"]: project_start for p in data["people"]}
    task_available = {}
    result = {}
    tasks = {t["id"]: t for t in data["tasks"]}
    parts = (
        data["plan"]
        if "plan" in data
        else [
            {"taskId": t["id"], "days": t["duration"], "notBefore": t["earliestStart"] or data["startDate"]}
            for t in data["tasks"]
            if has_assignment(t)
        ]
    )
    for part in parts:
        task = tasks[part["taskId"]]
        previous = result.get(task["id"])
        offset = len(previous["dates"]) if previous else 0
        current = max(project_start, task_available.get(task["id"], project_start))
        if "notBefore" in part:
            current = max(current, parse_date(part["notBefore"]))
        dates = []
        person_dates = previous.get("personDates") if previous else None
        if person_dates is None:
            person_dates = {p: [] for p in task["assigneeIds"]}
        while len(dates) < part["days"]:
            people = active_people(task, offset + len(dates) + 1)
            if not data.get("allowOverlap", False):
                current = max([current] + [available[p] for p in people])
            current = next_workday(current, people)
            value = current.isoformat()
            dates.append(value)
            for person in people:
                person_dates[person].append(value)
                available[person] = max(available[person], current + timedelta(days=1))
            current += timedelta(days=1)
        task_available[task["id"]] = current
        result[task["id"]] = {
            "start": previous["start"] if previous else dates[0],
            "end": dates[-1],
            "dates": (previous["dates"] if previous else []) + dates,
        }
        if task.get("participation"):
            result[task["id"]]["personDates"] = person_dates
    return result
