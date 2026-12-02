"""Fictional, deterministic board for disposable database tests only."""


def demo_board():
    start = "2026-09-14"
    people = [
        {"id": "design", "name": "디자인", "color": "#D19B62"},
        {"id": "frontend", "name": "프론트엔드", "color": "#5B8DEF"},
        {"id": "backend", "name": "백엔드", "color": "#43A58F"},
    ]
    rows = [
        ("방향 정리", "plan", ["design", "frontend", "backend"], 2, 100),
        ("사용자 흐름 설계", "plan", ["design"], 3, 60),
        ("화면 디자인", "build", ["design"], 5, 30),
        ("첫 화면 만들기", "build", ["frontend"], 4, 20),
        ("로그인과 내 공간", "build", ["frontend", "backend"], 5, 0),
        ("공유 링크 연결", "build", ["backend"], 3, 0),
        ("모바일 사용성 점검", "launch", ["design", "frontend"], 3, 0),
        ("함께 써 보고 개선하기", "launch", ["frontend", "backend"], 4, 0),
        ("출시 준비", "launch", ["design", "frontend", "backend"], 2, 0),
    ]
    return {
        "name": "새로운 서비스 출시 · 함께 쓰는 체험 공간",
        "startDate": start,
        "people": people,
        "categories": [
            {"id": "plan", "name": "기획"},
            {"id": "build", "name": "만들기"},
            {"id": "launch", "name": "출시"},
        ],
        "tasks": [
            {
                "id": f"demo-{i}",
                "title": title,
                "categoryId": category,
                "assigneeIds": assignees,
                "duration": duration,
                "earliestStart": start,
                "progress": progress,
                "notes": "",
                "code": "",
                "type": "기타",
            }
            for i, (title, category, assignees, duration, progress) in enumerate(rows)
        ],
        "leaves": [],
        "holidays": [],
        "isExample": True,
    }


def board():
    return {
        "name": "Test",
        "startDate": "2026-09-07",
        "people": [{"id": "a", "name": "A", "color": "#123456"}, {"id": "b", "name": "B", "color": "#654321"}],
        "categories": [{"id": "c", "name": "Category"}],
        "tasks": [],
        "leaves": [],
        "holidays": [],
        "isExample": False,
    }


def task(identifier, people=None, duration=2, start="2026-09-07"):
    return {
        "id": identifier,
        "title": identifier,
        "code": "",
        "type": "BE",
        "categoryId": "c",
        "assigneeIds": people or ["a"],
        "duration": duration,
        "earliestStart": start,
        "status": "todo",
        "notes": "",
    }


def oversized_legacy_board():
    return {
        **board(),
        'name': '이전 대형 일정',
        'allowOverlap': True,
        'tasks': [task(f'old-{i}', ['a', 'b'], 200) for i in range(800)],
    }
