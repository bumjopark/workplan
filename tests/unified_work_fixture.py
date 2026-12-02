"""Stage 0 contract examples, shared by API and TypeScript acceptance tests."""

import copy
import json
from pathlib import Path


def legacy_cases():
    return json.loads((Path(__file__).parent / 'fixtures/unified-work-legacy.json').read_text())['fixtures']


def extended_board():
    data = copy.deepcopy(next(row['board'] for row in legacy_cases() if row['id'] == 'partial'))
    data['hoursPerMonth'] = 200
    for task in data['tasks']:
        task.update(owner='책임 담당', deliverable='산출물\n😀', acceptance='검수 기준', parentId=None)
        if task['categoryId'] == 'build':
            task['parentId'] = 'phase'
    summary = {
        **data['tasks'][2],
        'id': 'summary',
        'title': '전체 구현',
        'parentId': None,
        'assigneeIds': [],
        'duration': None,
    }
    phase = {**summary, 'id': 'phase', 'title': '구현 단계', 'parentId': 'summary'}
    # Parents follow their children in storage: order is not hierarchy or plan.
    data['tasks'].extend([phase, summary])
    return data


def contract_cases():
    base = extended_board()
    valid = [{'name': 'three-level-tree', 'data': base}]
    for hours in (1, 160, 1000):
        data = copy.deepcopy(base)
        data['hoursPerMonth'] = hours
        valid.append({'name': f'hours-{hours}', 'data': data})
    for content in ('', '😀'):
        data = copy.deepcopy(base)
        data['tasks'][0].update(owner=content * 160, deliverable=content * 1000, acceptance=content * 1000)
        valid.append({'name': 'text-empty' if not content else 'text-unicode-limit', 'data': data})
    invalid = []

    def reject(name, change, message):
        data = copy.deepcopy(base)
        change(data)
        invalid.append({'name': name, 'data': data, 'message': message})

    def update_task(identifier, **fields):
        return lambda data: next(t for t in data['tasks'] if t['id'] == identifier).update(fields)

    reject('missing-parent', update_task('demo-2', parentId='missing'), '상위 업무가 존재하지 않습니다.')
    for parent in ('', [], 1, True, '__proto__'):
        reject(f'parent-type-{parent}', update_task('demo-2', parentId=parent), '상위 업무 ID를 확인해 주세요.')
    reject('other-category', update_task('demo-2', parentId='demo-0'), '상위 업무는 같은 카테고리에 있어야 합니다.')
    reject('self-cycle', update_task('summary', parentId='summary'), '업무의 상위 관계가 순환합니다.')
    reject('two-cycle', update_task('summary', parentId='phase'), '업무의 상위 관계가 순환합니다.')
    reject('long-cycle', update_task('summary', parentId='demo-2'), '업무의 상위 관계가 순환합니다.')

    def too_deep(data):
        data['tasks'].append({**data['tasks'][-1], 'id': 'third', 'parentId': 'phase'})
        next(t for t in data['tasks'] if t['id'] == 'demo-2')['parentId'] = 'third'

    reject('four-level-tree', too_deep, '업무 계층은 카테고리 아래 최대 3단계입니다.')
    summary_message = '하위 업무가 있는 요약 업무에는 직접 배정할 수 없습니다.'
    for field, value in (
        ('assigneeIds', ['frontend']),
        ('duration', 1),
        ('allocations', []),
        ('participation', []),
        ('load', {}),
    ):
        reject('summary-' + field, update_task('summary', **{field: value}), summary_message)
    reject('summary-in-plan', lambda data: data.update(plan=[{'taskId': 'summary', 'days': 1}]), summary_message)
    for hours in (0, 1001, 1.5, '160', True, None):
        reject(
            f'invalid-hours-{hours}',
            lambda data, value=hours: data.update(hoursPerMonth=value),
            '월 환산 기준 시간은 1~1000 사이의 정수여야 합니다.',
        )
    for field, maximum in (('owner', 160), ('deliverable', 1000), ('acceptance', 1000)):
        for value in ('😀' * (maximum + 1), None, []):
            reject(
                f'{field}-{type(value).__name__}',
                update_task('demo-2', **{field: value}),
                f'{field}은 {maximum}자 이내의 문자열이어야 합니다.',
            )

    marker = {
        **base['tasks'][0],
        'id': 'marker',
        'milestone': True,
        'duration': 0,
        'assigneeIds': [],
        'earliestStart': '2026-10-05',
    }
    for field in ('allocations', 'participation', 'load'):
        marker.pop(field, None)
    milestone = copy.deepcopy(base)
    milestone['tasks'].append(marker)
    valid.append({'name': 'milestone-contract', 'data': milestone})
    for name, changes, message in (
        ('flag', {'milestone': False}, '마일스톤 값은 true여야 합니다.'),
        ('flag-type', {'milestone': 1}, '마일스톤 값은 true여야 합니다.'),
        ('assigned', {'assigneeIds': ['frontend']}, '마일스톤은 담당자 없이 기간 0일이어야 합니다.'),
        ('duration', {'duration': 1}, '마일스톤은 담당자 없이 기간 0일이어야 합니다.'),
        ('duration-null', {'duration': None}, '마일스톤은 담당자 없이 기간 0일이어야 합니다.'),
        ('duration-bool', {'duration': False}, '마일스톤은 담당자 없이 기간 0일이어야 합니다.'),
        ('date', {'earliestStart': ''}, '마일스톤 날짜를 지정해 주세요.'),
    ):
        data = copy.deepcopy(milestone)
        data['tasks'][-1].update(changes)
        invalid.append({'name': 'milestone-' + name, 'data': data, 'message': message})
    return {'valid': valid, 'invalid': invalid}


if __name__ == '__main__':
    print(json.dumps(contract_cases(), ensure_ascii=False))
